import {APPROACH, GreetingMotion, HOLD, Spring} from './greetingMotion.js';

// Earbuds that come out of their case. The card and its springs are those of every greeting. When it
// has arrived, the buds sink a little, then spring up one after the other, and the case makes room.
// When they disconnect, they start out, tuck back into the case, and the whole card fades away.

const STAGGER = 0.085;
const RESEAT = 0.46;
// From when the first bud goes until both are lit.
const RISE = 0.6;
// How far the buds go down first, in ways up, and for how long.
const DIP = -0.13;
const DIP_TIME = 0.16;
// Disconnect timing: calm pause with buds out, then seat them smoothly as colour drains and card fades.
const TUCK_STAGGER = 0.06;
const TUCK_WAIT = 0.38;
const TUCK_HOLD = 0.78;
const FADE_WAIT = 0.38;

const mix = (from, to, t) => from + (to - from) * t;
const between = (a, b, t) => ({
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    angle: mix(a.angle, b.angle, t),
    scale: mix(a.scale, b.scale, t),
    opacity: 1,
    desaturate: 0,
});

export class CaseMotion extends GreetingMotion {
    /**
     * `poses` has {seat, out} for `case`, `left` and `right`, each {x, y, angle, scale}: where that is
     * with the buds in the case, and once they are out. Seats of buds are relative to the case.
     */
    constructor(poses, still = false) {
        super(0, still);
        this._poses = poses;
        const at = still ? 1 : 0;
        this._enter = new Spring(still ? 0 : -46, 0, 0.55, 0.9);
        this._ways = {
            case: new Spring(at, at, 0.58, 0.95),
            left: new Spring(at, at, 0.52, 0.84),
            right: new Spring(at, at, 0.52, 0.84),
        };
        this._starts = new Map();
        this._departing = false;
        this._fadeAt = undefined;
        this._fade = new Spring(1, 1, 0.38, 1);
        this._desaturate = new Spring(0, 0, 0.34, 1);
    }

    show() {
        const first = this._leaveAt === Infinity;
        this._departing = false;
        this._fadeAt = undefined;
        this._fade.target = 1;
        this._desaturate.target = 0;
        this._return();
        if (this._still)
            return;
        if (!first) {
            this._starts.clear();
            Object.assign(this._ways.case, {target: 1, response: 0.58, damping: 0.95});
            for (const side of ['left', 'right'])
                Object.assign(this._ways[side], {target: 1, response: 0.52, damping: 0.84});
            return;
        }
        this._starts = new Map([['case', APPROACH], ['left', APPROACH], ['right', APPROACH + STAGGER]]);
        this._gleamAt = APPROACH + RISE;
        this._leaveAt = this._gleamAt + HOLD;
    }

    /** Disconnects the earbuds: they start out, tuck back into the case, and fade away as the card closes. */
    leave() {
        const first = this._leaveAt === Infinity;
        this._departing = true;
        this._gleamAt = undefined;
        this._return();
        if (this._still) {
            for (const way of Object.values(this._ways))
                way.place(0);
            this._fade.place(1);
            this._desaturate.place(1);
            return;
        }
        if (first) {
            for (const way of Object.values(this._ways))
                way.place(1);
            this._starts = new Map([
                ['left', ['tuck', this._time + TUCK_WAIT]],
                ['right', ['tuck', this._time + TUCK_WAIT + TUCK_STAGGER]],
                ['case', ['tuck', this._time + TUCK_WAIT + TUCK_STAGGER * 0.5]],
            ]);
            this._fadeAt = this._time + TUCK_WAIT + FADE_WAIT;
            this._leaveAt = this._time + TUCK_WAIT + TUCK_HOLD;
            return;
        }
        this._starts = new Map([
            ['left', ['tuck', this._time]],
            ['right', ['tuck', this._time + TUCK_STAGGER]],
            ['case', ['tuck', this._time + TUCK_STAGGER * 0.5]],
        ]);
        this._fadeAt = this._time + FADE_WAIT;
        this._leaveAt = this._time + TUCK_HOLD;
    }

    get card() {
        const card = super.card;
        return this._still ? card : {...card, opacity: card.opacity * Math.max(0, Math.min(1, this._fade.value))};
    }

    _move(dt) {
        this._enter.step(dt);
        this._fade.step(dt);
        this._desaturate.step(dt);
        if (this._time >= this._fadeAt) {
            this._fadeAt = undefined;
            this._fade.target = 0;
            this._desaturate.target = 1;
        }
        // Bring the case up to meet the buds before the whole group retracts.
        if (!this._departing && !this._leaving && this._time >= this._leaveAt - RESEAT) {
            for (const way of Object.values(this._ways))
                Object.assign(way, {target: 0, response: 0.44, damping: 0.96});
        }
        for (const [name, entry] of this._starts) {
            if (Array.isArray(entry)) {
                const [, time] = entry;
                if (this._time < time)
                    continue;
                Object.assign(this._ways[name], {target: 0, response: 0.46, damping: 1});
                this._starts.delete(name);
                continue;
            }
            if (this._time < entry)
                continue;
            const dips = name !== 'case' && this._time < entry + DIP_TIME;
            this._ways[name].target = dips ? DIP : 1;
            if (!dips)
                this._starts.delete(name);
        }
        for (const way of Object.values(this._ways))
            way.step(dt);
    }

    pose(name) {
        const {seat, out} = this._poses.case;
        const box = between(seat, out, this._ways.case.value);
        box.y += this._enter.value;
        box.desaturate = Math.max(0, Math.min(1, this._desaturate.value));
        // Its front is the same thing, in front of the buds.
        const bud = this._poses[name];
        if (name === 'case' || !bud)
            return box;
        const inside = {
            x: box.x + bud.seat.x * box.scale,
            y: box.y + bud.seat.y * box.scale,
            angle: bud.seat.angle,
            scale: bud.seat.scale * box.scale / seat.scale,
        };
        const t = this._ways[name].value;
        const pose = between(inside, bud.out, t);
        pose.desaturate = box.desaturate;
        // Carry the entering card lag onto the buds as well when they start out above the case.
        pose.y += this._enter.value * t;
        // Bowl outwards in flight on connect; keep seating calm and direct on disconnect.
        const arc = t > 0 && t < 1 ? 16 * t ** 2 * (1 - t) ** 2 : 0;
        const side = name === 'left' ? -1 : 1;
        const sweep = this._departing ? 0.3 : 1;
        pose.x += side * 13 * sweep * arc;
        pose.angle += side * 9 * sweep * arc;
        return pose;
    }
}
