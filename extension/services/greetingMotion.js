// Pure motion of the card that presents a device. Times are in seconds, lengths in pixels at scale 1
// from the middle of the card, y down, angles in degrees clockwise.
//
// Everything moves on springs, which go on from where they are and as fast as they are when their
// target changes. So a second part can arrive, or the card be sent away, at any moment. The only
// script is how two parts dock: they draw back a little, then glide together. Nothing starts, turns or
// stops at once: a spring eases towards a new target, and is damped enough to settle, not to wobble.

export const CARD = {width: 260, height: 212};

const STEP = 1 / 240;
// The room between two parts, before and after they dock.
const APART = 40;
const DOCKED = 1;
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

export class GreetingMotion {
    /** `width` is that of one part. When `still`, everything only fades. */
    constructor(width, still = false, height = width) {
        this._width = width;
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

    /** Shows these one or two parts, the left one first. Those that are new come out of the bar. */
    show(names) {
        const pair = names.length > 1;
        const early = this._parts.size === 0;
        const wasDeparting = this._departing.size > 0;
        let news = false;
        this._splitAt = undefined;
        this._fadeAt = undefined;
        this._departing.clear();
        this._kept.clear();
        names.forEach((name, i) => {
            const sign = pair ? i * 2 - 1 : 0;
            const place = sign * (this._width + (this._still || this._docked ? DOCKED : APART)) / 2;
            let part = this._parts.get(name);
            if (!part) {
                news = true;
                const side = sign || (name === 'right' ? 1 : -1);
                const lean = side * this._lean;
                // Pairs fan out. A wide keyboard travels sideways with very little roll.
                const offset = pair ? -sign * 15 : side * (this._wide ? 52 : 20);
                part = {
                    x: new Spring(place + (this._still || !early ? 0 : offset), place, 0.5, 0.95),
                    // Rides in with the card and lags behind it, or falls in alone when that is there.
                    y: new Spring(this._still ? 0 : early ? -46 : -CARD.height, 0, 0.52, 0.95),
                    angle: new Spring(this._still ? 0 : lean * (early ? 1.8 : 1), pair ? lean * 0.5 : 0, 0.56, 0.9),
                    scale: new Spring(1, 1, 0.44, 0.92),
                    opacity: new Spring(1, 1, 0.4, 1),
                    desaturate: new Spring(0, 0, 0.34, 1),
                    side: sign,
                };
                this._parts.set(name, part);
            } else {
                part.from = undefined;
                part.y.target = 0;
                part.scale.target = 1;
                part.opacity.target = 1;
                part.desaturate.target = 0;
                if (!pair)
                    part.angle.target = 0;
            }
            part.sign = sign;
            part.side = sign;
            part.x.target = place;
            if (pair && !this._docked)
                part.angle.target = sign * this._lean * 0.5;
        });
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
    leave(names, kept = []) {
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

        names.forEach((name, i) => {
            const sign = pair ? (name === 'left' ? -1 : name === 'right' ? 1 : i * 2 - 1) : 0;
            const docked = sign * (this._width + DOCKED) / 2;
            const keptList = [...this._kept];
            const keepIndex = keptList.indexOf(name);
            const keptX = keepIndex >= 0 && keptList.length > 1
                ? (keepIndex * 2 - 1) * (this._width + DOCKED) / 2
                : 0;
            let part = this._parts.get(name);
            if (!part) {
                const startX = this._still && this._kept.size ? keptX : docked;
                part = {
                    x: new Spring(startX, startX, 0.48, 0.94),
                    y: new Spring(this._still ? 0 : early ? -46 : -CARD.height, 0, 0.5, 0.95),
                    angle: new Spring(0, 0, 0.52, 0.92),
                    scale: new Spring(1, 1, 0.44, 0.92),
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
        const pair = this._parts.size > 1;
        const keptList = [...this._kept];
        for (const [name, part] of this._parts) {
            part.from = undefined;
            if (this._kept.has(name)) {
                const idx = keptList.indexOf(name);
                part.x.damping = 1;
                part.x.target = keptList.length > 1 ? (idx * 2 - 1) * (this._width + DOCKED) / 2 : 0;
                part.y.target = 0;
                part.angle.target = 0;
                part.scale.target = 1;
                part.opacity.target = 1;
                part.desaturate.target = 0;
                continue;
            }
            const side = pair ? (part.side || (name === 'right' ? 1 : -1)) : 0;
            const gap = keptList.length ? LEAVE_DETACH : LEAVE_PAIR_GAP;
            part.x.damping = 1;
            part.x.target = pair ? side * ((this._width + DOCKED) / 2 + gap) : 0;
            part.y.target = 0;
            part.angle.target = 0;
            part.scale.damping = 1;
            part.scale.target = LEAVE_SCALE;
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
        const parts = [...this._parts.values()];
        for (const part of parts) {
            part.from ??= {x: part.x.value, angle: part.angle.value};
            const {x, angle, sign, from} = part;
            const place = sign * (this._width + DOCKED) / 2;
            const force = easeInOut(Math.min(1, pull));
            const start = from.x + sign * back;
            x.place(start + (place - start) * force);
            angle.place(from.angle * (1 - force));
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
