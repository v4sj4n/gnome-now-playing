// Pure motion of the card that presents a device. Times are in seconds, lengths in pixels at scale 1
// from the middle of the card, y down, angles in degrees clockwise.
//
// Everything moves on springs, which go on from where they are and as fast as they are when their
// target changes. So a second part can arrive, or the card be sent away, at any moment. The only
// script is how two parts dock: they draw back a little, then glide together. Nothing starts, turns or
// stops at once: a spring eases towards a new target, and is damped enough to settle, not to wobble.

export const CARD = {width: 260, height: 212};
// Two standalone Bluetooth devices connecting or disconnecting within this window animate together.
export const PAIR_WINDOW_US = 3_000_000;

const STEP = 1 / 240;
// The room between two parts, before and after they dock.
const APART = 40;
const DOCKED = 1;
const MIXED_DOCKED = 10;
const MIXED_APART = 22;
const PAIR_MAX_WIDTH = CARD.width - 24;
// How much a part leans before it is in place, and up to which width: wider ones sweep too far.
const LEAN = 11;
const LEAN_WIDTH = 90;

const DRAW_BACK = 0.16;
const PULL = 0.32;
// From when a part is on its way until it is calm enough to dock, or to be lit.
export const APPROACH = 0.5;
const GLEAM = 0.64;
export const HOLD = 1.35;
// How long a device is shown together before it uncouples and fades out.
const SPLIT_AT = 0.44;
// When departing parts start draining colour and fading, after they begin uncoupling.
const FADE_AFTER = 0.08;
// How long after departure starts before the card itself retracts (when nothing is kept).
const LEAVE_RETRACT = 0.62;
// When a kept part is lit, after the other leaves.
const KEEP_GLEAM = 0.48;
const KEEP_HOLD = 1.05;
const LEAVE_PAIR_GAP = 14;
const LEAVE_DETACH = 36;
const LEAVE_SCALE = 0.94;
const STILL_FADE = 0.2;
const STILL_HOLD = 2.5;

// Begins and ends without speed or acceleration.
const easeInOut = t => t ** 3 * (t * (6 * t - 15) + 10);
// How long a spring takes to turn to a new target, in parts of its response.
const TURN = 0.12;

/** A spring in Apple's terms: `response` is how fast it is, and `damping` 1 does not overshoot. */
export class Spring {
    constructor(value, target, response, damping = 1) {
        Object.assign(this, {value, target, response, damping, velocity: 0, _goal: value});
    }

    step(dt) {
        const omega = 2 * Math.PI / this.response;
        // It pulls towards a goal that glides to the target, so that its force never jumps.
        this._goal += (this.target - this._goal) * Math.min(1, dt / (TURN * this.response));
        this.velocity += (omega ** 2 * (this._goal - this.value) - 2 * this.damping * omega * this.velocity) * dt;
        this.value += this.velocity * dt;
    }

    /** Is here now, and still. */
    place(value) {
        Object.assign(this, {value, target: value, _goal: value, velocity: 0});
    }

    get atRest() {
        return Math.abs(this.value - this.target) < 0.5 && Math.abs(this.velocity) < 5;
    }
}

export function canPairDevices(first, second) {
    if (!first || !second || first.id === second.id)
        return false;
    if (first.id === 'joycon' || second.id === 'joycon')
        return false;
    return !first.poses && !second.poses &&
        first.layers?.length === 1 && second.layers?.length === 1;
}

/**
 * Combines two standalone single-layer devices into one paired card descriptor.
 * Places the wider device on the left (e.g., keyboard left, mouse right).
 */
export function combineDevices(first, second) {
    const firstLayer = first.layers[0];
    const secondLayer = second.layers[0];
    const ordered = firstLayer.width >= secondLayer.width
        ? [[first, firstLayer], [second, secondLayer]]
        : [[second, secondLayer], [first, firstLayer]];
    return {
        id: [first.id, second.id].sort().join('+'),
        name: `${ordered[0][0].name} and ${ordered[1][0].name}`,
        paired: true,
        layers: ordered.map(([device, layer]) => ({...layer, name: device.id})),
    };
}

