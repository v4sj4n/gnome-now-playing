import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {FrameTime, LiquidMorph, placePassenger} from './services/liquidMorph.js';

// Room around the dropdown for its shadow, and for the liquid to swing past its edges.
const CANVAS_PAD = 48;
// The corners of the notch, as in stylesheet.css.
const ROOT_RADIUS = 15;
const NOTCH_COLOR = [0, 0, 0, 1];

// All lengths are in pixels of the actor, from the middle of the bottom of the bar, y down.
const LIQUID_DECLARATIONS = `
uniform vec2 size;
uniform vec2 origin;
uniform vec4 root;    // x, half width, bottom, radius
uniform vec4 body;    // x, y, half width, half height
uniform vec4 fluid;   // radius of the body, tension, width of the neck, sag
uniform vec3 look;    // tint, shadow, whether the root itself is drawn
uniform vec4 ink;     // the colour of the notch
uniform vec4 surface; // the colour of the dropdown
uniform vec4 rim;     // its border
uniform vec2 line;    // the width of the border, one pixel
uniform vec2 loose;   // whether all of the notch falls, from where it has a shadow

float np_box(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float np_body(vec2 p) {
    vec2 q = p - body.xy;
    float across = clamp(q.x / body.z, -1.0, 1.0);
    // Only the lower half hangs through, most in the middle.
    q.y -= fluid.w * (1.0 - across * across) * smoothstep(0.0, 1.0, q.y / body.w);
    return np_box(q, body.zw, fluid.x);
}

float np_root(vec2 p) {
    // Far beyond the top of the screen, so that only the lower corners are round.
    return np_box(p - vec2(root.x, root.z - 200.0), vec2(root.y, 200.0), min(root.w, root.y));
}

float np_liquid(vec2 p) {
    float a = np_root(p);
    float b = np_body(p);
    float dx = (p.x - mix(root.x, body.x, 0.5)) / fluid.z;
    float k = fluid.y * exp(-dx * dx) + 0.001;
    float h = max(k - abs(a - b), 0.0) / k;
    return min(a, b) - h * h * h * k / 6.0;
}
`;

const LIQUID_CODE = `
// Clutter pads its offscreen texture by two pixels before the actor and one after it.
vec2 p = cogl_tex_coord0_in.xy * (size + 3.0) - 2.0 - origin;
float px = line.y;
float d = np_liquid(p);
float cover = 1.0 - smoothstep(-0.5 * px, 0.5 * px, d);

// Dark from the notch down, until all of it has the colour of the dropdown.
float t = smoothstep(0.0, 1.0, clamp(look.x * 2.0 - 1.0 + clamp(p.y / 110.0, 0.0, 1.0), 0.0, 1.0));
// The notch itself stays black, down to somewhere in the neck.
t *= smoothstep(-14.0, 14.0, np_root(p) - np_body(p));
vec4 fill = mix(ink, surface, t);

float edge = smoothstep(-line.x - 0.5 * px, -line.x + 0.5 * px, d);
float edge_alpha = max(rim.a * t, 0.16);
edge_alpha = mix(edge_alpha, rim.a, t);
fill.rgb = mix(fill.rgb, rim.rgb, edge * edge_alpha);

// Without a notch there is nothing to draw above the bottom of the bar.
float shown = max(look.z, smoothstep(-0.5 * px, 0.5 * px, p.y));
float alpha = fill.a * cover * shown;

// As in the theme, and in stylesheet.css.
float away = max(np_body(p - vec2(0.0, 5.0)), 0.0);
float shadow = 0.32 * look.y * exp(-away * away / 190.0) * smoothstep(-2.0, 10.0, p.y - loose.y);
away = max(np_body(p - vec2(0.0, 3.0)), 0.0);
shadow = max(shadow, 0.23 * loose.x * (1.0 - look.y) * exp(-away * away / 34.0));
shadow *= 1.0 - cover;
cogl_color_out = vec4(fill.rgb * alpha, alpha + shadow * (1.0 - alpha));
`;

// The snippet is identical for every instance; build it once and share it.
let _sharedSnippet = null;
function getSharedSnippet() {
    if (!_sharedSnippet) {
        _sharedSnippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, LIQUID_DECLARATIONS, null);
        _sharedSnippet.set_replace(LIQUID_CODE);
    }
    return _sharedSnippet;
}

