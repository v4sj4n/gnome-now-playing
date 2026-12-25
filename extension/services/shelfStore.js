import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {MAX_ITEMS, numberedName, parseShelf, serializeShelf} from './shelfRules.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_async', 'replace_contents_finish');
Gio._promisify(Gio.File.prototype, 'make_directory_async', 'make_directory_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.File.prototype, 'move_async', 'move_finish');

const ATTRIBUTES = 'standard::display-name,standard::size,standard::type,standard::symbolic-icon,thumbnail::path';

/**
 * The files put on the shelf. It keeps references: a file stays where it is until it is moved
 * from here, and taking it off the shelf never touches it. The list is in $XDG_RUNTIME_DIR, so
 * it outlives the lock screen, which disables extensions, and is gone after logging out.
 * Emits 'changed' when the list does.
 */
export class ShelfStore extends EventEmitter {
    constructor() {
        super();
        this._items = [];
        this._cancellable = new Gio.Cancellable();
        this._file = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_runtime_dir(), 'notchbar', 'shelf.json',
        ]));
        this._saved = Promise.resolve();
        this._loaded = this._load().catch(logError);
    }

    destroy() {
        this._cancellable.cancel();
        this.disconnectAll();
    }

    /** In the order they came; each is {uri, name, size, folder, icon, thumbnail}. */
    get items() {
        return [...this._items];
    }

    /** Puts files on the shelf and returns how many are new. */
    async add(uris) {
        await this._loaded;
        const found = await Promise.all(uris.map(uri => this._describe(uri)));
        if (this._cancellable.is_cancelled())
            return 0;
        const known = new Set(this._items.map(item => item.uri));
        const added = found.filter(item => item && !known.has(item.uri))
            .slice(0, Math.max(0, MAX_ITEMS - this._items.length));
        if (added.length)
            this._set([...this._items, ...added]);
        return added.length;
    }

    remove(uris) {
        const gone = new Set(uris);
        this._set(this._items.filter(item => !gone.has(item.uri)));
    }

    /** Drops what has been moved or deleted elsewhere. */
    async refresh() {
        await this._loaded;
        const before = this._items;
        const found = await Promise.all(before.map(item => this._describe(item.uri)));
        if (this._cancellable.is_cancelled())
            return;
        const missing = before.filter((_item, i) => !found[i]).map(item => item.uri);
        if (missing.length)
            this.remove(missing);
    }

    /**
     * Moves the files into a folder and takes those off the shelf. Nothing is overwritten: a
     * taken name gets a number. Returns {moved, errors}, with a sentence for each failure.
     */
    async moveTo(uris, folder) {
        const moved = [];
        const errors = [];
        for (const uri of uris) {
            try {
                await this._move(Gio.File.new_for_uri(uri), folder);
                moved.push(uri);
            } catch (error) {
                const name = Gio.File.new_for_uri(uri).get_basename();
                errors.push(error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.WOULD_RECURSE)
                    ? `${name} is a folder and cannot be moved to another disk from here.`
                    : `${name}: ${error.message}`);
            }
        }
        if (!this._cancellable.is_cancelled())
            this.remove(moved);
        return {moved, errors};
    }

    // Not cancellable: locking the screen must not stop a large file halfway.
    async _move(file, folder) {
        if (file.get_parent()?.equal(folder))
            return;
        const name = file.get_basename();
        for (let n = 1; ; n++) {
            const target = folder.get_child(n === 1 ? name : numberedName(name, n));
            try {
                await file.move_async(target, Gio.FileCopyFlags.NOFOLLOW_SYMLINKS,
                    GLib.PRIORITY_DEFAULT, null, null);
                return;
            } catch (error) {
                if (n >= 100 || !error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                    throw error;
            }
        }
    }

    /** The item for a file, or null when it is gone. */
    async _describe(uri) {
        try {
            const info = await Gio.File.new_for_uri(uri).query_info_async(ATTRIBUTES,
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, this._cancellable);
            return {
                uri,
                name: info.get_display_name(),
                size: info.get_size(),
                folder: info.get_file_type() === Gio.FileType.DIRECTORY,
                icon: info.get_symbolic_icon(),
                thumbnail: info.get_attribute_byte_string('thumbnail::path'),
            };
        } catch {
            return null;
        }
    }

    _set(items) {
        this._items = items;
        this.emit('changed');
        // One after the other, and not cancellable: the screen can lock right after a change.
        const uris = items.map(item => item.uri);
        this._saved = this._saved.then(() => this._save(uris)).catch(error =>
            console.warn(`Notchbar: cannot save the shelf: ${error.message}`));
    }

    async _load() {
        let contents;
        try {
            [contents] = await this._file.load_contents_async(this._cancellable);
        } catch {
            return; // Nothing on it yet.
        }
        const uris = parseShelf(new TextDecoder().decode(contents)) ?? [];
        const items = (await Promise.all(uris.map(uri => this._describe(uri)))).filter(Boolean);
        if (this._cancellable.is_cancelled() || !items.length)
            return;
        this._items = items;
        this.emit('changed');
    }

    async _save(uris) {
        await this._file.get_parent().make_directory_async(GLib.PRIORITY_DEFAULT, null)
            .catch(error => {
                if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                    throw error;
            });
        const bytes = new TextEncoder().encode(serializeShelf(uris));
        await this._file.replace_contents_async(bytes, null, false,
            Gio.FileCreateFlags.PRIVATE, null);
    }
}
