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
    }

    /** Shows these one or two parts, the left one first. Those that are new come out of the bar. */
    show(names) {
        const pair = names.length > 1;
        const early = this._parts.size === 0;
        let news = false;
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
                };
                this._parts.set(name, part);
            }
            part.sign = sign;
            part.x.target = place;
            if (pair && !this._docked)
                part.angle.target = sign * this._lean * 0.5;
        });
        this._return();
        if (!news || this._still)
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
        for (const {x, y, angle} of this._parts.values()) {
            x.step(dt);
            y.step(dt);
            angle.step(dt);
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

    /** Where a part is, how it leans, and how large it is. */
    pose(name) {
        const {x, y, angle} = this._parts.get(name);
        return {x: x.value, y: y.value, angle: angle.value, scale: 1};
    }
}
