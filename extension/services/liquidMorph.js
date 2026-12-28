// Spring physics and geometry of the liquid that pours out of the notch and fills up
// into the dropdown. No GI imports, so this stays unit-testable outside GNOME Shell.
//
// The liquid is two shapes, the root (the notch and its wings) and the body (a drop that
// becomes the dropdown), which the shader in liquidDrop.js melts together. How far apart
// they still hold on to each other is `tension`; the neck between them comes out of that.
//
// A button in the bar stays, and only a drop leaves it. But all of a notch falls (`whole`): the
// body is then the notch itself, and the root is only what it still clings to. That is the lower
// edge of the camera, or the edge of the screen on a display without one.

// The longest step that the springs are stable and exact enough with.
export const STEP = 1 / 240;
// After a hitch it goes on from where it was, rather than jumping to where it should be.
const LONGEST_FRAME = 1 / 30;

/** Diameter of the drop, before it fills up. */
export const DOT_SIZE = 44;
// From the bar to the top of the drop where it hangs, which is not far from where the top of
// the dropdown will be: it only fills up downward from there.
const HANG = 21;
const TENSION = 74;
// How much of the root is left when open. It then hides behind the real notch.
const ROOT_LIFT = 14;

// When all of the notch falls. The corners of the notch, as in stylesheet.css.
const PILL_RADIUS = 15;
// How far it reaches beyond the edge of the screen at rest, so that only its lower corners show.
const PILL_OVERHANG = 20;
const PILL_HANG = 12;
const PILL_TENSION = 96;
// To a camera it is not as far.
const CAMERA_TENSION = 48;
// How far what clings to the edge of the screen hangs down.
const PILL_CLING = 9;
// Half of the width of the neck, and of what it hangs on, before it breaks.
const PILL_NECK = 26;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const mix = (from, to, t) => from + (to - from) * t;
const smoothstep = (edge0, edge1, x) => {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
};

// How much of its period a spring takes to follow its target, so that it sets off gently.
const EASE = 0.17;

/** Damped spring; `response` is its period in seconds. */
export class Spring {
    constructor(value, response, damping = 1) {
        Object.assign(this, {value, target: value, aim: value, response, damping, velocity: 0});
    }

    configure(response, damping) {
        Object.assign(this, {response, damping});
    }

    step(dt) {
        const omega = 2 * Math.PI / this.response;
        this.aim += (this.target - this.aim) * Math.min(1, dt / (EASE * this.response));
        const force = omega * omega * (this.aim - this.value) - 2 * this.damping * omega * this.velocity;
        this.velocity += force * dt;
        this.value += this.velocity * dt;
    }

    place(value) {
        Object.assign(this, {value, target: value, aim: value, velocity: 0});
    }

    atRest(position, velocity) {
        return Math.abs(this.value - this.target) <= position && Math.abs(this.velocity) <= velocity;
    }
}

/**
 * Evens out the times between frames. Timelines count whole milliseconds, so at 120 Hz they tell
 * 8, 8 and 9, which shows when something moves fast. What is held back is handed out later.
 */
export class FrameTime {
    constructor() {
        this.reset();
    }

    reset() {
        this._usual = 0;
        this._owed = 0;
    }

    /** Takes and returns seconds. */
    next(seconds) {
        const time = clamp(seconds, 0, LONGEST_FRAME);
        this._usual = this._usual ? mix(this._usual, time, 0.12) : time;
        this._owed += time;
        const even = clamp(mix(this._usual, this._owed, 0.12), 0, this._owed);
        this._owed -= even;
        return even;
    }
}

/**
 * Opening: the wings drain into the notch, a drop swells out below it, falls on a neck that
 * thins and lets go, and fills up into the dropdown. Closing is the same, backwards.
 *
 * Each part waits for the one before it by the state of that one, not by a clock, and all that
 * is drawn follows from the springs alone. So it can turn around at any time without a jump.
 */
