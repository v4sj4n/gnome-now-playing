import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DashboardView} from './tabs/dashboardView.js';
import {openingTab} from './services/pillPriority.js';
import {AiHubView} from './tabs/aiHubView.js';
import {ClipboardView} from './tabs/clipboardView.js';
import {MediaView} from './tabs/mediaView.js';
import {MonitorView} from './tabs/monitorView.js';
import {ShelfView} from './tabs/shelfView.js';
import {UtilitiesView} from './tabs/utilitiesView.js';
import {TabBar} from './ui/tabBar.js';
import {vemeStyle} from './ui/playerColors.js';

const VERTICAL = Clutter.Orientation.VERTICAL;

// Each view owns its actor and receives start/stop while mapped, then destroy on teardown.
const TABS = [
    {name: 'home', label: 'Home', icon: 'view-grid-symbolic', View: DashboardView},
    {name: 'media', label: 'Media', icon: 'folder-music-symbolic', View: MediaView},
    {name: 'utilities', label: 'Utilities', icon: 'applications-utilities-symbolic', View: UtilitiesView},
    {name: 'shelf', label: 'Shelf', icon: 'folder-download-symbolic', View: ShelfView},
    {name: 'clipboard', label: 'Clipboard', icon: 'edit-paste-symbolic', View: ClipboardView},
    {name: 'monitor', label: 'Monitor', icon: 'power-profile-performance-symbolic', View: MonitorView},
    {name: 'ai', label: 'AI', icon: 'starred-symbolic', View: AiHubView},
];

/** The popup, drawn by the shell theme. The individual views own their controls and timers. */
export class Panel extends EventEmitter {
    constructor(menu, players, artwork, services) {
        super();
        this._menu = menu;
        this._players = players;
        this._artwork = artwork;
        this._services = services;
        this._activeTab = 'home';
        this._closedAt = -Infinity;
        this._runningView = null;
        this._views = new Map();
        this._surfaceHidden = false;
        this._destroyed = false;

        menu.actor.reactive = true;
        menu.actor.track_hover = true;
        menu.box.track_hover = true;
        menu.box.add_style_class_name('np-panel');
        // Blur My Shell would put its glass here. It leaves this popup alone, but still makes
        // the background of every popup transparent, so that comes from the theme by hand.
        menu.box.add_style_class_name('bms-popup-blur-skip');
        this._themeProbe = new St.Widget({style_class: 'popup-menu-content', visible: false});
        global.stage.add_child(this._themeProbe);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => {
            if (menu.isOpen)
                this._syncBackground();
        }, this._themeProbe);

        const box = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-content'});
        this._contentActor = box;
        menu.box.add_child(box);

        this._tabBar = new TabBar(TABS, this._activeTab, name => this.setTab(name));
        box.add_child(this._tabBar.actor);

        this._content = new St.BoxLayout({
            orientation: VERTICAL,
            style_class: 'np-tab-content',
            x_expand: true,
        });
        box.add_child(this._content);

        // For isTyping: a text that only has the focus does not keep the panel open.
        // Only reactive actors get the keys, and the content is not one.
        menu.actor.connect('captured-event', (_actor, event) => {
            if (event.type() === Clutter.EventType.KEY_PRESS && this._textFocused)
                this._typed = true;
            return Clutter.EVENT_PROPAGATE;
        });
        // Create the initial view lazily so the panel opens fast.
        this._ensureView(this._activeTab);

        this._openChangedId = menu.connect('open-state-changed', (_menu, open) => {
            this._typed = false;
            if (open) {
                this._syncBackground();
                const next = openingTab(services.getPriority(),
                    services.settings.get_boolean('open-dashboard'), Date.now() - this._closedAt);
                if (next && next !== this._activeTab) {
                    this.setTab(next);
                    return;
                }
            } else {
                this._closedAt = Date.now();
            }
            this._syncActiveViews();
        });
        menu.box.connect('notify::mapped', () => this._syncActiveViews());
        box.connect('destroy', () => this._destroy());