/**
 * Computes centered horizontal positions and scales for a row of parts.
 * Identical-size parts keep scale 1 (matching Joy-Cons exactly). Mixed-size
 * parts match visual heights and fit comfortably within `maxWidth`.
 */
export function pairLayout(sizes, gap, maxWidth = PAIR_MAX_WIDTH) {
    if (sizes.length === 1)
        return [{x: 0, scale: 1, width: sizes[0].width, height: sizes[0].height}];
    const sameSize = sizes.every(s => s.width === sizes[0].width && s.height === sizes[0].height);
    if (sameSize) {
        const w = sizes[0].width;
        const h = sizes[0].height;
        return sizes.map((_, i) => ({
            x: (i * 2 - 1) * (w + gap) / 2,
            scale: 1,
            width: w,
            height: h,
        }));
    }
    // Match visual height to the shorter device, then fit total width inside maxWidth.
    const refHeight = Math.min(...sizes.map(s => s.height));
    const matched = sizes.map(s => {
        const scale = s.height > 0 ? Math.min(1, refHeight / s.height) : 1;
        return {scale, width: s.width * scale, height: s.height * scale};
    });
    const totalGap = gap * (sizes.length - 1);
    const totalWidth = matched.reduce((sum, m) => sum + m.width, 0) + totalGap;
    const fit = totalWidth > maxWidth && totalWidth > totalGap
        ? (maxWidth - totalGap) / (totalWidth - totalGap)
        : 1;
    const finalItems = matched.map(m => ({
        scale: m.scale * fit,
        width: m.width * fit,
        height: m.height * fit,
    }));
    const finalTotal = finalItems.reduce((sum, m) => sum + m.width, 0) + totalGap;
    let cursor = -finalTotal / 2;
    return finalItems.map(item => {
        const x = cursor + item.width / 2;
        cursor += item.width + gap;
        return {x, scale: item.scale, width: item.width, height: item.height};
    });
}

export class GreetingMotion {
    /** `width` is that of one part. When `still`, everything only fades. */
    constructor(width, still = false, height = width, partSizes = null) {
        this._width = width;
        this._height = height;
        this._partSizes = new Map(partSizes ? Object.entries(partSizes) : []);
        this._wide = width > 1.5 * height;
        this._lean = LEAN * Math.min(1, LEAN_WIDTH / width);
        this._still = still;
        this._time = this._rest = 0;
        this._springs = {
            // How far the card is out of its place; all of it is behind the bar at first.
            card: new Spring(-CARD.height - 20, 0, 0.44, 0.95),
            // Let the object unfold as it clears the bar, then settle just after landing.
            reveal: new Spring(still ? 1 : 0.62, 1, 0.5, 0.92),
            exit: new Spring(0, 0, 0.34),
        };
        this._parts = new Map();
        this._leaveAt = Infinity;
        this._leaving = false;
        this._opacity = still ? 0 : 1;
        this._splitAt = undefined;
        this._fadeAt = undefined;
        this._kept = new Set();
        this._departing = new Set();
    }

    _sizeOf(name) {
        return this._partSizes.get(name) ?? {width: this._width, height: this._height};
    }

    _isMixed(names) {
        if (names.length < 2)
            return false;
        const first = this._sizeOf(names[0]);
        return names.some(name => {
            const s = this._sizeOf(name);
            return s.width !== first.width || s.height !== first.height;
        });
    }

    _layoutFor(names, docked = true) {
        const mixed = this._isMixed(names);
        const gap = mixed ? (docked ? MIXED_DOCKED : MIXED_APART) : (docked ? DOCKED : APART);
        const maxWidth = mixed ? (docked ? PAIR_MAX_WIDTH : CARD.width - 12) : PAIR_MAX_WIDTH;
        const placed = pairLayout(names.map(name => this._sizeOf(name)), gap, maxWidth);
        return new Map(names.map((name, i) => [name, placed[i]]));
    }

    _leanFor(name) {
        const {width} = this._sizeOf(name);
        return LEAN * Math.min(1, LEAN_WIDTH / Math.max(1, width));
    }

