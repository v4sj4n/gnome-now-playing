import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {BANDS} from './spectrum.js';

export class Visualizer {
    constructor(spectrum) {
        this._spectrum = spectrum;
        this._actors = [];
        this.actor = this.addActor('np-wave');
    }

    /** Another place that shows the same bars, at the size its style class gives. */
    addActor(styleClass) {
        const actor = new St.DrawingArea({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER});
        if (this._accent)
            actor.style = `-np-accent: ${this._accent};`;
        actor.connect('repaint', () => this._paint(actor));
        actor.connect('destroy', () => (this._actors = this._actors.filter(other => other !== actor)));
        this._actors.push(actor);
        return actor;
    }

    set accent(accent) {
        this._accent = accent;
        for (const actor of this._actors)
            actor.style = `-np-accent: ${accent};`;
    }

    _repaint() {
        for (const actor of this._actors)
            actor.queue_repaint();
    }

    sync(playing, animate) {
        this._playing = playing;
        if (!animate) {
            this.stop();
            this._spectrum.levels.fill(0);
            this._repaint();
        } else if (playing && !this._tick) {
            let last = GLib.get_monotonic_time();
            this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
                const now = GLib.get_monotonic_time();
                const moving = this._spectrum.step((now - last) / 1e6);
                last = now;
                if (moving)
                    this._repaint();
                if (moving || this._playing)
                    return GLib.SOURCE_CONTINUE;
                this._tick = 0;
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    stop() {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
    }

    _paint(actor) {
        const cr = actor.get_context();
        const [width, height] = actor.get_surface_size();
        const diameter = width / (2 * BANDS - 1);
        const node = actor.get_theme_node();
        const fg = node.get_foreground_color();
        const accent = node.get_color('-np-accent');
        // The cover accent is tuned for a black bar. Follow the bar's text on a light one.
        if (0.2126 * fg.red + 0.7152 * fg.green + 0.0722 * fg.blue < 128) {
            const mix = channel => (accent[channel] * 0.27 + fg[channel] * 0.73) / 255;
            cr.setSourceRGB(mix('red'), mix('green'), mix('blue'));
        } else {
            cr.setSourceColor(accent);
        }
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(diameter);
        this._spectrum.levels.forEach((level, i) => {
            const x = (2 * i + 0.5) * diameter;
            const size = (height - diameter) * level;
            cr.moveTo(x, (height - size) / 2);
            cr.lineTo(x, (height + size) / 2);
        });
        cr.stroke();
        cr.$dispose();
    }
}