const LiquidEffect = GObject.registerClass(
class NotchbarLiquidEffect extends Clutter.ShaderEffect {
    vfunc_get_static_snippet() {
        return getSharedSnippet();
    }

    set(uniforms) {
        for (const [name, values] of Object.entries(uniforms))
            this.set_uniform_float(name, values.length, values);
    }
});

function logicalBounds(actor, scale) {
    const {origin, size} = actor.get_transformed_extents();
    return {
        x: origin.x / scale,
        y: origin.y / scale,
        width: size.width / scale,
        height: size.height / scale,
    };
}

/**
 * Replaces the popup menu's default fade/slide with a liquid droplet that drops
 * down from the notch (or panel button) and fills up into the dropdown card.
 * When wrapped around a notch, the left and right wings hide while open and
 * ride inside the liquid morph. All of the notch falls and becomes the card,
 * from the camera, or from the edge of the screen if there is none (`hasCamera`).
 */
export class LiquidDrop {
    constructor(button, gap, panel, {wings = [], getPassengers = () => [], getPanelBox = () => Main.layoutManager.panelBox, hasCamera = () => true} = {}) {
        this._button = button;
        this._gap = gap;
        this._panel = panel;
        this._wings = wings;
        this._getPassengers = getPassengers;
        this._getPanelBox = getPanelBox;
        this._hasCamera = hasCamera;
        this._passengers = [];
        this._raisePassengers = false;
        this._wingsHidden = false;
        this._menu = button.menu;
        this._actor = button.menu.actor;
        this._morph = new LiquidMorph();
        this._frameTime = new FrameTime();
        this._animating = false;
        this._waitingForTarget = false;
        this._pendingCloseComplete = null;
        this._timeline = null;
        this._destroyed = false;
        this._target = null;
        this._anchor = null;
        this._origin = {x: 0, y: 0};
        this._size = {width: 0, height: 0};
        this._scale = 1;
        this._style = {
            bg: [0.13, 0.15, 0.18, 0.96],
            border: [1, 1, 1, 0.12],
            borderWidth: 1,
            radius: 16,
        };
        // Pre-allocated uniform arrays — mutated in place each frame to avoid GC churn.
        this._uniforms = {
            size: [0, 0],
            origin: [0, 0],
            root: [0, 0, 0, 0],
            body: [0, 0, 0, 0],
            fluid: [0, 0, 0, 0],
            look: [0, 0, 0],
            ink: [0, 0, 0, 0],
            surface: [0, 0, 0, 0],
            rim: [0, 0, 0, 0],
            loose: [0, 0],
            line: [0, 0],
        };

        // The effect paints over it, and needs something to paint over.
        this._canvas = new Clutter.Actor({
            visible: false,
            reactive: false,
            background_color: new Cogl.Color({red: 0, green: 0, blue: 0, alpha: 255}),
        });
        this._effect = new LiquidEffect();
        this._canvas.add_effect(this._effect);
        // Behind the top bar so the droplet emerges cleanly from underneath the notch pill.
        Main.uiGroup.insert_child_below(this._canvas, this._getUiBarSibling());

        this._passengerLayer = new Clutter.Actor();
        Main.uiGroup.add_child(this._passengerLayer);

        this._origOpen = this._actor.open;
        this._origClose = this._actor.close;
        this._actor.open = (animate, onComplete) => this._open(animate, onComplete);
        this._actor.close = (animate, onComplete) => this._close(animate, onComplete);
    }

    _setWingsHidden(hidden) {
        const hide = !!(hidden && this._gap.visible);
        if (this._wingsHidden === hide)
            return;
        this._wingsHidden = hide;
        if (hide)
            this._button.add_style_class_name('np-wings-hidden');
        else
            this._button.remove_style_class_name('np-wings-hidden');
        for (const wing of this._wings)
            wing.opacity = hide ? 0 : 255;
    }

    _clearPassengers() {
        for (const {to, same} of this._passengers) {
            if (same && to)
                to.opacity = 255;
        }
        this._passengers = [];
        this._passengerLayer?.destroy_all_children();
    }