    /** Renames an existing part in place (used when a solo device card upgrades to a paired card). */
    renamePart(from, to) {
        if (from === to || !this._parts.has(from) || this._parts.has(to))
            return;
        this._parts.set(to, this._parts.get(from));
        this._parts.delete(from);
        if (this._partSizes.has(from)) {
            this._partSizes.set(to, this._partSizes.get(from));
            this._partSizes.delete(from);
        }
    }

    /** Shows these one or two parts, the left one first. Those that are new come out of the bar. */
    show(names, partSizes = null) {
        if (partSizes) {
            for (const [name, size] of Object.entries(partSizes))
                this._partSizes.set(name, size);
        }
        const pair = names.length > 1;
        const mixed = this._isMixed(names);
        const early = this._parts.size === 0;
        const wasDeparting = this._departing.size > 0;
        const layout = this._layoutFor(names, Boolean(this._still || this._docked));
        let news = false;
        this._splitAt = undefined;
        this._fadeAt = undefined;
        this._departing.clear();
        this._kept.clear();
        names.forEach((name, i) => {
            const sign = pair ? i * 2 - 1 : 0;
            const slot = layout.get(name) ?? {x: 0, scale: 1};
            const place = slot.x;
            const targetScale = slot.scale;
            const partSize = this._sizeOf(name);
            const isWide = partSize.width > 1.5 * partSize.height;
            const partLean = this._leanFor(name);
            let part = this._parts.get(name);
            if (!part) {
                news = true;
                const side = sign || (name === 'right' ? 1 : -1);
                const lean = side * partLean;
                // Pairs fan out. A wide keyboard travels sideways with very little roll.
                const offset = pair ? -sign * (mixed ? 10 : 15) : side * (isWide ? 52 : 20);
                part = {
                    x: new Spring(place + (this._still || !early ? 0 : offset), place, 0.5, 0.95),
                    // Rides in with the card and lags behind it, or falls in alone when that is there.
                    y: new Spring(this._still ? 0 : early ? -46 : -CARD.height, 0, 0.52, 0.95),
                    angle: new Spring(this._still ? 0 : lean * (early ? 1.8 : 1), pair ? lean * 0.5 : 0, 0.56, 0.9),
                    scale: new Spring(this._still ? targetScale : 1, targetScale, 0.44, 0.92),
                    opacity: new Spring(1, 1, 0.4, 1),
                    desaturate: new Spring(0, 0, 0.34, 1),
                    side: sign,
                };
                if (mixed && !this._still)
                    part.scale.place(targetScale);
                this._parts.set(name, part);
            } else {
                part.from = undefined;
                part.y.target = 0;
                part.scale.target = targetScale;
                part.opacity.target = 1;
                part.desaturate.target = 0;
                if (!pair)
                    part.angle.target = 0;
            }
            part.sign = sign;
            part.side = sign;
            part.x.target = place;
            if (pair && !this._docked)
                part.angle.target = sign * partLean * 0.5;
        });
        this._pairOrder = pair ? [...names] : null;
        this._return();
        if ((!news && !wasDeparting) || this._still)
            return;
        if (pair) {
            this._gleamAt = undefined;
            this._dockAt = this._time + APPROACH;
            this._leaveAt = this._dockAt + DRAW_BACK + PULL + HOLD;
        } else {
            this._gleamAt = this._time + APPROACH;
            this._leaveAt = this._gleamAt + HOLD;
        }
    }

