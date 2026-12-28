import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {clickable} from './ui/controls.js';
import {CaseMotion} from './services/caseMotion.js';
import {CARD, GreetingMotion, PAIR_WINDOW_US, canPairDevices, combineDevices} from './services/greetingMotion.js';

// A greeting that had to wait longer than this for the panel to close is no longer news.
const PENDING_MAX_US = 8_000_000;
const GAP = 8;
// Around the card, for its shadow.
const MARGIN = 36;

// A soft band of light across a picture, only where that is opaque.
const Gleam = GObject.registerClass(class NotchbarGleam extends Clutter.ShaderEffect {
    vfunc_get_static_snippet() {
        return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, 'uniform float center;', `
            vec2 place = cogl_tex_coord_in[0].xy - 0.5;
            float away = (place.x + 0.3 * place.y - center) / 0.11;
            cogl_color_out.rgb += 0.23 * exp(-away * away) * cogl_color_out.a;`);
    }

    // In widths of the picture from its middle.
    set center(center) {
        this.enabled = center !== null;
        if (this.enabled)
            this.set_uniform_value('center', center + 0.0001);
    }
});

// One part of a device: a picture, with a soft shadow on the ground that stays when it is lifted.
class Part {
    constructor({file, size, width: partWidth, height: partHeight, shadow, shine}, scale) {
        Object.assign(this, {_scale: scale, _size: size, _width: partWidth, _height: partHeight, _shine: shine});
        const [width, height] = [partWidth * scale, partHeight * scale];
        this.shadow = new St.Widget({
            style_class: 'np-device-shadow',
            width: width * 0.6,
            height: scale,
            visible: shadow,
        });
        this.shadow.set_pivot_point(0.5, 0.5);
        this.actor = new Clutter.Actor({width, height});
        this.actor.set_pivot_point(0.5, 0.5);
        // Icons are square, with the part in the middle.
        const picture = new St.Icon({
            gicon: new Gio.FileIcon({file}),
            icon_size: size,
            x: (width - size * scale) / 2,
            y: (height - size * scale) / 2,
        });
        this._desaturate = new Clutter.DesaturateEffect({factor: 0, enabled: false});
        this._gleam = new Gleam({enabled: false});
        picture.add_effect(this._desaturate);
        picture.add_effect(this._gleam);
        this.actor.add_child(picture);
    }

    // `carried`: it brings its ground along.
    place({x, y, angle, scale: size, opacity = 1, desaturate = 0}, gleam, carried) {
        const scale = this._scale;
        const top = (CARD.height - this._height) / 2;
        const left = CARD.width / 2 + x;
        this.actor.set_position((left - this._width / 2) * scale, (top + y) * scale);
        this.actor.rotation_angle_z = angle;
        this.actor.set_scale(size, size);
        this.actor.opacity = Math.round(255 * opacity);
        // The higher it is, the wider and the fainter.
        const lift = carried ? 0 : Math.min(1, Math.abs(y) / 40);
        const ground = (CARD.height + this._height * size) / 2 + (carried ? y : 0);
        this.shadow.set_position(left * scale - this.shadow.width / 2, (ground + (carried ? -1 : 3)) * scale);
        this.shadow.scale_x = size * (1 + 0.4 * lift);
        this.shadow.opacity = Math.round(255 * (1 - lift) * opacity);
        this._desaturate.enabled = desaturate > 0.001;
        if (this._desaturate.enabled)
            this._desaturate.factor = desaturate;
        this._gleam.center = gleam === null || !this._shine ? null : (gleam - x) / (this._size * size);
    }
}

/**
 * A card that comes out of the bar, under the button, to present a device which has just connected.
 * A device is {id, name, layers, poses}. Each layer is {name, file, size, width, height, shadow,
 * shine}: a square picture that is shown `size` wide, how large the thing in the middle of it is, and
 * whether it has a shadow, and light sweeps over it, which something white dissolves in. Without
 * `poses`, the layers are the one or two parts of the device, the left one first, and two dock. With
 * them, they are a case with buds that come out, see CaseMotion. A click sends the card back.
 */
function activePointerMonitor() {
    const [px, py] = global.get_pointer();
    const {monitors, currentMonitor, primaryMonitor} = Main.layoutManager;
    return monitors.find(m =>
        px >= m.x && px < m.x + m.width && py >= m.y && py < m.y + m.height) ??
        currentMonitor ??
        primaryMonitor;
}