    /** Captures notch wing clones and their popup landing spots for the current transition. */
    syncPassengers(force = false) {
        if (this._destroyed || !this._animating || !this._gap.visible) {
            this._clearPassengers();
            return;
        }
        if (!force && this._morph.isClosing && this._passengers.length)
            return;
        this._clearPassengers();
        const scale = this._scale;
        const specs = this._getPassengers();
        const opening = this._morph.isOpening;
        this._passengers = specs
            .filter(({from}) => from?.visible)
            .map(({from, to, same, side = 0}) => {
                const clone = new Clutter.Clone({source: same && to ? to : from});
                this._passengerLayer.add_child(clone);
                if (same && to)
                    to.opacity = 0;
                const start = logicalBounds(from, scale);
                const end = !opening && to?.mapped && to.has_allocation()
                    ? logicalBounds(to, scale)
                    : null;
                return {from, to, same: !!same, side, clone, start, end};
            });
        this._raisePassengers = true;
        this._applyPassengers(this._lastShape);
    }

    _applyPassengers(shape) {
        if (!this._passengers.length || !shape)
            return;
        const scale = this._scale;
        for (const passenger of this._passengers) {
            const {from, to, same, side, clone} = passenger;
            if (from?.mapped && from.has_allocation())
                passenger.start = logicalBounds(from, scale);
            if (this._morph.isOpening && to?.mapped && to.has_allocation())
                passenger.end = logicalBounds(to, scale);
            const rect = placePassenger(shape, passenger.start, passenger.end, {same, side});
            clone.set_position(rect.x * scale, rect.y * scale);
            clone.set_size(rect.width * scale, rect.height * scale);
            clone.opacity = Math.round(255 * rect.opacity);
        }
    }

    _shouldAnimate(animate) {
        if (animate === PopupAnimation.NONE)
            return false;
        const {enable_animations: animations, reduced_motion: reduced} = St.Settings.get();
        return !!(animations && !reduced && this._button.mapped);
    }

    _open(animate, onComplete) {
        if (this._destroyed) {
            this._origOpen.call(this._actor, animate, onComplete);
            return;
        }
        if (!this._shouldAnimate(animate)) {
            this.reset(true);
            this._origOpen.call(this._actor, animate, onComplete);
            return;
        }

        const wasClosing = this._animating && this._morph.isClosing;
        this._pendingCloseComplete = null;
        this._actor.reactive = true;
        this._origOpen.call(this._actor, PopupAnimation.NONE, onComplete);

        this._scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this._style = this._panel.getSurfaceStyle();
        this._anchor = this._measureAnchor();

        if (!wasClosing) {
            this._morph.reset(false);
            this._target = this._measureTarget();
            this._waitingForTarget = !this._target;
            // Until the popup has a size, only the notch is drawn, for which any will do.
            this._target ??= {
                x: this._anchor.x - 200, y: this._anchor.y, width: 400, height: 200, radius: this._style.radius,
            };
        } else {
            this._target = this._measureTarget() ?? this._target;
            this._waitingForTarget = false;
        }

        this._setWingsHidden(true);
        this._morph.setGoal(true);
        this._beginMorph();
        // The menu has told that it opens already, before there was a morph to carry anything.
        this.syncPassengers(true);
        this._applyFrame();
    }

    _close(animate, onComplete) {
        if (this._destroyed || !this._actor.visible) {
            this.reset(false);
            this._origClose.call(this._actor, animate, onComplete);
            return;
        }
        if (!this._shouldAnimate(animate)) {
            this.reset(false);
            this._origClose.call(this._actor, animate, onComplete);
            return;
        }

        this._pendingCloseComplete = onComplete ?? null;
        this._actor.reactive = false;
        this._scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this._style = this._panel.getSurfaceStyle();
        this._anchor = this._measureAnchor();
        this._target = this._measureTarget() ?? this._target;

        if (!this._target) {
            this._finishClose();
            return;
        }

        if (!this._animating)
            this._morph.reset(true);
        this._waitingForTarget = false;
        this._setWingsHidden(true);
        this._morph.setGoal(false);
        this._beginMorph();
        this.syncPassengers(true);
        this._applyFrame();
    }

