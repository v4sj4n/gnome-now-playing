import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {HILLS, hillHeight, palette} from '../services/wave.js';

// Of the seek bar, in pixels at scale 1. The hills have the space above the line, the glow the one around it.
const HILL_HEIGHT = 26;
const GLOW_RADIUS = 16;
const HANDLE_GAP = 6;
const HILL_ALPHAS = [0.95, 0.85, 0.75];

/** A seek bar like Samsung's: while playing, coloured hills roll along the played part of the line. */
export const WavySlider = GObject.registerClass(
class NotchbarWavySlider extends Slider {
    _init() {
        super._init(0);
        this._time = 0;
        this._amp = 0;
        this._playing = false;
        this._tickId = 0;
        this._accent = null;
        this.connect('destroy', () => this._stopWave());
    }

    /** The colour of the cover, as '#rrggbb'. */
    setAccent(accent) {
        const rgb = [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16) / 255);
        this._accent = rgb.every(Number.isFinite) ? rgb : null;
        this.queue_repaint();
    }

    setPlaying(playing, animate) {
        const active = !!(playing && animate);
        if (this._playing === active && (active || !animate))
            return;
        this._playing = active;
        if (!animate) {
            this._stopWave();
            this._amp = 0;
            this.queue_repaint();
            return;
        }
        if (!this._tickId) {
            let last = GLib.get_monotonic_time();
            this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
                const now = GLib.get_monotonic_time();
                const dt = Math.min(0.1, (now - last) / 1e6);
                last = now;
                const step = dt / 0.4;
                this._amp = this._playing ? Math.min(1, this._amp + step) : Math.max(0, this._amp - step);
                this._time += dt;
                this.queue_repaint();
                if (!this._playing && this._amp === 0) {
                    this._tickId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _stopWave() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [surfaceWidth, surfaceHeight] = this.get_surface_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const width = surfaceWidth / scale;
        const height = surfaceHeight / scale;
        const rgb = ({red, green, blue}) => [red / 255, green / 255, blue / 255];
        const ink = rgb(this.get_theme_node().get_foreground_color());
        const active = rgb(this._barLevelActiveColor);
        const colours = palette(this._accent ?? active, active);

        const radius = this._handleRadius / scale;
        // Where the pointer moves the handle to, which the shell's slider decides.
        const pad = Math.max(radius, 2);
        const track = Math.max(0, width - 2 * pad);
        const span = track * Math.clamp(this._value / (this._maxValue || 1), 0, 1);
        const y = height - GLOW_RADIUS;

        // From here on, the line starts at 0, 0 and runs to the right.
        cr.scale(scale, scale);
        if (this.get_text_direction() === Clutter.TextDirection.RTL) {
            cr.translate(width, 0);
            cr.scale(-1, 1);
        }
        cr.translate(pad, y);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(3);

        const rest = span + (radius ? radius + HANDLE_GAP : 0);
        if (rest < track) {
            cr.setSourceRGBA(...ink, 0.3);
            cr.moveTo(rest, 0);
            cr.lineTo(track, 0);
            cr.stroke();
        }

        if (span > 0.5) {
            // The line comes out of nothing.
            const fade = Math.min(40, span / 3);
            const line = new Cairo.LinearGradient(0, 0, fade, 0);
            line.addColorStopRGBA(0, ...ink, 0);
            line.addColorStopRGBA(1, ...ink, 1);
            // Where hills cross, their colours add up to a lighter one.
            cr.setOperator(Cairo.Operator.SCREEN);
            HILLS.forEach((hill, i) => {
                if (this._amp === 0)
                    return;
                cr.moveTo(0, 0);
                for (let x = 2; x < span; x += 2)
                    cr.lineTo(x, -HILL_HEIGHT * this._amp * hillHeight(hill, x, span, this._time));
                cr.lineTo(span, 0);
                cr.closePath();
                if (colours[i])
                    cr.setSourceRGBA(...colours[i], HILL_ALPHAS[i]);
                else
                    cr.setSourceRGBA(...ink, 0.85);
                cr.fill();
            });
            cr.setOperator(Cairo.Operator.OVER);
            cr.setSource(line);
            cr.moveTo(0, 0);
            cr.lineTo(span, 0);
            cr.stroke();
        }

        // A track that cannot be sought has no handle.
        if (radius > 0) {
            // Smaller at the ends, where the actor would cut it off.
            const glow = Math.min(GLOW_RADIUS, span + pad, track - span + pad);
            const light = new Cairo.RadialGradient(span, 0, radius * 0.8, span, 0, Math.max(glow, radius));
            light.addColorStopRGBA(0, ...colours[0], 0.7);
            light.addColorStopRGBA(0.5, ...colours[0], 0.22);
            light.addColorStopRGBA(1, ...colours[0], 0);
            cr.setSource(light);
            cr.arc(span, 0, Math.max(glow, radius), 0, 2 * Math.PI);
            cr.fill();
            cr.setSourceRGB(...colours[0]);
            cr.arc(span, 0, radius - 1, 0, 2 * Math.PI);
            cr.fill();
            cr.setLineWidth(2);
            cr.setSourceRGB(...ink);
            cr.arc(span, 0, radius - 1, 0, 2 * Math.PI);
            cr.stroke();
        }

        cr.$dispose();
    }
});