export class LiquidMorph {
    constructor() {
        this._goal = 0;
        /** Whether all of the notch falls, rather than a drop out of it. */
        this.whole = false;
        this._springs = {
            // The wings: 0 is spread out, 1 is drained into the notch.
            drain: new Spring(0, 0.34, 1),
            // The drop: 0 is inside the notch, 1 is hanging below it.
            drop: new Spring(0, 0.36, 0.8),
            // The body: 0 is a drop, 1 is the dropdown.
            width: new Spring(0, 0.4, 0.76),
            height: new Spring(0, 0.42, 0.72),
            // Follows how fast the liquid moves, and wobbles on after it has stopped.
            jelly: new Spring(0, 0.26, 0.38),
        };
    }

    get isOpening() {
        return this._goal === 1;
    }

    get isClosing() {
        return this._goal === 0;
    }

    /** Whether nothing visible moves any more. */
    get finished() {
        const {jelly, ...others} = this._springs;
        return jelly.atRest(0.02, 0.3) && Math.abs(jelly.value) < 0.02 &&
            Object.values(others).every(s => s.target === this._goal && s.atRest(0.003, 0.05));
    }

    /** Jumps to open or closed. */
    reset(open = false) {
        this._goal = open ? 1 : 0;
        for (const [name, spring] of Object.entries(this._springs))
            spring.place(name === 'jelly' ? 0 : this._goal);
    }

    /** Turns toward open or closed, from wherever it is. */
    setGoal(open) {
        this._goal = open ? 1 : 0;
        const {drain, drop, width, height} = this._springs;
        if (open) {
            drain.configure(0.26, 1);
            drop.configure(0.36, 0.88);
            width.configure(0.38, 0.84);
            height.configure(0.41, 0.8);
        } else {
            // Without a bounce, until the wings spread.
            width.configure(0.29, 1);
            height.configure(0.31, 1);
            drop.configure(0.28, 1);
            drain.configure(0.27, 0.82);
        }
    }

    /**
     * By exactly the time of a frame, in as many steps as that takes. With steps of a fixed length
     * and a rest that is kept, some frames would have more of them than others, and it would stagger.
     */
    advance(seconds) {
        const time = clamp(seconds, 0, LONGEST_FRAME);
        const steps = Math.ceil(time / STEP);
        for (let i = 0; i < steps; i++)
            this._step(time / steps);
    }

    _step(dt) {
        const {drain, drop, width, height, jelly} = this._springs;
        if (this._goal) {
            drain.target = 1;
            drop.target = 1;
            // All of the notch first has to come loose, which takes longer than a drop.
            width.target = height.target = this.whole
                ? smoothstep(0.5, 0.98, drop.value) : smoothstep(0.25, 0.9, drop.value);
        } else {
            width.target = height.target = 0;
            drop.target = smoothstep(0.02, 0.62, Math.max(width.value, height.value));
            drain.target = smoothstep(0.02, 0.85, drop.value);
        }
        jelly.target = clamp(drop.velocity * 0.05 * (1 - clamp(height.value, 0, 1)) +
            height.velocity * 0.07, -0.5, 0.5);
        for (const spring of Object.values(this._springs))
            spring.step(dt);
    }

    /**
     * What to draw now, in logical pixels.
     *
     * @param {{x, y, width, height, radius}} target the dropdown
     * @param {{x, y, top, pill, gap, camera}} anchor the middle and the bottom of the bar at the notch, with
     *   half of the widths of the notch with its wings and without them. The top of the bar,
     *   and whether there is a camera, only matter if all of the notch falls.
     */
    sample(target, anchor) {
        return this.whole ? this._samplePill(target, anchor) : this._sampleDrop(target, anchor);
    }