    /**
     * Plays a disconnect animation. `names` are all parts to show (e.g. both Joy-Cons when they were
     * paired), and `kept` are those that stay connected. Kept parts glide to the center and gleam;
     * removed parts separate, tilt, dim and fade out.
     */
    leave(names, kept = [], partSizes = null) {
        if (partSizes) {
            for (const [name, size] of Object.entries(partSizes))
                this._partSizes.set(name, size);
        }
        const early = this._parts.size === 0;
        const pair = names.length > 1 || this._parts.size > 1;
        this._dockAt = undefined;
        this._gleamAt = undefined;
        this._kept = new Set(kept);
        this._departing = new Set(names.filter(name => !this._kept.has(name)));
        for (const name of this._parts.keys()) {
            if (!this._kept.has(name))
                this._departing.add(name);
        }
        const dockedLayout = this._layoutFor(names, true);
        const keptList = [...this._kept];
        const keptLayout = keptList.length ? this._layoutFor(keptList, true) : new Map();

        names.forEach((name, i) => {
            const sign = pair ? (name === 'left' ? -1 : name === 'right' ? 1 : i * 2 - 1) : 0;
            const slot = dockedLayout.get(name) ?? {x: 0, scale: 1};
            const keepSlot = keptLayout.get(name) ?? {x: 0, scale: 1};
            const targetX = this._still && this._kept.size ? keepSlot.x : slot.x;
            const targetScale = this._still && this._kept.size ? keepSlot.scale : slot.scale;
            let part = this._parts.get(name);
            if (!part) {
                part = {
                    x: new Spring(targetX, targetX, 0.48, 0.94),
                    y: new Spring(this._still ? 0 : early ? -46 : -CARD.height, 0, 0.5, 0.95),
                    angle: new Spring(0, 0, 0.52, 0.92),
                    scale: new Spring(targetScale, targetScale, 0.44, 0.92),
                    opacity: new Spring(this._still && this._departing.has(name) && this._kept.size ? 0 : 1,
                        this._still && this._departing.has(name) && this._kept.size ? 0 : 1, 0.4, 1),
                    desaturate: new Spring(this._still && this._departing.has(name) ? 1 : 0,
                        this._still && this._departing.has(name) ? 1 : 0, 0.34, 1),
                    sign,
                    side: sign,
                };
                this._parts.set(name, part);
            } else {
                part.from = undefined;
                if (!part.side)
                    part.side = sign;
                part.sign = sign;
            }
        });
        this._pairOrder = pair ? [...names] : null;
        this._docked = false;
        this._return();
        if (this._still) {
            this._splitAt = undefined;
            this._fadeAt = undefined;
            return;
        }
        if (early) {
            // Let the card bring the connected state into view before breaking it apart.
            this._splitAt = this._time + SPLIT_AT;
            this._leaveAt = this._splitAt + (this._kept.size ? KEEP_GLEAM + KEEP_HOLD : LEAVE_RETRACT);
        } else {
            this._beginSplit();
        }
    }

    _beginSplit() {
        this._splitAt = undefined;
        const allNames = this._pairOrder ?? [...this._parts.keys()];
        const pair = allNames.length > 1;
        const keptList = [...this._kept];
        const dockedLayout = this._layoutFor(allNames, true);
        const keptLayout = keptList.length ? this._layoutFor(keptList, true) : new Map();
        for (const [name, part] of this._parts) {
            part.from = undefined;
            if (this._kept.has(name)) {
                const slot = keptLayout.get(name) ?? {x: 0, scale: 1};
                part.x.damping = 1;
                part.x.target = slot.x;
                part.y.target = 0;
                part.angle.target = 0;
                part.scale.target = slot.scale;
                part.opacity.target = 1;
                part.desaturate.target = 0;
                continue;
            }
            const side = pair ? (part.side || (name === 'right' ? 1 : -1)) : 0;
            const slot = dockedLayout.get(name) ?? {x: 0, scale: 1};
            const gap = keptList.length ? LEAVE_DETACH : (this._isMixed(allNames) ? 10 : LEAVE_PAIR_GAP);
            part.x.damping = 1;
            part.x.target = pair ? slot.x + side * gap : 0;
            part.y.target = 0;
            part.angle.target = 0;
            part.scale.damping = 1;
            part.scale.target = slot.scale * LEAVE_SCALE;
        }
        this._fadeAt = this._time + FADE_AFTER;
        if (this._kept.size) {
            this._gleamAt = this._time + KEEP_GLEAM;
            this._leaveAt = this._gleamAt + KEEP_HOLD;
        } else {
            this._gleamAt = undefined;
            this._leaveAt = this._time + LEAVE_RETRACT;
        }
    }

