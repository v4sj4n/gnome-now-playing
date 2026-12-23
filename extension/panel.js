import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {AiHubView} from './tabs/aiHubView.js';
import {MediaView} from './tabs/mediaView.js';
import {MonitorView} from './tabs/monitorView.js';
import {UtilitiesView} from './tabs/utilitiesView.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;
// Of labels that are less important than the ones beside them.
export const SECONDARY_OPACITY = 180;

export function clock(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const pad = n => String(n).padStart(2, '0');
    return `${hours ? hours + ':' + pad(minutes) : minutes}:${pad(Math.floor(seconds) % 60)}`;
}

export const WavySlider = GObject.registerClass(
class NotchbarWavySlider extends Slider {
    _init() {
        super._init(0);
        this._phase = 0;
        this._amp = 0;
        this._playing = false;
        this._tickId = 0;
        this.connect('destroy', () => this._stopWave());
    }

    setPlaying(playing, animate) {
        const active = !!(playing && animate);
        if (this._playing === active && (active || !animate))
            return;
        this._playing = active;
        if (!animate) {
            this._stopWave();
            this._amp = 0;
            this.queue_repaint();
            return;
        }
        if (!this._tickId) {
            let last = GLib.get_monotonic_time();
            this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
                const now = GLib.get_monotonic_time();
                const dt = Math.min(0.1, (now - last) / 1e6);
                last = now;
                const target = this._playing ? 1 : 0;
                const step = dt / 0.22;
                if (this._amp < target)
                    this._amp = Math.min(target, this._amp + step);
                else if (this._amp > target)
                    this._amp = Math.max(target, this._amp - step);
                if (this._amp > 0.001)
                    this._phase = (this._phase + dt * 5.2) % (2 * Math.PI);
                this.queue_repaint();
                if (!this._playing && this._amp <= 0.001) {
                    this._tickId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _stopWave() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const themeNode = this.get_theme_node();
        const [width, height] = this.get_surface_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const rtl = this.get_text_direction() === Clutter.TextDirection.RTL;
        const cy = height / 2;
        const pad = Math.max(this._handleRadius, 4 * scale);
        const trackW = Math.max(0, width - 2 * pad);
        const progress = Math.clamp(this._value / (this._maxValue || 1), 0, 1);
        const startX = rtl ? width - pad : pad;
        const endX = rtl ? pad : width - pad;
        const handleX = rtl ? startX - trackW * progress : startX + trackW * progress;
        const stroke = 3 * scale;

        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        cr.setLineWidth(stroke);

        const bgColor = this._barLevelColor ?? themeNode.get_color('-barlevel-background-color');
        const activeColor = this._barLevelActiveColor ?? themeNode.get_color('-barlevel-active-background-color');

        // Remaining straight track
        if (Math.abs(endX - handleX) > 0.5) {
            cr.setSourceColor(bgColor);
            cr.moveTo(handleX, cy);
            cr.lineTo(endX, cy);
            cr.stroke();
        }

        // Played wavy track
        const span = Math.abs(handleX - startX);
        if (span > 0.5) {
            const amp = 3.2 * scale * this._amp;
            const lambda = 20 * scale;
            const step = 1.5 * scale;
            const dir = rtl ? -1 : 1;
            const k = 2 * Math.PI / lambda;
            const taperWidth = 5 * scale;

            cr.setSourceColor(activeColor);
            cr.moveTo(startX, cy);
            if (amp <= 0.1) {
                cr.lineTo(handleX, cy);
            } else {
                for (let d = step; d < span; d += step) {
                    const taper = Math.min(1, d / taperWidth, (span - d) / taperWidth);
                    cr.lineTo(startX + dir * d, cy + amp * taper * Math.sin(d * k - this._phase));
                }
                cr.lineTo(handleX, cy);
            }
            cr.stroke();
        }

        // The round handle of the stock slider
        if (this._handleRadius > 0) {
            cr.setSourceColor(themeNode.get_foreground_color());
            cr.arc(handleX, cy, this._handleRadius, 0, 2 * Math.PI);
            cr.fill();
        }

        cr.$dispose();
    }
});

export class Cover {
    constructor(artwork, small, size = small ? 20 : 56) {
        const radius = size === 20 ? 4 : size === 56 ? 8 : Math.max(4, Math.round(size * 0.18));
        this.actor = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            style: `width: ${size}px; height: ${size}px; border-radius: ${radius}px;`,
            style_class: small ? 'np-thumb' : 'np-cover',
            x_expand: false, y_expand: false,
            y_align: CENTER,
        });
        this._note = new St.Icon({icon_name: 'audio-x-generic-symbolic', x_align: CENTER, y_align: CENTER});
        this._image = new St.Widget({content: artwork.content, x_expand: true, y_expand: true});
        this._image.set_content_scaling_filters(Clutter.ScalingFilter.TRILINEAR, Clutter.ScalingFilter.LINEAR);

        // Clutter 51 pads its offscreen texture by two logical pixels before the actor and one after it.
        const mask = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, null, `
            float side = ${size}.0;
            float r = ${radius}.0;
            vec2 xy = cogl_tex_coord0_in.xy * (side + 3.0) - 2.0;
            vec2 p = abs(xy - side * 0.5) - (side * 0.5 - r);
            float d = length(max(p, vec2(0.0))) + min(max(p.x, p.y), 0.0) - r;
            float pixel = fwidth(xy.x);
            cogl_color_out.rgb = mix(cogl_color_out.rgb, vec3(cogl_color_out.a),
                0.09 * smoothstep(-1.5 * pixel, -0.5 * pixel, d));
            cogl_color_out *= 1.0 - smoothstep(-0.5 * pixel, 0.5 * pixel, d);
        `);
        this._image.add_effect(Clutter.ShaderEffect.new_with_snippet(mask));
        this.actor.add_child(this._image);
        this.actor.add_child(this._note);
        this.sync(artwork);
    }

    sync(artwork) {
        this._note.visible = !artwork.hasCover;
        this._image.visible = artwork.hasCover;
    }
}