    _samplePill(target, anchor) {
        const {drain, drop, width: w, height: h, jelly} = this._springs;
        const fill = clamp(Math.min(w.value, h.value), 0, 1);
        const most = clamp(Math.max(w.value, h.value), 0, 1);
        const filled = smoothstep(0, 1, most);
        const bar = anchor.y - anchor.top;
        const hang = anchor.y + PILL_HANG;

        // The lower edge goes first, and the upper one clings to the screen: that stretches it.
        const upper = mix(anchor.top - PILL_OVERHANG, hang, drop.value);
        const lower = mix(anchor.y, hang + Math.max(bar, DOT_SIZE), drain.value);
        const stretch = 1 + clamp(jelly.value, -0.25, 0.5) * 0.2;
        const width = mix(2 * anchor.pill / stretch, target.width, w.value);
        const height = mix(Math.max(bar * 0.8, lower - upper), target.height, h.value);
        const top = mix(upper, target.y, filled);
        const cx = mix(anchor.x, target.x + target.width / 2, filled);
        const cy = top + height / 2;

        const round = Math.min(width, height) / 2;
        const loose = mix(Math.min(round, PILL_RADIUS), round, smoothstep(0.25, 0.85, drop.value));
        const radius = mix(loose, Math.min(round, target.radius), smoothstep(0.1, 0.8, fill));

        const hold = 1 - smoothstep(0.1, 0.6, most);
        const thin = smoothstep(0.1, 0.95, drop.value);
        const cling = smoothstep(0.05, 0.45, drop.value) * hold;
        const contentOpacity = smoothstep(0.55, 0.95, fill);
        return {
            whole: true,
            cx, cy, width, height, radius,
            left: cx - width / 2,
            right: cx + width / 2,
            top,
            bottom: cy + height / 2,
            root: anchor.camera ? {
                // Always behind the camera.
                x: anchor.x,
                halfWidth: Math.max(0, anchor.gap - ROOT_LIFT),
                bottom: anchor.y - mix(ROOT_LIFT, 1, cling),
            } : {
                x: anchor.x,
                halfWidth: mix(anchor.pill, PILL_NECK, thin),
                bottom: anchor.top + mix(-ROOT_LIFT, PILL_CLING, cling),
            },
            tension: (anchor.camera ? CAMERA_TENSION : PILL_TENSION) *
                smoothstep(0.05, 0.55, drop.value) * hold,
            neck: mix((anchor.camera ? anchor.gap : anchor.pill) * 0.7, PILL_NECK, thin),
            sag: clamp(jelly.value, -0.12, 0.5) * mix(20, 30, most),
            tint: smoothstep(0.05, 0.8, fill),
            shadow: smoothstep(0.3, 1, drop.value),
            pourT: clamp(drain.value, 0, 1),
            settleT: smoothstep(0.2, 0.95, fill),
            contentOpacity,
            contentScale: Math.min(1, width / target.width, height / target.height) *
                mix(0.9, 1, contentOpacity),
            // Where things in the notch are measured from.
            rest: {x: anchor.x, bottom: anchor.y, width: 2 * anchor.pill},
        };
    }