function uiBarSibling(panelBox) {
    let actor = panelBox;
    while (actor && actor.get_parent() !== Main.uiGroup)
        actor = actor.get_parent();
    return actor ?? Main.layoutManager.panelBox;
}

export class DeviceGreeting {
    constructor(button, gap, {getTarget = null} = {}) {
        Object.assign(this, {
            _button: button,
            _gap: gap,
            _getTarget: getTarget,
            _target: null,
            _parts: new Map(),
            _pending: null,
            _recentGreet: null,
            _recentFarewell: null,
        });
        button.menu.connectObject('open-state-changed', (_menu, open) => this._onMenu(open), this);
    }

    _resolveTarget() {
        const monitor = activePointerMonitor();
        if (!monitor)
            return null;
        const primaryIndex = Main.layoutManager.primaryIndex;
        if (monitor.index !== primaryIndex) {
            const extra = this._getTarget?.(monitor.index);
            if (extra)
                return extra;
            return {monitor, button: null, gap: null, panelBox: null};
        }
        return {
            monitor,
            button: this._button,
            gap: this._gap,
            panelBox: Main.layoutManager.panelBox,
        };
    }

    /** Called when any notch menu (primary or extra display) opens or closes. */
    onMenuStateChanged(monitorIndex, open) {
        if (open && this._window && this._target?.monitor?.index === monitorIndex) {
            this._hide();
            return;
        }
        if (!open && this._pending) {
            const pending = this._pending;
            this._pending = null;
            if (GLib.get_monotonic_time() - pending.time < PENDING_MAX_US)
                this._present(pending.device, pending.kept, pending.leaving);
        }
    }

    /** Presents a device. When it is on the card already, its new parts join it. */
    greet(device) {
        this._present(device, [], false);
    }

    /** Animates a device disconnecting. `kept` names parts that stay connected on the card. */
    farewell(device, kept = []) {
        this._present(device, kept, true);
    }

    _pairRecent(device, leaving, now) {
        const key = leaving ? '_recentFarewell' : '_recentGreet';
        const recent = this[key];
        const canPair = recent && now - recent.time <= PAIR_WINDOW_US && canPairDevices(recent.device, device);
        if (canPair) {
            const combined = combineDevices(recent.device, device);
            this[key] = {device, time: now};
            return combined;
        }
        this[key] = !device.poses && device.layers.length === 1 && device.id !== 'joycon'
            ? {device, time: now}
            : null;
        return device;
    }

    _layerSizes(device) {
        return Object.fromEntries(device.layers.map(({name, width, height}) => [name, {width, height}]));
    }

    _present(device, kept, leaving) {
        const target = this._resolveTarget();
        if (!target?.monitor || target.monitor.inFullscreen)
            return;
        if (target.button && !target.button.mapped)
            return;
        const now = GLib.get_monotonic_time();
        // The panel is in the same place.
        if (target.button?.menu?.isOpen) {
            if (this._pending && this._pending.leaving === leaving &&
                now - this._pending.time <= PAIR_WINDOW_US &&
                canPairDevices(this._pending.device, device)) {
                this._pending = {
                    device: combineDevices(this._pending.device, device),
                    kept,
                    leaving,
                    time: now,
                };
            } else {
                this._pending = {device, kept, leaving, time: now};
            }
            return;
        }

        const effective = this._pairRecent(device, leaving, now);
        const names = effective.layers.map(({name}) => name);
        const sizes = this._layerSizes(effective);
        const upgradingSolo = effective.paired && this._parts.size === 1 &&
            this._parts.has('device') && names.includes(this._device?.id);
        const sameMonitor = this._target?.monitor?.index === target.monitor.index;
        const canReuse = this._window && sameMonitor && !this._device?.poses && !effective.poses && (
            (this._device?.id === effective.id && (leaving || [...this._parts.keys()].every(name => names.includes(name)))) ||
            upgradingSolo
        );
        // When a single device upgrades in-place to a paired card, rename its existing part key.
        if (canReuse && upgradingSolo) {
            const [existingPart] = this._parts.values();
            const oldKey = this._device.id;
            this._parts = new Map([[oldKey, existingPart]]);
            this._motion.renamePart?.('device', oldKey);
        }
        if (!canReuse)
            this._build(effective, sizes, target);
        this._device = effective;
        this._card.accessible_name = `${effective.name} ${leaving ? 'disconnected' : 'connected'}`;
        for (const layer of effective.layers) {
            if (this._parts.has(layer.name))
                continue;
            const part = new Part(layer, this._scale);
            this._parts.set(layer.name, part);
            this._group.add_child(part.actor);
            this._group.insert_child_at_index(part.shadow, 0);
        }
        if (leaving)
            this._motion.leave(names, kept, sizes);
        else
            this._motion.show(names, sizes);
        this._draw();
    }