    // The card comes, or comes back, and stays a while.
    _return() {
        this._leaving = false;
        this._springs.exit.target = 0;
        this._leaveAt = this._time + (this._still ? STILL_HOLD : HOLD);
    }

    /** Sends the card back to where it came from. */
    dismiss() {
        this._leaving = true;
        this._springs.exit.target = 1;
    }

    advance(seconds) {
        // As many whole steps as fit; the rest is for the next frame. After a long pause, it goes on.
        this._rest += Math.min(seconds, 0.1);
        for (; this._rest >= STEP; this._rest -= STEP)
            this._step(STEP);
    }

    _step(dt) {
        this._time += dt;
        if (!this._leaving && this._time >= this._leaveAt)
            this.dismiss();
        if (this._still) {
            this._opacity = Math.min(1, Math.max(0, this._opacity + (this._leaving ? -dt : dt) / STILL_FADE));
            return;
        }
        for (const spring of Object.values(this._springs))
            spring.step(dt);
        this._move(dt);
    }

    // Moves what is on the card.
    _move(dt) {
        if (this._time >= this._splitAt)
            this._beginSplit();
        if (this._time >= this._fadeAt) {
            this._fadeAt = undefined;
            for (const name of this._departing) {
                const part = this._parts.get(name);
                if (part) {
                    part.opacity.target = 0;
                    part.desaturate.target = 1;
                }
            }
        }
        for (const {x, y, angle, scale, opacity, desaturate} of this._parts.values()) {
            x.step(dt);
            y.step(dt);
            angle.step(dt);
            scale.step(dt);
            opacity.step(dt);
            desaturate.step(dt);
        }
        if (this._time >= this._dockAt)
            this._dock();
    }

    _dock() {
        const since = this._time - this._dockAt;
        const back = 4 * easeInOut(Math.min(1, since / DRAW_BACK));
        const pull = Math.max(0, since - DRAW_BACK) / PULL;
        const names = this._pairOrder ?? [...this._parts.keys()];
        const layout = this._layoutFor(names, true);
        for (const name of names) {
            const part = this._parts.get(name);
            if (!part)
                continue;
            part.from ??= {x: part.x.value, angle: part.angle.value, scale: part.scale.value};
            const {x, angle, scale, sign, from} = part;
            const slot = layout.get(name) ?? {x: 0, scale: 1};
            const force = easeInOut(Math.min(1, pull));
            const start = from.x + sign * back;
            x.place(start + (slot.x - start) * force);
            angle.place(from.angle * (1 - force));
            scale.place(from.scale + (slot.scale - from.scale) * force);
        }
        if (pull >= 1) {
            this._docked = true;
            this._gleamAt = this._time;
            this._dockAt = undefined;
        }
    }

    /** Whether the card is gone. */
    get finished() {
        return this._leaving && (this._still ? this._opacity === 0 : this._springs.exit.value > 0.97);
    }

    get card() {
        const {card, exit} = this._springs;
        // Lead with scale on the way back, then accelerate up into the bar.
        const y = card.value - (CARD.height + 20 + card.value) * exit.value ** 2;
        return {y: this._still ? 0 : y, opacity: this._opacity};
    }

    /** How large both parts together are. */
    get size() {
        const {reveal, exit} = this._springs;
        return reveal.value * (1 - 0.36 * exit.value);
    }

    /** Where the light that sweeps over the parts is, or null. */
    get gleam() {
        const progress = (this._time - this._gleamAt) / GLEAM;
        // Keep the highlight readable across the centre, even on narrow devices.
        return progress > 0 && progress < 1 ? CARD.width * (progress ** 2 * (3 - 2 * progress) - 0.5) * 1.2 : null;
    }

    /** Where a part is, how it leans, how large it is, how opaque, and how drained of colour. */
    pose(name) {
        const {x, y, angle, scale, opacity, desaturate} = this._parts.get(name);
        return {
            x: x.value,
            y: y.value,
            angle: angle.value,
            scale: scale.value,
            opacity: Math.max(0, Math.min(1, opacity.value)),
            desaturate: Math.max(0, Math.min(1, desaturate.value)),
        };
    }
}
