import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {AiHubView} from './tabs/aiHubView.js';
import {HILLS, hillHeight, palette} from './services/wave.js';
import {MediaView} from './tabs/mediaView.js';
import {MonitorView} from './tabs/monitorView.js';
import {ShelfView} from './tabs/shelfView.js';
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

// Of the seek bar, in pixels at scale 1. The hills have the space above the line, the glow the one around it.
const HILL_HEIGHT = 26;
const GLOW_RADIUS = 16;
const HANDLE_GAP = 6;
const HILL_ALPHAS = [0.95, 0.85, 0.75];

/** A seek bar like Samsung's: while playing, coloured hills roll along the played part of the line. */
export const WavySlider = GObject.registerClass(
class NotchbarWavySlider extends Slider {
    _init() {
        super._init(0);
        this._time = 0;
        this._amp = 0;
        this._playing = false;
        this._tickId = 0;
        this._accent = null;
        this.connect('destroy', () => this._stopWave());
    }

    /** The colour of the cover, as '#rrggbb'. */
    setAccent(accent) {
        const rgb = [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16) / 255);
        this._accent = rgb.every(Number.isFinite) ? rgb : null;
        this.queue_repaint();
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
                const step = dt / 0.4;
                this._amp = this._playing ? Math.min(1, this._amp + step) : Math.max(0, this._amp - step);
                this._time += dt;
                this.queue_repaint();
                if (!this._playing && this._amp === 0) {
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
        const [surfaceWidth, surfaceHeight] = this.get_surface_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const width = surfaceWidth / scale;
        const height = surfaceHeight / scale;
        const rgb = ({red, green, blue}) => [red / 255, green / 255, blue / 255];
        const ink = rgb(this.get_theme_node().get_foreground_color());
        const active = rgb(this._barLevelActiveColor);
        const colours = palette(this._accent ?? active, active);

        const radius = this._handleRadius / scale;
        // Where the pointer moves the handle to, which the shell's slider decides.
        const pad = Math.max(radius, 2);
        const track = Math.max(0, width - 2 * pad);
        const span = track * Math.clamp(this._value / (this._maxValue || 1), 0, 1);
        const y = height - GLOW_RADIUS;

        // From here on, the line starts at 0, 0 and runs to the right.
        cr.scale(scale, scale);
        if (this.get_text_direction() === Clutter.TextDirection.RTL) {
            cr.translate(width, 0);
            cr.scale(-1, 1);
        }
        cr.translate(pad, y);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(3);

        const rest = span + (radius ? radius + HANDLE_GAP : 0);
        if (rest < track) {
            cr.setSourceRGBA(...ink, 0.3);
            cr.moveTo(rest, 0);
            cr.lineTo(track, 0);
            cr.stroke();
        }

        if (span > 0.5) {
            // The line comes out of nothing.
            const fade = Math.min(40, span / 3);
            const line = new Cairo.LinearGradient(0, 0, fade, 0);
            line.addColorStopRGBA(0, ...ink, 0);
            line.addColorStopRGBA(1, ...ink, 1);
            // Where hills cross, their colours add up to a lighter one.
            cr.setOperator(Cairo.Operator.SCREEN);
            HILLS.forEach((hill, i) => {
                if (this._amp === 0)
                    return;
                cr.moveTo(0, 0);
                for (let x = 2; x < span; x += 2)
                    cr.lineTo(x, -HILL_HEIGHT * this._amp * hillHeight(hill, x, span, this._time));
                cr.lineTo(span, 0);
                cr.closePath();
                if (colours[i])
                    cr.setSourceRGBA(...colours[i], HILL_ALPHAS[i]);
                else
                    cr.setSourceRGBA(...ink, 0.85);
                cr.fill();
            });
            cr.setOperator(Cairo.Operator.OVER);
            cr.setSource(line);
            cr.moveTo(0, 0);
            cr.lineTo(span, 0);
            cr.stroke();
        }

        // A track that cannot be sought has no handle.
        if (radius > 0) {
            // Smaller at the ends, where the actor would cut it off.
            const glow = Math.min(GLOW_RADIUS, span + pad, track - span + pad);
            const light = new Cairo.RadialGradient(span, 0, radius * 0.8, span, 0, Math.max(glow, radius));
            light.addColorStopRGBA(0, ...colours[0], 0.7);
            light.addColorStopRGBA(0.5, ...colours[0], 0.22);
            light.addColorStopRGBA(1, ...colours[0], 0);
            cr.setSource(light);
            cr.arc(span, 0, Math.max(glow, radius), 0, 2 * Math.PI);
            cr.fill();
            cr.setSourceRGB(...colours[0]);
            cr.arc(span, 0, radius - 1, 0, 2 * Math.PI);
            cr.fill();
            cr.setLineWidth(2);
            cr.setSourceRGB(...ink);
            cr.arc(span, 0, radius - 1, 0, 2 * Math.PI);
            cr.stroke();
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

/** Shows the hand over what can be clicked. */
export function clickable(actor) {
    actor.set_cursor_type(Clutter.CursorType.POINTER);
    return actor;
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
    return clickable(actor);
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
    {name: 'shelf', label: 'Shelf', icon: 'folder-download-symbolic'},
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

/** The five-tab popup, drawn by the shell theme. The individual views own their controls and timers. */
export class Panel extends EventEmitter {
    constructor(menu, players, artwork, services) {
        super();
        this._menu = menu;
        this._players = players;
        this._artwork = artwork;
        this._activeTab = 'media';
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
        const views = {
            media: new MediaView(context),
            utilities: new UtilitiesView(context),
            shelf: new ShelfView(context),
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
            clickable(button);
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
        if (tab === 'media' && this._activeTab === tab && view.hasTrack)
            return [{to: view.cover.actor, same: true}, {to: view.controls}];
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
