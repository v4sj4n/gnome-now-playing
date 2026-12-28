import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {FrameTime} from '../services/liquidMorph.js';
import {LiquidTabs} from '../services/liquidTabs.js';
import {clickable} from './controls.js';

const CENTER = Clutter.ActorAlign.CENTER;

// All lengths are in pixels of the actor, from its top left.
const DECLARATIONS = `
uniform vec2 size;
uniform vec4 blob;  // x and y of the middle, half width, half height
uniform vec3 shape; // radius, how much lower the middle is, one pixel
uniform vec4 fill;
`;

const CODE = `
// Clutter pads its offscreen texture by two pixels before the actor and one after it.
vec2 p = cogl_tex_coord0_in.xy * (size + 3.0) - 2.0 - blob.xy;
float across = clamp(p.x / blob.z, -1.0, 1.0);
float bend = 1.0 - across * across;
p.y = abs(p.y) + shape.y * bend * bend;
// How steep the edge is there, for it to be as sharp as the rest.
float slope = 4.0 * shape.y * across * bend / blob.z;
vec2 q = abs(p) - blob.zw + shape.x;
float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - shape.x;
d /= sqrt(1.0 + slope * slope);
float cover = 1.0 - smoothstep(-0.5 * shape.z, 0.5 * shape.z, d);
float alpha = fill.a * cover * cogl_color_in.a;
cogl_color_out = vec4(fill.rgb * alpha, alpha);
`;

let sharedSnippet = null;

const LiquidTabEffect = GObject.registerClass(
class NotchbarLiquidTabEffect extends Clutter.ShaderEffect {
    vfunc_get_static_snippet() {
        if (!sharedSnippet) {
            sharedSnippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, null);
            sharedSnippet.set_replace(CODE);
        }
        return sharedSnippet;
    }

    set(uniforms) {
        for (const [name, values] of Object.entries(uniforms))
            this.set_uniform_float(name, values.length, values);
    }
});

const TabRow = GObject.registerClass({
    Signals: {'laid-out': {}},
}, class NotchbarTabRow extends St.BoxLayout {
    vfunc_allocate(box) {
        super.vfunc_allocate(box);
        this.emit('laid-out');
    }
});

function tabContent({icon, label}) {
    const box = new St.BoxLayout({style_class: 'np-tab-box', x_align: CENTER});
    box.add_child(new St.Icon({icon_name: icon, y_align: CENTER}));
    box.add_child(new St.Label({text: label, y_align: CENTER}));
    return box;
}

/**
 * The tab selector. The buttons are laid out for the new tab at once, and only drawn where they
 * were, so that nothing but the bar itself has to be drawn anew while the liquid flows.
 */
export class TabBar {
    constructor(tabs, active, onSelect) {
        this._active = active;
        this._tabs = new Map();
        this._liquid = new LiquidTabs();
        this._frameTime = new FrameTime();
        this._timeline = null;
        this._moving = false;

        this.actor = new St.Widget({
            style_class: 'np-tabbar',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
        });
        // The effect paints over it, and needs something to paint over.
        this._blob = new Clutter.Actor({
            reactive: false,
            x_expand: true,
            y_expand: true,
            background_color: new Cogl.Color({red: 0, green: 0, blue: 0, alpha: 255}),
        });
        this._effect = new LiquidTabEffect();
        this._blob.add_effect(this._effect);
        this.actor.add_child(this._blob);

        this._row = new TabRow({style_class: 'np-tabs', x_expand: true});
        this.actor.add_child(this._row);

        for (const tab of tabs) {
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
            button.connect('clicked', () => onSelect(tab.name));
            this._row.add_child(button);
            const [icon, label] = button.child.get_children();
            this._tabs.set(tab.name, {button, icon, label, x: 0, offset: 0, wet: null});
        }

        // Has the colour that the theme gives a selected tab, which the real one leaves to the liquid.
        this._probe = new St.Button({style_class: 'button flat np-tab-probe', visible: false});
        this._probe.add_style_pseudo_class('checked');
        this.actor.add_child(this._probe);
        this._restProbe = new St.Button({style_class: 'button flat np-tab', visible: false});
        this.actor.add_child(this._restProbe);

        this._probe.connect('style-changed', () => this._paint());
        this._row.connect('laid-out', () => this._laidOut());
        this.actor.connect('notify::mapped', () => {
            if (!this.actor.mapped)
                this._settle();
        });
        this.actor.connect('destroy', () => this._stop());
        this._syncButtons();
    }

