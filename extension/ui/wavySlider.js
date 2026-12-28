import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {HILLS, hillHeight, rippleOffset, tones} from '../services/wave.js';

// Of the seek bar, in pixels at scale 1. The hills have the space above the line, the glow the one around it.
const HILL_HEIGHT = 26;
const GLOW_RADIUS = 16;
const HANDLE_GAP = 6;
// The tone of each hill, from the back to the front: the deepest one is behind the others.
const HILL_TONES = [2, 1, 0];

/**
 * A seek bar in one of three styles. While playing, 'hills' in tones of one colour roll along the played
 * part of the line like Samsung's, or the line itself is a 'wave' like Android's. A 'line' stays straight.
 */
export const WavySlider = GObject.registerClass(
class NotchbarWavySlider extends Slider {
    _init() {
        super._init(0);
        this._style = 'hills';
        this._time = 0;
        this._amp = 0;
        this._playing = false;
        this._tickId = 0;
        this._accent = null;
        this.connect('destroy', () => this._stopWave());
    }

    /** The colour of the player, as '#rrggbb'. */
    setAccent(accent) {
        const rgb = [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16) / 255);
        this._accent = rgb.every(Number.isFinite) ? rgb : null;
        this.queue_repaint();
    }

    /** 'hills', 'wave' or 'line'. */
    setStyle(style) {
        this._style = style;
        this.queue_repaint();
    }

    setPlaying(playing, animate) {
        animate &&= this._style !== 'line';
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
        const light = 0.2126 * ink[0] + 0.7152 * ink[1] + 0.0722 * ink[2] < 0.5;
        const colours = tones(this._accent ?? active, active, light);
        const [main] = colours;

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

        const hills = this._style === 'hills';
        const rest = span + (radius ? radius + (hills ? HANDLE_GAP : 0) : 0);
        if (rest < track) {
            cr.setSourceRGBA(...ink, 0.3);
            cr.moveTo(rest, 0);
            cr.lineTo(track, 0);
            cr.stroke();
        }

        if (span > 0.5 && hills) {
            // The line comes out of nothing.
            const fade = Math.min(40, span / 3);
            const line = new Cairo.LinearGradient(0, 0, fade, 0);
            line.addColorStopRGBA(0, ...main, 0);
            line.addColorStopRGBA(1, ...main, 1);
            HILLS.forEach((hill, i) => {
                if (this._amp === 0)
                    return;
                cr.moveTo(0, 0);
                for (let x = 2; x < span; x += 2)
                    cr.lineTo(x, -HILL_HEIGHT * this._amp * hillHeight(hill, x, span, this._time));
                cr.lineTo(span, 0);
                cr.closePath();
                cr.setSourceRGBA(...colours[HILL_TONES[i]], 0.85);
                cr.fill();
            });
            cr.setSource(line);
            cr.moveTo(0, 0);
            cr.lineTo(span, 0);
            cr.stroke();
        } else if (span > 0.5) {
            const wave = this._style === 'wave' ? this._amp : 0;
            cr.setSourceRGB(...main);
            cr.moveTo(0, wave * rippleOffset(0, this._time));
            for (let x = 1; wave && x < span; x++)
                cr.lineTo(x, wave * rippleOffset(x, this._time));
            cr.lineTo(span, wave * rippleOffset(span, this._time));
            cr.stroke();
        }

        // A track that cannot be sought has no handle.
        if (radius > 0) {
            if (hills) {
                // Smaller at the ends, where the actor would cut it off.
                const glow = Math.min(GLOW_RADIUS, span + pad, track - span + pad);
                const halo = new Cairo.RadialGradient(span, 0, radius * 0.8, span, 0, Math.max(glow, radius));
                halo.addColorStopRGBA(0, ...main, 0.35);
                halo.addColorStopRGBA(0.5, ...main, 0.12);
                halo.addColorStopRGBA(1, ...main, 0);
                cr.setSource(halo);
                cr.arc(span, 0, Math.max(glow, radius), 0, 2 * Math.PI);
                cr.fill();
            }
            cr.setSourceRGB(...main);
            cr.arc(span, 0, radius, 0, 2 * Math.PI);
            cr.fill();
        }

        cr.$dispose();
    }
});
