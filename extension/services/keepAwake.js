import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');
Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_async', 'replace_contents_finish');

const CHECK_SECONDS = 15;
// Of org.gnome.SessionManager: suspending, and the session counting as idle.
const INHIBIT_SUSPEND_AND_IDLE = 4 | 8;
export const UNTIL_OFF = 0;
export const DURATIONS = [30, 60, UNTIL_OFF];

function callSession(method, parameters, reply) {
    return Gio.DBus.session.call('org.gnome.SessionManager', '/org/gnome/SessionManager',
        'org.gnome.SessionManager', method, parameters, reply && new GLib.VariantType(reply),
        Gio.DBusCallFlags.NONE, -1, null);
}

/**
 * Keeps the screen on and the computer from suspending by itself, for a while or until it is
 * turned off. The end is in $XDG_RUNTIME_DIR, so that it goes on after the lock screen, which
 * disables extensions, and is gone after logging out. Emits 'changed'.
 */
export class KeepAwake extends EventEmitter {
    constructor() {
        super();
        /** The chosen duration in minutes, also of the next time. */
        this.minutes = 60;
        // In milliseconds since the epoch; 0 when off.
        this._until = 0;
        this._cookie = null;
        this._timer = 0;
        this._touched = false;
        this._file = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_runtime_dir(), 'notchbar', 'keep-awake.json',
        ]));
        this._saved = Promise.resolve();
        this._load().catch(logError);
    }

    get active() {
        return this._until > 0;
    }

    /** Whole minutes that are left, or null without an end. */
    get minutesLeft() {
        return this._until === Infinity ? null : Math.max(0, Math.ceil((this._until - Date.now()) / 60_000));
    }

    start(minutes = this.minutes) {
        this._touched = true;
        this._begin(minutes, minutes === UNTIL_OFF ? Infinity : Date.now() + minutes * 60_000);
        this._save();
    }

    stop() {
        this._touched = true;
        this._end();
        this._save();
    }

    _begin(minutes, until) {
        this.minutes = minutes;
        this._until = until;
        this._watch();
        this._inhibit().catch(logError);
        this.emit('changed');
    }

    _end() {
        this._until = 0;
        this._watch();
        this._inhibit().catch(logError);
        this.emit('changed');
    }

    _watch() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        if (!this.active || this._until === Infinity)
            return;
        const left = Math.max(1, Math.ceil((this._until - Date.now()) / 1000));
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, Math.min(CHECK_SECONDS, left), () => {
            this._timer = 0;
            if (Date.now() >= this._until) {
                this.stop();
            } else {
                this._watch();
                this.emit('changed');
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // One call at a time, until the session manager has what was asked for last.
    async _inhibit() {
        if (this._inhibiting)
            return;
        this._inhibiting = true;
        try {
            while (this.active !== (this._cookie !== null)) {
                if (this.active) {
                    const reply = await callSession('Inhibit', new GLib.Variant('(susu)',
                        ['notchbar', 0, 'Keep awake is on', INHIBIT_SUSPEND_AND_IDLE]), '(u)');
                    [this._cookie] = reply.deepUnpack();
                } else {
                    const cookie = this._cookie;
                    this._cookie = null;
                    await callSession('Uninhibit', new GLib.Variant('(u)', [cookie]), null);
                }
            }
        } catch (error) {
            console.warn(`Notchbar: keep awake failed: ${error.message}`);
            if (this.active) {
                Main.notifyError('Cannot keep the computer awake', error.message);
                this._until = 0;
                this._watch();
                this._save();
                this.emit('changed');
            }
        } finally {
            this._inhibiting = false;
        }
    }

    _save() {
        const {minutes} = this;
        const until = this._until === Infinity ? -1 : this._until;
        const bytes = new TextEncoder().encode(JSON.stringify({minutes, until}));
        this._saved = this._saved.then(() => {
            GLib.mkdir_with_parents(this._file.get_parent().get_path(), 0o700);
            return this._file.replace_contents_async(bytes, null, false, Gio.FileCreateFlags.PRIVATE, null);
        }).catch(error => console.warn(`Notchbar: cannot remember keep awake: ${error.message}`));
    }

    async _load() {
        let state;
        try {
            const [contents] = await this._file.load_contents_async(null);
            state = JSON.parse(new TextDecoder().decode(contents));
        } catch {
            return; // Not used in this session yet.
        }
        if (this._touched || this._destroyed || !DURATIONS.includes(state?.minutes))
            return;
        this.minutes = state.minutes;
        const until = state.until === -1 ? Infinity : state.until;
        if (until > Date.now())
            this._begin(state.minutes, until);
    }

    destroy() {
        this._destroyed = true;
        this.disconnectAll();
        this._until = 0;
        this._watch();
        this._inhibit().catch(logError);
    }
}
