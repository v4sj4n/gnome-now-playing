import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_async', 'replace_contents_finish');

const SAVE_DELAY_MS = 500;

/**
 * One note that saves itself, in $XDG_DATA_HOME/notchbar/note.txt. Until it has been read, or
 * when it cannot be, `ready` is false and nothing is written over it. Emits 'changed'.
 */
export class NoteStore extends EventEmitter {
    constructor() {
        super();
        this.text = '';
        this.ready = false;
        /** Why the note could not be read or saved, or an empty text. */
        this.problem = '';
        this._dirty = false;
        this._timer = 0;
        this._cancellable = new Gio.Cancellable();
        this._file = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_data_dir(), 'notchbar', 'note.txt',
        ]));
        this._load().catch(logError);
    }

    async _load() {
        try {
            const [contents] = await this._file.load_contents_async(this._cancellable);
            this.text = new TextDecoder().decode(contents);
            this.ready = true;
        } catch (error) {
            if (this._cancellable.is_cancelled())
                return;
            this.ready = !!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);
            if (!this.ready)
                this.problem = `Cannot read the note: ${error.message}`;
        }
        this.emit('changed');
    }

    set(text) {
        if (!this.ready || text === this.text)
            return;
        this.text = text;
        this._dirty = true;
        this._schedule();
        this.emit('changed');
    }

    _schedule() {
        if (this._timer)
            return;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVE_DELAY_MS, () => {
            this._timer = 0;
            this._save().catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }

    _bytes() {
        GLib.mkdir_with_parents(this._file.get_parent().get_path(), 0o700);
        return new TextEncoder().encode(this.text);
    }

    async _save() {
        // What was typed meanwhile is saved after this.
        if (this._saving)
            return;
        this._saving = true;
        this._dirty = false;
        let problem = '';
        try {
            await this._file.replace_contents_async(this._bytes(), null, false,
                Gio.FileCreateFlags.PRIVATE, this._cancellable);
        } catch (error) {
            if (this._cancellable.is_cancelled())
                return;
            this._dirty = true;
            problem = `Not saved: ${error.message}`;
        } finally {
            this._saving = false;
        }
        if (this._dirty && !problem)
            this._schedule();
        if (problem !== this.problem) {
            this.problem = problem;
            this.emit('changed');
        }
    }

    destroy() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this._cancellable.cancel();
        this.disconnectAll();
        // The session may be ending, so the last words cannot wait.
        if (this._dirty || this._saving) {
            try {
                this._file.replace_contents(this._bytes(), null, false, Gio.FileCreateFlags.PRIVATE, null);
            } catch (error) {
                console.warn(`Notchbar: cannot save the note: ${error.message}`);
            }
        }
    }
}
