import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {clickable} from './ui/controls.js';
import {DashboardView} from './tabs/dashboardView.js';
import {openingTab} from './services/pillPriority.js';
import {AiHubView} from './tabs/aiHubView.js';
import {MediaView} from './tabs/mediaView.js';
import {MonitorView} from './tabs/monitorView.js';
import {ShelfView} from './tabs/shelfView.js';
import {UtilitiesView} from './tabs/utilitiesView.js';
import {vemeStyle} from './ui/playerColors.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

// Each view owns its actor and receives start/stop while mapped, then destroy on teardown.
const TABS = [
    {name: 'home', label: 'Home', icon: 'view-grid-symbolic', View: DashboardView},
    {name: 'media', label: 'Media', icon: 'folder-music-symbolic', View: MediaView},
    {name: 'utilities', label: 'Utilities', icon: 'applications-utilities-symbolic', View: UtilitiesView},
    {name: 'shelf', label: 'Shelf', icon: 'folder-download-symbolic', View: ShelfView},
    {name: 'monitor', label: 'Monitor', icon: 'power-profile-performance-symbolic', View: MonitorView},
    {name: 'ai', label: 'AI', icon: 'starred-symbolic', View: AiHubView},
];

function tabContent({icon, label}) {
    const box = new St.BoxLayout({style_class: 'np-tab-box', x_align: CENTER});
    box.add_child(new St.Icon({icon_name: icon, y_align: CENTER}));
    box.add_child(new St.Label({text: label, y_align: CENTER}));
    return box;
}

/** The popup, drawn by the shell theme. The individual views own their controls and timers. */
export class Panel extends EventEmitter {
    constructor(menu, players, artwork, services) {
        super();
        this._menu = menu;
        this._artwork = artwork;
        this._activeTab = 'home';
        this._runningView = null;
        this._views = new Map();
        this._tabButtons = new Map();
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

        const tabBar = new St.BoxLayout({style_class: 'np-tabbar', x_expand: true});
        tabBar.layout_manager.homogeneous = true;
        box.add_child(tabBar);

        this._content = new St.BoxLayout({
            orientation: VERTICAL,
            style_class: 'np-tab-content',
            x_expand: true,
        });
        box.add_child(this._content);

        const context = {players, artwork, panel: this, ...services};
        for (const tab of TABS) {
            const button = new St.Button({
                style_class: 'button flat np-tab',
                x_expand: true,
                accessible_name: tab.label,
                can_focus: true,
                track_hover: true,
                toggle_mode: true,
                child: tabContent(tab),
            });
            clickable(button);
            button.connect('clicked', () => this.setTab(tab.name));
            tabBar.add_child(button);
            this._tabButtons.set(tab.name, button);

            const view = new tab.View(context);
            const {actor} = view;
            actor.visible = tab.name === this._activeTab;
            this._content.add_child(actor);
            this._views.set(tab.name, view);
        }
        this._updateTabButtons();

        this._openChangedId = menu.connect('open-state-changed', (_menu, open) => {
            if (open) {
                this._syncBackground();
                const next = openingTab(services.getPriority(), services.settings.get_boolean('open-dashboard'));
                if (next && next !== this._activeTab) {
                    this.setTab(next);
                    return;
                }
            }
            this._syncActiveViews();
        });
        menu.box.connect('notify::mapped', () => this._syncActiveViews());
        box.connect('destroy', () => this._destroy());

        // Views must not poll or animate while the popup is closed.
        this._syncActiveViews();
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
        const targets = view.landings?.(tab);
        if (targets)
            return targets;
        const [icon, label] = this._tabButtons.get(tab).child.get_children();
        return [{to: icon}, {to: label}];
    }

    closeMenu() {
        this._menu.close();
    }

    get isDragging() {
        return !!this._views.get(this._activeTab)?.isDragging;
    }

    get _activeView() {
        return this._views.get(this._activeTab);
    }

    setTab(name) {
        const next = String(name).toLowerCase();
        const tab = TABS.find(candidate => candidate.name === next);
        if (!tab || this._destroyed)
            return;
        if (next === this._activeTab) {
            // A toggle button clears itself when clicked; the active tab stays selected.
            this._updateTabButtons();
            return;
        }

        const previous = this._activeTab;
        const oldView = this._views.get(previous);
        const oldActor = oldView?.actor;
        const focus = global.stage.key_focus;
        const focusWasInside = focus && oldActor?.contains(focus);

        oldActor?.hide();

        this._activeTab = next;
        const view = this._views.get(next);
        const {actor} = view;
        actor.show();
        this._updateTabButtons();

        if (focusWasInside)
            this._tabButtons.get(next)?.grab_key_focus();
        this._syncActiveViews();
        this.emit('tab-changed', next, previous);
    }

    _updateTabButtons() {
        for (const [name, button] of this._tabButtons)
            button.checked = name === this._activeTab;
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
        if (!active)
            return;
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
            this._tabButtons.get(this._activeTab)?.grab_key_focus();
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
        for (const view of this._views.values())
            view.destroy?.();
        this._views.clear();
        this._tabButtons.clear();
        this.disconnectAll();
    }
}