        // Views must not poll or animate while the popup is closed.
        this._syncActiveViews();
    }

    _ensureView(name) {
        let view = this._views.get(name);
        if (view)
            return view;
        const tab = TABS.find(t => t.name === name);
        if (!tab)
            return null;
        const context = {players: this._players, artwork: this._artwork, panel: this, ...this._services};
        view = new tab.View(context);
        view.actor.visible = name === this._activeTab;
        this._content.add_child(view.actor);
        this._views.set(name, view);
        return view;
    }

    get activeTab() {
        return this._activeTab;
    }

    get contentActor() {
        return this._contentActor;
    }

    /** Hides or restores the popup's own box surface while the liquid backdrop renders it. */
    setSurfaceHidden(hidden) {
        if (this._surfaceHidden === hidden || this._destroyed)
            return;
        this._surfaceHidden = hidden;
        this._syncBackground();
    }

    /** Theme colours, border width and corner radius of the popup box in logical pixels. */
    getSurfaceStyle() {
        const node = this._themeProbe.get_theme_node();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
        const rgba = ({red, green, blue, alpha}) => [red / 255, green / 255, blue / 255, alpha / 255];
        const borderWidth = node.get_border_width(St.Side.TOP) / scale;
        const radius = node.get_border_radius(St.Corner.TOPLEFT) / scale;
        return {
            bg: rgba(node.get_background_color()),
            border: rgba(node.get_border_color(St.Side.TOP)),
            borderWidth: Number.isFinite(borderWidth) ? borderWidth : 1,
            radius: Number.isFinite(radius) && radius > 0 ? radius : 16,
        };
    }

    /** Where the two wings of the notch belong in here: [left, right]. */
    landings(tab) {
        const view = this._activeView;
        const targets = view?.landings?.(tab);
        if (targets)
            return targets;
        const [icon, label] = this._tabBar.parts(tab);
        return [{to: icon}, {to: label}];
    }

    closeMenu() {
        this._menu.close();
    }

    get isDragging() {
        return !!this._views.get(this._activeTab)?.isDragging;
    }

    get _textFocused() {
        const focus = global.stage.key_focus;
        return focus instanceof Clutter.Text && this._contentActor.contains(focus);
    }

    /** Whether something is being typed, which closing the panel would interrupt. */
    get isTyping() {
        return this._typed && this._textFocused;
    }

    get _activeView() {
        return this._views.get(this._activeTab) ?? null;
    }

    setTab(name) {
        const next = String(name).toLowerCase();
        const tab = TABS.find(candidate => candidate.name === next);
        if (!tab || this._destroyed)
            return;
        if (next === this._activeTab) {
            this._tabBar.select(next, false);
            return;
        }

        const previous = this._activeTab;
        const oldView = this._views.get(previous);
        const oldActor = oldView?.actor;
        const focus = global.stage.key_focus;
        const focusWasInside = focus && oldActor?.contains(focus);

        oldActor?.hide();

        this._activeTab = next;
        const view = this._ensureView(next);
        if (!view)
            return;
        const {actor} = view;
        actor.show();
        // While the popup pours out, it already moves.
        this._tabBar.select(next, this._menu.isOpen && !this._surfaceHidden);

        if (focusWasInside)
            this._tabBar.grabFocus(next);
        this._syncActiveViews();
        this.emit('tab-changed', next, previous);
    }

    // Outside of uiGroup, where Blur My Shell sets its class, the probe has what the theme gives.
    _syncBackground() {
        const node = this._themeProbe.get_theme_node();
        const veme = vemeStyle();
        for (const [name, on] of [['np-veme', veme], ['np-veme-light', veme === 'light']]) {
            if (on)
                this._menu.box.add_style_class_name(name);
            else
                this._menu.box.remove_style_class_name(name);
        }
        const css = ({red, green, blue, alpha}) => `rgba(${red}, ${green}, ${blue}, ${alpha / 255})`;
        if (this._surfaceHidden) {
            this._menu.box.style = `color: ${css(node.get_foreground_color())} !important; ` +
                'background-color: transparent !important; ' +
                'border-color: transparent !important; ' +
                'box-shadow: none !important;';
            return;
        }
        this._menu.box.style = `color: ${css(node.get_foreground_color())} !important; ` +
            `background-color: ${css(node.get_background_color())} !important; ` +
            `border-color: ${css(node.get_border_color(St.Side.TOP))} !important;`;
    }

    _syncActiveViews() {
        if (this._destroyed)
            return;
        const active = this._menu.isOpen && this._menu.box.mapped;
        const next = active ? this._activeView : null;
        if (this._runningView !== next) {
            this._runningView?.stop?.();
            this._runningView = next;
            next?.start?.();
        }
        if (!active) {
            // Free memory: destroy inactive views while the panel is closed.
            // They are recreated lazily on next visit via _ensureView(). A busy one still waits
            // for an answer, such as from a file chooser, and goes the next time.
            for (const [name, view] of this._views) {
                if (name !== this._activeTab && !view.busy) {
                    view.destroy?.();
                    this._views.delete(name);
                }
            }
            return;
        }
        this.sync();
        this.syncSources();
        this._activeView?.updateCover?.(this._artwork);
    }

    updateCover(artwork) {
        this._artwork = artwork;
        this._activeView?.updateCover?.(artwork);
    }

    _keepFocus(update) {
        const focus = global.stage.key_focus;
        update();
        if (focus && !global.stage.key_focus)
            this._tabBar.grabFocus(this._activeTab);
    }

    sync() {
        if (!this._menu.isOpen)
            return;
        this._keepFocus(() => this._activeView?.sync?.());
    }

    syncSources() {
        if (!this._menu.isOpen)
            return;
        this._keepFocus(() => this._activeView?.syncSources?.());
    }

    updateTime() {
        if (this._menu.isOpen)
            this._activeView?.updateTime?.();
    }

    _destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._openChangedId) {
            this._menu.disconnect(this._openChangedId);
            this._openChangedId = 0;
        }
        this._themeProbe.destroy();
        this._runningView?.stop?.();
        this._runningView = null;
        for (const view of this._views.values()) {
            if (view)
                view.destroy?.();
        }
        this._views.clear();
        this.disconnectAll();
    }
}