    _onMenu(open) {
        this.onMenuStateChanged(Main.layoutManager.primaryIndex, open);
    }

    _build(device, sizes = null, target = null) {
        this._hide();
        this._target = target ?? this._resolveTarget();
        const scale = this._scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const {enable_animations: animations, reduced_motion: reduced} = St.Settings.get();
        const still = !animations || reduced;
        const {width, height} = device.layers[0];
        this._motion = device.poses
            ? new CaseMotion(device.poses, still)
            : new GreetingMotion(width, still, height, sizes);

        // Begins where the bar ends, so that the card comes out from behind it, whatever its colour.
        this._window = new Clutter.Actor({
            width: (CARD.width + 2 * MARGIN) * scale,
            height: (CARD.height + GAP + MARGIN) * scale,
            clip_to_allocation: true,
        });
        // The shell can destroy it as well, when it quits.
        this._window.connect('destroy', () => {
            this._timeline?.stop();
            this._timeline = null;
            this._parts.clear();
            this._window = this._card = this._group = this._device = this._motion = this._target = null;
        });
        this._card = new St.Widget({
            x: MARGIN * scale,
            y: GAP * scale,
            width: CARD.width * scale,
            height: CARD.height * scale,
            reactive: true,
        });
        clickable(this._card);
        this._card.connect('button-press-event', () => {
            this._motion.dismiss();
            return Clutter.EVENT_STOP;
        });
        this._group = new Clutter.Actor({width: this._card.width, height: this._card.height});
        this._group.set_pivot_point(0.5, 0.5);
        this._card.add_child(this._group);
        this._window.add_child(this._card);
        if (this._target?.panelBox)
            Main.uiGroup.insert_child_below(this._window, uiBarSibling(this._target.panelBox));
        else
            Main.uiGroup.add_child(this._window);
        this._place();

        // Runs until the motion has ended.
        this._timeline = new Clutter.Timeline({actor: this._window, duration: 1000, repeat_count: -1});
        this._timeline.connect('new-frame', timeline => {
            this._motion.advance(timeline.get_delta() / 1000);
            if (this._motion.finished)
                this._hide();
            else
                this._draw();
        });
        this._timeline.start();
    }

    _draw() {
        const {card, size, gleam} = this._motion;
        this._card.translation_y = card.y * this._scale;
        this._card.opacity = Math.round(255 * card.opacity);
        this._group.set_scale(size, size);
        const {poses} = this._device;
        for (const [name, part] of this._parts) {
            const boxed = !!poses && !(name === 'left' || name === 'right');
            part.place(this._motion.pose(name), gleam, boxed);
        }
    }

    _place() {
        const target = this._target;
        const monitor = target?.monitor ?? Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const inset = (GAP - MARGIN) * this._scale;
        if (!target?.button || !target?.panelBox) {
            this._window.set_position(
                Math.round(monitor.x + (monitor.width - this._window.width) / 2),
                monitor.y);
            return;
        }
        const {button, gap, panelBox} = target;
        const anchor = gap?.visible ? gap : button;
        const [x] = anchor.get_transformed_position();
        const [width] = anchor.get_transformed_size();
        const [, y] = button.get_transformed_position();
        const [, height] = button.get_transformed_size();
        const [, barY] = panelBox.get_transformed_position();
        const [, barHeight] = panelBox.get_transformed_size();
        const barBottom = Number.isFinite(barHeight) && barHeight > 0
            ? barY + barHeight
            : panelBox.y + panelBox.height;
        this._window.set_position(
            Math.clamp(Math.round(x + (width - this._window.width) / 2),
                monitor.x + inset, monitor.x + monitor.width - this._window.width - inset),
            Math.max(barBottom, Math.round(y + height)));
    }

    _hide() {
        this._window?.destroy();
    }

    destroy() {
        this._button.menu.disconnectObject(this);
        this._pending = null;
        this._hide();
    }
}
