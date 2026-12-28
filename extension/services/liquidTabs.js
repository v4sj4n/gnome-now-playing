// The liquid behind the selected tab. No GI imports, so this stays unit-testable outside GNOME Shell.
//
// Each end is on its own spring, and the one in front is quicker. So the liquid reaches for the new
// tab, gets thin in the middle, and pulls the rest after it. How thin follows from its length alone,
// which lets it turn around at any time without a jump.

import {Spring, STEP} from './liquidMorph.js';

const FRONT = [0.27, 0.78];
const BACK = [0.42, 0.8];
// How much longer than at rest it is when half as thin as it gets, in logical pixels.
const GIVE = 110;
const THINNEST = 0.78;
// How much it swells when it is shorter than at rest. It has to stay inside the bar.
const SWELL = 0.12;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class LiquidTabs {
    constructor() {
        this._left = new Spring(0, ...FRONT);
        this._right = new Spring(0, ...FRONT);
        // How long it is at rest, which differs between the tabs.
        this._rest = new Spring(0, 0.3);
        // Of the icons and the name, which move over as the selected tab takes more room.
        this._flow = new Spring(1, 0.32, 0.85);
    }

    get finished() {
        return [this._left, this._right, this._rest].every(spring => spring.atRest(0.2, 4)) &&
            this._flow.atRest(0.004, 0.05);
    }

    place(left, right) {
        this._left.place(left);
        this._right.place(right);
        this._rest.place(right - left);
        this._flow.place(1);
    }

    /** Jumps to where it was going. */
    finish() {
        this.place(this._left.target, this._right.target);
    }

    /** Sets off to another tab, from wherever it is. */
    move(left, right) {
        const forward = left + right > this._left.value + this._right.value;
        this._left.configure(...forward ? BACK : FRONT);
        this._right.configure(...forward ? FRONT : BACK);
        this.retarget(left, right);
        this._flow.place(0);
        this._flow.target = 1;
    }

    /** The tab that it goes to has moved. */
    retarget(left, right) {
        this._left.target = left;
        this._right.target = right;
        this._rest.target = right - left;
    }

    advance(seconds) {
        const steps = Math.ceil(seconds / STEP);
        for (let i = 0; i < steps; i++) {
            for (const spring of [this._left, this._right, this._rest, this._flow])
                spring.step(seconds / steps);
        }
    }

    /**
     * What to draw now.
     *
     * @param {number} min the least and `max` the most that the ends can be at, where it is held up
     * @param {number} max
     * @param {number} scale pixels in a logical one
     * @returns {{left, right, pinch, flow}} `pinch` is the part of the height that the middle has
     *   lost, below 0 if it has swollen; `flow` goes from 0 to about 1
     */
    sample(min, max, scale = 1) {
        const left = clamp(this._left.value, min, max);
        const right = clamp(this._right.value, left, max);
        const rest = this._rest.value;
        const longer = right - left - rest;
        const pinch = longer > 0
            ? THINNEST * longer / (longer + GIVE * scale)
            : Math.max(-SWELL, longer / Math.max(rest, 1));
        return {left, right, pinch, flow: this._flow.value};
    }
}