    /** The icon and the name of a tab. */
    parts(name) {
        const {icon, label} = this._tabs.get(name);
        return [icon, label];
    }

    grabFocus(name) {
        this._tabs.get(name)?.button.grab_key_focus();
    }

    select(name, animate) {
        if (name !== this._active) {
            const {enable_animations: animations, reduced_motion: reduced} = St.Settings.get();
            this._active = name;
            this._moving = !!(animate && animations && !reduced && this.actor.mapped);
            if (!this._moving)
                this._settle();
        }
        this._syncButtons();
    }

    _syncButtons() {
        for (const [name, {button, label}] of this._tabs) {
            const active = name === this._active;
            // A toggle button clears itself when clicked; the active tab stays selected.
            button.checked = active;
            // There is only room for one name.
            label.visible = active;
        }
    }

    _laidOut() {
        const {button} = this._tabs.get(this._active);
        const left = this._row.x + button.x;
        const right = left + button.width;
        for (const tab of this._tabs.values()) {
            const x = tab.button.x + tab.button.child.x + tab.icon.x;
            if (this._moving)
                tab.offset = tab.x + tab.button.child.translation_x - x;
            tab.x = x;
        }

        if (this._moving) {
            this._moving = false;
            this._liquid.move(left, right);
            this._start();
        } else if (this._timeline) {
            this._liquid.retarget(left, right);
        } else {
            this._liquid.place(left, right);
        }
        this._apply();
    }

    _start() {
        if (this._timeline)
            return;
        this._frameTime.reset();
        this._timeline = new Clutter.Timeline({actor: this._blob, duration: 1000, repeat_count: -1});
        this._timeline.connect('new-frame', timeline => {
            this._liquid.advance(this._frameTime.next(timeline.get_delta() / 1000));
            if (this._liquid.finished)
                this._settle();
            else
                this._colour(this._apply());
        });
        this._timeline.start();
    }

    _stop() {
        this._timeline?.stop();
        this._timeline = null;
    }

    /** Ends where it was going. */
    _settle() {
        this._stop();
        this._moving = false;
        this._liquid.finish();
        this._apply();
        for (const tab of this._tabs.values()) {
            if (tab.wet !== null)
                tab.button.child.style = null;
            tab.wet = null;
        }
    }

    // What the liquid is under has to stand out from it, and what it has yet to reach from the bar.
    _colour({left, right}) {
        const css = probe => {
            const {red, green, blue, alpha} = probe.get_theme_node().get_foreground_color();
            return `color: rgba(${red}, ${green}, ${blue}, ${alpha / 255});`;
        };
        for (const tab of this._tabs.values()) {
            const {button, icon} = tab;
            const middle = this._row.x + tab.x + button.child.translation_x + icon.width / 2;
            const wet = middle > left && middle < right;
            if (tab.wet === wet)
                continue;
            tab.wet = wet;
            button.child.style = css(wet ? this._probe : this._restProbe);
        }
    }

    _apply() {
        const shape = this._paint();
        const {flow} = shape;
        for (const [name, {button, label, offset}] of this._tabs) {
            button.child.translation_x = offset * (1 - flow);
            label.opacity = name === this._active
                ? Math.round(255 * Math.max(0, Math.min(1, flow * 1.4 - 0.4))) : 255;
        }
        return shape;
    }

    _paint() {
        const {scale_factor: scale} = St.ThemeContext.get_for_stage(global.stage);
        const {width, height} = this._blob;
        const shape = this._liquid.sample(scale, Math.max(scale, width - scale), scale);
        if (!this._probe.get_stage() || !width)
            return shape;

        const node = this._probe.get_theme_node();
        const {red, green, blue, alpha} = node.get_background_color();
        const halfWidth = Math.max((shape.right - shape.left) / 2, 1);
        const halfHeight = this._tabs.get(this._active).button.height / 2;
        const pinch = shape.pinch * halfHeight;
        // Rounder as it stretches.
        const corner = node.get_border_radius(St.Corner.TOPLEFT);
        const round = Math.max(0, Math.min(1, shape.pinch * 3));
        const radius = Math.min(corner + (halfHeight - corner) * round, halfWidth, halfHeight);
        this._effect.set({
            size: [width, height],
            blob: [shape.left + halfWidth, height / 2, halfWidth, halfHeight],
            shape: [radius, pinch, 1 / (this._blob.get_resource_scale() || 1)],
            fill: [red / 255, green / 255, blue / 255, alpha / 255],
        });
        return shape;
    }
}