    _beginMorph() {
        this._animating = true;
        this._actor.add_style_class_name('np-liquid-morphing');
        this._panel.setSurfaceHidden(true);
        this._syncCanvasBounds();
        // Right beneath the bar, above the windows. Not on each frame: it makes the shell draw all anew.
        // If all of the notch falls, it does so in front of the bar.
        Main.uiGroup.set_child_below_sibling(this._canvas,
            this._morph.whole ? this._actor : this._getUiBarSibling());
        Main.uiGroup.set_child_above_sibling(this._passengerLayer, null);
        this._canvas.show();

        if (this._timeline)
            return;

        this._frameTime.reset();
        this._timeline = new Clutter.Timeline({
            actor: this._canvas,
            duration: 1000,
            repeat_count: -1,
        });
        this._timeline.connect('new-frame', timeline => {
            if (this._destroyed)
                return;
            // The menu puts itself on top once it has opened, and its cards would hide what flies into them.
            if (this._raisePassengers) {
                this._raisePassengers = false;
                Main.uiGroup.set_child_above_sibling(this._passengerLayer, null);
            }
            if (this._waitingForTarget) {
                const target = this._measureTarget();
                if (!target)
                    return;
                this._target = target;
                this._waitingForTarget = false;
                this._syncCanvasBounds();
            } else if (this._morph.isOpening) {
                // What is in the popup can still change its size.
                const {_target: old} = this;
                const target = this._measureTarget();
                if (target && ['x', 'y', 'width', 'height'].some(key => target[key] !== old[key])) {
                    this._target = target;
                    this._syncCanvasBounds();
                }
            }

            this._morph.advance(this._frameTime.next(timeline.get_delta() / 1000));
            if (this._morph.finished) {
                if (this._morph.isOpening)
                    this._finishOpen();
                else
                    this._finishClose();
                return;
            }
            this._applyFrame();
        });
        this._timeline.start();
    }

    _getUiBarSibling() {
        const panelBox = this._getPanelBox();
        let actor = panelBox;
        while (actor && actor.get_parent() !== Main.uiGroup)
            actor = actor.get_parent();
        return actor ?? Main.layoutManager.panelBox;
    }

    _measureAnchor() {
        const scale = this._scale;
        const panelBox = this._getPanelBox() ?? Main.layoutManager.panelBox;
        const [barX, barY] = panelBox.get_transformed_position();
        const [, barHeight] = panelBox.get_transformed_size();
        const button = logicalBounds(this._button, scale);
        const wrapped = this._gap.visible;
        const gap = wrapped ? logicalBounds(this._gap, scale) : button;
        const barTop = Number.isFinite(barY) ? barY : panelBox.y;
        const barBottom = Number.isFinite(barHeight) && barHeight > 0 ? barTop + barHeight : panelBox.y + panelBox.height;
        const bottom = Math.max(barBottom / scale, button.y + button.height);
        this._morph.whole = wrapped;
        return {
            x: gap.x + gap.width / 2,
            y: Math.round(bottom),
            pill: button.width / 2,
            gap: wrapped ? gap.width / 2 : Math.min(button.width / 2, 40),
            top: barTop / scale,
            camera: wrapped && this._hasCamera(),
            wrapped,
        };
    }

    _measureTarget() {
        const box = this._menu.box;
        if (!box?.mapped || !box.has_allocation())
            return null;
        const {origin, size} = box.get_transformed_extents();
        if (size.width < 20 || size.height < 20)
            return null;
        const scale = this._scale;
        return {
            x: origin.x / scale,
            y: origin.y / scale,
            width: size.width / scale,
            height: size.height / scale,
            radius: this._style.radius,
        };
    }

    _syncCanvasBounds() {
        const {_scale: scale, _anchor: anchor, _target: target} = this;
        if (!target)
            return;
        const reach = anchor.pill + CANVAS_PAD;
        const left = Math.floor(Math.min(target.x - CANVAS_PAD, anchor.x - reach));
        const right = Math.ceil(Math.max(target.x + target.width + CANVAS_PAD, anchor.x + reach));
        const bottom = Math.ceil(target.y + target.height + CANVAS_PAD);
        this._origin = {x: left, y: anchor.top};
        this._size = {width: (right - left) * scale, height: (bottom - anchor.top) * scale};
        this._canvas.set_position(left * scale, anchor.top * scale);
        this._canvas.set_size(this._size.width, this._size.height);
    }

