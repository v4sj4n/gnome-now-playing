import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const TICK_SECONDS = 1;
const DEFAULT_PRESETS = [25, 5, 15];
// The freedesktop sound theme event played when a timer completes.
const COMPLETION_SOUND = 'complete';

/**
 * Extension-owned Pomodoro countdown with the states 'idle', 'running', 'paused' and
 * 'completed'. Presets come from the pomodoro-presets setting, in minutes, and the
 * countdown itself is computed from monotonic deltas, so a slow tick never drifts it.
 * Emits 'tick' with the remaining seconds, 'state-changed' with the new state, and
 * 'completed' once when the countdown reaches zero.
 */
export class PomodoroTimer extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this.state = 'idle';
        this.remainingSeconds = 0;
        this._durationSeconds = 0;
        this._endAtUs = 0;
        this._timerId = 0;
        this._sound = null;
    }

    get presets() {
        const presets = this._settings.get_value('pomodoro-presets').recursiveUnpack();
        return presets.length ? presets : DEFAULT_PRESETS;
    }

    get running() {
        return this.state === 'running';
    }

    /** Starts a countdown of `minutes` minutes, replacing any current one. */
    start(minutes) {
        this._clearTimer();
        this._durationSeconds = Math.max(1, Math.round(minutes * 60));
        this.remainingSeconds = this._durationSeconds;
        this._endAtUs = GLib.get_monotonic_time() + this._durationSeconds * 1e6;
        this._setState('running');
        this._armTimer();
        this.emit('tick', this.remainingSeconds);
    }

    pause() {
        if (this.state !== 'running')
            return;
        this._clearTimer();
        this.remainingSeconds = this._remaining();
        this._setState('paused');
        this.emit('tick', this.remainingSeconds);
    }

    resume() {
        if (this.state !== 'paused' || this.remainingSeconds <= 0)
            return;
        this._endAtUs = GLib.get_monotonic_time() + this.remainingSeconds * 1e6;
        this._setState('running');
        this._armTimer();
    }

    /** Halts the countdown and goes back to 'idle', forgetting the remaining time. */
    stop() {
        this._clearTimer();
        this.remainingSeconds = 0;
        this._setState('idle');
        this.emit('tick', 0);
    }

    /** Back to 'idle' with the full last duration showing, ready to start again. */
    reset() {
        this._clearTimer();
        this.remainingSeconds = this._durationSeconds;
        this._setState('idle');
        this.emit('tick', this.remainingSeconds);
    }

    /** Opens GNOME Clocks, where timers can also be run outside the extension. */
    launchClocks() {
        const app = Gio.DesktopAppInfo.new('org.gnome.clocks.desktop') ??
            Shell.AppSystem.get_default().lookup_app('org.gnome.clocks.desktop');
        app?.activate();
    }

    destroy() {
        this._clearTimer();
        this._sound = null;
        this.disconnectAll();
    }

    _armTimer() {
        this._clearTimer();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, TICK_SECONDS, () => this._tick());
    }

    _clearTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }

    _remaining() {
        return Math.max(0, Math.ceil((this._endAtUs - GLib.get_monotonic_time()) / 1e6));
    }

    _tick() {
        const remaining = this._remaining();
        if (remaining !== this.remainingSeconds) {
            this.remainingSeconds = remaining;
            this.emit('tick', remaining);
        }
        if (remaining <= 0) {
            this._timerId = 0;
            this._setState('completed');
            this._complete();
            return GLib.SOURCE_REMOVE;
        }
        return GLib.SOURCE_CONTINUE;
    }

    _setState(state) {
        if (state === this.state)
            return;
        this.state = state;
        this.emit('state-changed', state);
    }

    _complete() {
        Main.notify('Pomodoro finished', 'Time for a break.');
        this.emit('completed');
        if (this._settings.get_boolean('pomodoro-sound-enabled'))
            this._playSound().catch(logError);
    }

    // GSound is imported lazily: without the typelib or a working sound server the
    // notification still fires and only the chime is skipped.
    async _playSound() {
        const GSound = (await import('gi://GSound')).default;
        this._sound ??= new GSound.Context();
        this._sound.init(null);
        this._sound.play_simple({[GSound.ATTR_EVENT_ID]: COMPLETION_SOUND}, null);
    }
}
