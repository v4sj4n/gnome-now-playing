import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const OPEN_MS = 320;
const CLOSE_MS = 240;

const mix = (a, b, t) => a + (b - a) * t;

function boundsOf(actor) {
    const {origin, size} = actor.get_transformed_extents();
    return {x: origin.x, y: origin.y, width: size.width, height: size.height};
}

// The largest place in the middle of `bounds` that has the proportions of `shape`.
function fit(shape, bounds) {
    const scale = Math.min(bounds.width / shape.width, bounds.height / shape.height);
    const [width, height] = [shape.width * scale, shape.height * scale];
    return {x: bounds.x + (bounds.width - width) / 2, y: bounds.y + (bounds.height - height) / 2, width, height};
}

/**
 * Moves what is beside the notch into the popup as that opens, and back as it closes. While the
 * popup is open, the wings are empty. A flight is a list of {from, to, same}: `same` when `to` shows
 * the same thing as `from`, which then turns into it. Otherwise it fades on its way there, or where
 * it is without a `to`.
 */
export class Flight {
    constructor(wings) {
        this._wings = wings;
        this._flights = [];
        // 0 beside the notch, 1 in the popup.
        this._value = this._goal = 0;
        this._layer = new Clutter.Actor();
        Main.uiGroup.add_child(this._layer);
    }

    fly(open, flights, animate) {
        this._clear();
        this._goal = open ? 1 : 0;
        if (this._value === this._goal)
            return;
        if (!animate) {
            this.finish();
            return;
        }
        for (const wing of this._wings)
            wing.opacity = 0;
        this._flights = flights.map(({from, to, same}) => {
            const clone = new Clutter.Clone({source: same ? to : from});
            this._layer.add_child(clone);
            if (same)
                to.opacity = 0;
            // The popup shrinks as it closes, so what leaves it starts from where it is now.
            return {from, to, same, clone, end: !open && to?.mapped ? boundsOf(to) : null};
        });

        const start = this._value;
        const timeline = new Clutter.Timeline({
            actor: this._layer,
            duration: Math.max(1, (open ? OPEN_MS : CLOSE_MS) * Math.abs(this._goal - start)),
            progress_mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
        this._timeline = timeline;
        timeline.connect('new-frame', () => {
            this._value = mix(start, this._goal, timeline.get_progress());
            this._place();
        });
        timeline.connect('completed', () => this.finish());
        this._place();
        timeline.start();
    }

    _place() {
        // The popup puts itself on top when it opens.
        Main.uiGroup.set_child_above_sibling(this._layer, null);
        for (const flight of this._flights) {
            const {from, to, same, clone} = flight;
            const start = boundsOf(from);
            // The popup has no place for it before its first frame.
            if (this._goal === 1 && to?.mapped && to.has_allocation())
                flight.end = boundsOf(to);
            let end = flight.end ?? start;
            if (!same && start.width && start.height)
                end = fit(start, end);
            clone.set_position(mix(start.x, end.x, this._value), mix(start.y, end.y, this._value));
            clone.set_size(mix(start.width, end.width, this._value), mix(start.height, end.height, this._value));
            clone.opacity = same ? 255 : Math.round(255 * Math.min(1, 2 * (1 - this._value)));
        }
    }

    /** Skips what is left of the flight. */
    finish() {
        this._clear();
        this._value = this._goal;
        for (const wing of this._wings)
            wing.opacity = this._value ? 0 : 255;
    }

    /** Puts everything beside the notch again, for when there is no notch any more. */
    reset() {
        this._goal = 0;
        this.finish();
    }

    _clear() {
        this._timeline?.stop();
        this._timeline = null;
        for (const {to, same} of this._flights) {
            if (same)
                to.opacity = 255;
        }
        this._flights = [];
        this._layer.destroy_all_children();
    }

    destroy() {
        this.reset();
        this._layer.destroy();
    }
}