    _sampleDrop(target, anchor) {
        const {drain, drop, width: w, height: h, jelly} = this._springs;
        const fill = clamp(Math.min(w.value, h.value), 0, 1);
        const most = clamp(Math.max(w.value, h.value), 0, 1);

        // Longer is thinner: the drop keeps its volume.
        const stretch = 1 + clamp(jelly.value, -0.25, 0.5) * (1 - most);
        const width = Math.max(8, mix(DOT_SIZE / stretch, target.width, w.value));
        const height = Math.max(8, mix(DOT_SIZE * stretch, target.height, h.value));

        const filled = smoothstep(0, 1, most);
        const hidden = anchor.y - DOT_SIZE - 4;
        const top = mix(mix(hidden, anchor.y + HANG, drop.value), target.y, filled);
        const cy = top + height / 2;
        const cx = mix(anchor.x, target.x + target.width / 2, filled);

        const round = Math.min(width, height) / 2;
        const radius = mix(round, Math.min(round, target.radius), smoothstep(0.3, 0.95, fill));

        const lift = smoothstep(0.35, 0.95, fill);
        const hold = 1 - smoothstep(0.3, 0.85, most);
        const pour = drain.value;
        const contentOpacity = smoothstep(0.55, 0.95, fill);
        return {
            cx, cy, width, height, radius,
            left: cx - width / 2,
            right: cx + width / 2,
            top,
            bottom: cy + height / 2,
            root: {
                x: anchor.x,
                halfWidth: Math.max(0, mix(anchor.pill, anchor.gap, pour) - ROOT_LIFT * lift),
                bottom: anchor.y - ROOT_LIFT * lift,
            },
            tension: TENSION * smoothstep(0.02, 0.4, drop.value) * hold,
            // Around the middle of the neck, so that it gets thin before it breaks.
            neck: mix(12, 52, hold),
            // How far the lower edge hangs through.
            sag: clamp(jelly.value, -0.12, 0.5) * 30 * smoothstep(0.15, 0.6, most),
            // From the black of the notch to the colour of the dropdown.
            tint: smoothstep(0.05, 0.8, fill),
            shadow: smoothstep(0.3, 1, drop.value),
            pourT: clamp(pour, 0, 1),
            settleT: smoothstep(0.2, 0.95, fill),
            contentOpacity,
            // The content grows with the liquid that it is in, off its corners while they are round.
            contentScale: Math.min(1, width / target.width, height / target.height) *
                mix(0.9, 1, contentOpacity),
        };
    }
}

/**
 * Where something from a wing of the notch is while the liquid carries it: from `start` into the
 * drop, and on to `end`. There it becomes what it already is if `same`, or dissolves.
 */
export function placePassenger(shape, start, end, {same = false, side = 0} = {}) {
    const goal = end ?? start;
    const middle = ({x, y, width, height}) => [x + width / 2, y + height / 2];
    const [startX, startY] = middle(start);
    const [endX, endY] = middle(goal);
    const {pourT, settleT, rest} = shape;

    // Side by side in the drop once it has room for both.
    const spread = side * Math.min(shape.width * 0.2, 24) * smoothstep(40, 90, shape.width);
    const scale = rest ? 1 : mix(1, 0.8, pourT * (1 - settleT));
    let [width, height] = [start.width, start.height];
    if (end && start.width > 0 && start.height > 0) {
        const fit = Math.min(end.width / start.width, end.height / start.height);
        width = mix(width, same ? end.width : start.width * fit, settleT);
        height = mix(height, same ? end.height : start.height * fit, settleT);
    }
    width *= scale;
    height *= scale;

    // First sideways into the notch, then down with the drop.
    let x = mix(mix(startX, shape.cx + spread, pourT), endX, settleT);
    let y = mix(mix(startY, shape.cy, smoothstep(0.5, 1, pourT)), endY, settleT);
    if (rest) {
        // All of the notch falls, and it stays where it is in there.
        const across = (startX - rest.x) * Math.min(1, shape.width / rest.width);
        const above = mix(rest.bottom - startY, shape.height / 2, smoothstep(0.2, 1, pourT));
        x = mix(shape.cx + across, endX, settleT);
        y = mix(shape.bottom - above, endY, settleT);
    }
    if (pourT > 0.98) {
        const inside = (value, middleOf, low, high, half) =>
            clamp(value, Math.min(middleOf, low + half), Math.max(middleOf, high - half));
        x = inside(x, shape.cx, shape.left, shape.right, width / 2);
        y = inside(y, shape.cy, shape.top, shape.bottom, height / 2);
    }

    // The drop has room for one of them only.
    const crowded = mix(1, smoothstep(68, 112, shape.width), smoothstep(0.2, 0.68, pourT));
    const opacity = same ? 1 : crowded * (1 - smoothstep(0.05, 0.7, shape.contentOpacity));
    return {x: x - width / 2, y: y - height / 2, width, height, opacity: clamp(opacity, 0, 1)};
}
