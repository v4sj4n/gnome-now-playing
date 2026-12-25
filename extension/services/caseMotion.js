import {APPROACH, GreetingMotion, HOLD, Spring} from './greetingMotion.js';

// Earbuds that come out of their case. The card and its springs are those of every greeting. When it
// has arrived, the buds sink a little, then spring up one after the other, and the case makes room.

const STAGGER = 0.085;
const RESEAT = 0.46;
// From when the first bud goes until both are lit.
const RISE = 0.6;
// How far the buds go down first, in ways up, and for how long.
const DIP = -0.13;
const DIP_TIME = 0.16;

const mix = (from, to, t) => from + (to - from) * t;
const between = (a, b, t) => ({
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    angle: mix(a.angle, b.angle, t),
    scale: mix(a.scale, b.scale, t),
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
    }

    show() {
        const first = this._leaveAt === Infinity;
        this._return();
        if (this._still)
            return;
        if (!first) {
            for (const way of Object.values(this._ways))
                way.target = 1;
            return;
        }
        this._starts = new Map([['case', APPROACH], ['left', APPROACH], ['right', APPROACH + STAGGER]]);
        this._gleamAt = APPROACH + RISE;
        this._leaveAt = this._gleamAt + HOLD;
    }

    _move(dt) {
        this._enter.step(dt);
        // Bring the case up to meet the buds before the whole group retracts.
        if (!this._leaving && this._time >= this._leaveAt - RESEAT) {
            for (const way of Object.values(this._ways))
                Object.assign(way, {target: 0, response: 0.44, damping: 0.96});
        }
        for (const [name, time] of this._starts) {
            if (this._time < time)
                continue;
            const dips = name !== 'case' && this._time < time + DIP_TIME;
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
        // Bowl outwards in flight. Zero slope at either end keeps the dip and landing smooth.
        const arc = t > 0 && t < 1 ? 16 * t ** 2 * (1 - t) ** 2 : 0;
        const side = name === 'left' ? -1 : 1;
        pose.x += side * 13 * arc;
        pose.angle += side * 9 * arc;
        return pose;
    }
}