/** A button styled by the shell theme; `style` is a list of its classes. */
export function button(name, action, style = 'icon-button flat', child = new St.Icon()) {
    const actor = new St.Button({
        can_focus: true,
        track_hover: true,
        style_class: style,
        accessible_name: name,
        y_align: CENTER,
        child,
    });
    actor.connect('clicked', () => action());
    return actor;
}

export function sensitive(actor, enabled) {
    actor.reactive = actor.can_focus = enabled;
    actor.opacity = enabled ? 255 : 128;
}

export function mode(actor, state, name, icon) {
    actor.visible = state !== null;
    actor.checked = !!state;
    actor.accessible_name = name;
    actor.child.icon_name = icon;
}

const TABS = [
    {name: 'media', label: 'Media', icon: 'folder-music-symbolic'},
    {name: 'utilities', label: 'Utilities', icon: 'applications-utilities-symbolic'},
    {name: 'monitor', label: 'Monitor', icon: 'power-profile-performance-symbolic'},
    {name: 'ai', label: 'AI', icon: 'starred-symbolic'},
];

function tabContent({icon, label}) {
    const box = new St.BoxLayout({style_class: 'np-tab-box', x_align: CENTER});
    box.add_child(new St.Icon({icon_name: icon, y_align: CENTER}));
    box.add_child(new St.Label({text: label, y_align: CENTER}));
    return box;
}

/** What a tab shows in place of its content while there is none. */
export function placeholder(icon, text) {
    const box = new St.BoxLayout({
        orientation: VERTICAL,
        style_class: 'np-placeholder',
        x_expand: true,
        y_expand: true,
        y_align: CENTER,
    });
    box.add_child(new St.Icon({icon_name: icon, x_align: CENTER}));
    box.add_child(new St.Label({text, x_align: CENTER}));
    return box;
}

/** The four-tab popup, drawn by the shell theme. The individual views own their controls and timers. */
export class Panel extends EventEmitter {
    constructor(menu, players, artwork, services) {
        super();
        this._menu = menu;
        this._players = players;
        this._artwork = artwork;
        this._activeTab = 'media';
        this._views = new Map();
        this._tabButtons = new Map();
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

        const box = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-content'});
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
        const views = {
            media: new MediaView(context),
            utilities: new UtilitiesView(context),
            monitor: new MonitorView(context),
            ai: new AiHubView(context),
        };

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
            button.connect('clicked', () => this.setTab(tab.name));
            tabBar.add_child(button);
            this._tabButtons.set(tab.name, button);

            const view = views[tab.name];
            const {actor} = view;
            actor.visible = tab.name === this._activeTab;
            this._content.add_child(actor);
            this._views.set(tab.name, view);
        }
        this._updateTabButtons();

        this._openChangedId = menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._syncBackground();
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

        oldView?.stop?.();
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
        const css = ({red, green, blue, alpha}) => `rgba(${red}, ${green}, ${blue}, ${alpha / 255})`;
        this._menu.box.style = `color: ${css(node.get_foreground_color())} !important; ` +
            `background-color: ${css(node.get_background_color())} !important; ` +
            `border-color: ${css(node.get_border_color(St.Side.TOP))} !important;`;
    }

    _syncActiveViews() {
        if (this._destroyed)
            return;
        const active = this._menu.isOpen && this._menu.box.mapped;
        for (const [name, view] of this._views) {
            if (active && name === this._activeTab)
                view.start?.();
            else
                view.stop?.();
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
        for (const view of this._views.values()) {
            view.stop?.();
            view.destroy?.();
        }
        this._views.clear();
        this._tabButtons.clear();
        this.disconnectAll();
    }
}