    _applyFrame() {
        const content = this._panel.contentActor;
        if (!this._anchor || !this._target) {
            this._lastShape = null;
            if (content)
                content.opacity = 0;
            return;
        }
        const shape = this._morph.sample(this._target, this._anchor);
        this._lastShape = shape;
        if (content) {
            content.opacity = Math.round(255 * shape.contentOpacity);
            const {_target: target, _scale: scale} = this;
            content.set_pivot_point(0.5, 0.5);
            content.set_scale(shape.contentScale, shape.contentScale);
            content.translation_x = (shape.cx - target.x - target.width / 2) * scale;
            content.translation_y = (shape.cy - target.y - target.height / 2) * scale;
        }
        this._applyPassengers(shape);
        this._paint(shape);
    }

    _paint(shape) {
        const {_scale: scale, _anchor: anchor, _origin: origin, _size: size} = this;
        const {bg, border, borderWidth} = this._style;
        const {root} = shape;
        const u = this._uniforms;
        u.size[0] = size.width; u.size[1] = size.height;
        u.origin[0] = (anchor.x - origin.x) * scale; u.origin[1] = (anchor.y - origin.y) * scale;
        u.root[0] = (root.x - anchor.x) * scale;
        u.root[1] = root.halfWidth * scale;
        u.root[2] = (root.bottom - anchor.y) * scale;
        u.root[3] = ROOT_RADIUS * scale;
        u.body[0] = (shape.cx - anchor.x) * scale;
        u.body[1] = (shape.cy - anchor.y) * scale;
        u.body[2] = shape.width / 2 * scale;
        u.body[3] = shape.height / 2 * scale;
        u.fluid[0] = shape.radius * scale;
        u.fluid[1] = shape.tension * scale;
        u.fluid[2] = shape.neck * scale;
        u.fluid[3] = shape.sag * scale;
        u.look[0] = shape.tint; u.look[1] = shape.shadow; u.look[2] = anchor.wrapped ? 1 : 0;
        u.ink = anchor.wrapped ? NOTCH_COLOR : bg;
        u.surface = bg;
        u.rim = border;
        if (shape.whole) {
            u.loose[0] = 1; u.loose[1] = (anchor.top - anchor.y) * scale;
        } else {
            u.loose[0] = 0; u.loose[1] = 0;
        }
        u.line[0] = borderWidth * scale;
        u.line[1] = 1 / (this._canvas.get_resource_scale() || 1);
        this._effect.set(u);
    }

    _finishOpen() {
        this._stopTimeline();
        this._clearPassengers();
        this._animating = false;
        this._waitingForTarget = false;
        this._lastShape = null;
        this._canvas.hide();
        this._actor.remove_style_class_name('np-liquid-morphing');
        this._panel.setSurfaceHidden(false);
        this._setWingsHidden(true);
        this._resetContent();
        this._actor.reactive = true;
    }

    _finishClose() {
        const done = this._pendingCloseComplete;
        this._pendingCloseComplete = null;
        this._stopTimeline();
        this._clearPassengers();
        this._animating = false;
        this._waitingForTarget = false;
        this._lastShape = null;
        this._canvas.hide();
        this._actor.remove_style_class_name('np-liquid-morphing');
        this._panel.setSurfaceHidden(false);
        this._setWingsHidden(false);
        this._resetContent();
        this._actor.reactive = true;
        this._origClose.call(this._actor, PopupAnimation.NONE, done);
    }

    _resetContent() {
        const content = this._panel.contentActor;
        if (!content)
            return;
        content.opacity = 255;
        content.set_scale(1, 1);
        content.translation_x = content.translation_y = 0;
    }

    _stopTimeline() {
        this._timeline?.stop();
        this._timeline = null;
    }

    /** Immediately stops any running morph and restores the native popup visuals. */
    reset(open = this._menu.isOpen) {
        this._pendingCloseComplete = null;
        this._stopTimeline();
        this._clearPassengers();
        this._animating = false;
        this._waitingForTarget = false;
        this._lastShape = null;
        this._morph.reset(open);
        this._canvas.hide();
        this._actor.remove_style_class_name('np-liquid-morphing');
        this._panel.setSurfaceHidden(false);
        this._setWingsHidden(open);
        this._resetContent();
        this._actor.reactive = true;
    }

    destroy() {
        this._destroyed = true;
        this.reset(false);
        this._actor.open = this._origOpen;
        this._actor.close = this._origClose;
        this._passengerLayer.destroy();
        this._canvas.destroy();
    }
}
