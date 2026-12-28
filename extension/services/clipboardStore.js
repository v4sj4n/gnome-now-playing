import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {
    MAX_TEXT_BYTES,
    hasSensitiveMime,
    acceptsTextPayload,
    acceptsImagePayload,
    cleanText,
    isDuplicateText,
    trimEntries,
    serializeEntries,
    parseEntries,
} from './clipboardRules.js';
import {toUriList} from './shelfRules.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_async', 'replace_contents_finish');
Gio._promisify(Gio.File.prototype, 'make_directory_async', 'make_directory_finish');
Gio._promisify(Gio.File.prototype, 'set_attributes_async', 'set_attributes_finish');
Gio._promisify(Gio.File.prototype, 'delete_async', 'delete_finish');
Gio._promisify(Meta.Selection.prototype, 'transfer_async', 'transfer_finish');

const CLIPBOARD = Meta.SelectionType.SELECTION_CLIPBOARD;
const THUMBNAIL_EDGE = 120;
const TEXT_MIMETYPES = ['text/plain;charset=utf-8', 'text/plain', 'text/utf-8'];
const IMAGE_SUFFIXES = ['.img', '.thumb.png'];

/**
 * Bounded clipboard history fed by Meta.Selection 'owner-changed', so there is no
 * polling. Keeps the last clipboard-max-texts text entries and clipboard-max-images
 * images, skips password manager hints, empty texts and oversized payloads, and persists
 * everything asynchronously under $XDG_CACHE_HOME/notchbar/clipboard (0700
 * directory, 0600 files): a JSON index plus one file per image and a downscaled PNG
 * thumbnail. Emits 'changed' whenever the entry list may differ.
 */
export class ClipboardStore extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._entries = [];
        this._cancellable = new Gio.Cancellable();
        this._ignoreNextOwnerChange = false;
        this._dir = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_cache_dir(), 'notchbar', 'clipboard',
        ]));
        this._selection = global.display.get_selection();
        this._ownerChangedId = this._selection.connect('owner-changed', (_selection, type) => {
            if (type !== CLIPBOARD)
                return;
            if (this._ignoreNextOwnerChange) {
                this._ignoreNextOwnerChange = false;
                return;
            }
            this._capture().catch(logError);
        });
        this._load().catch(logError);
    }

    destroy() {
        this._cancellable.cancel();
        if (this._ownerChangedId) {
            this._selection.disconnect(this._ownerChangedId);
            this._ownerChangedId = 0;
        }
        this.disconnectAll();
    }

    get paused() {
        return this._settings.get_boolean('clipboard-paused');
    }

    pause() {
        this._settings.set_boolean('clipboard-paused', true);
    }

    resume() {
        this._settings.set_boolean('clipboard-paused', false);
    }

    /** Newest first; each entry is {id, type, mimetype, text?, width?, height?, createdAtMs, pinned?}. */
    getEntries() {
        return [...this._entries];
    }

    /** The picture to show for an image entry; small images have no thumbnail of their own. */
    getThumbnail({id, width, height}) {
        const suffix = Math.max(width, height) > THUMBNAIL_EDGE ? '.thumb.png' : '.img';
        return new Gio.FileIcon({file: this._dir.get_child(id + suffix)});
    }

    /** Pinned entries stay, whatever else is copied or cleared. */
    togglePin(id) {
        const entry = this._entries.find(e => e.id === id);
        if (!entry)
            return;
        entry.pinned = !entry.pinned;
        this._trim();
        this.emit('changed');
        this._saveIndex().catch(logError);
    }

    /** Forgets every entry that is not pinned and wipes the files from disk. */
    async clear() {
        const entries = this._entries.filter(entry => !entry.pinned);
        this._entries = this._entries.filter(entry => entry.pinned);
        this.emit('changed');
        await this._saveIndex().catch(logError);
        await Promise.all(entries.map(entry => this._deleteEntryFiles(entry)));
    }

    /** Puts a stored entry back on the clipboard. Returns false when it is unknown. */
    async restoreEntry(id) {
        const entry = this._entries.find(e => e.id === id);
        if (!entry)
            return false;
        const clipboard = St.Clipboard.get_default();
        // The copy made here must not be captured straight back into the history. The owner
        // changes while the content is being set, so this comes before it.
        if (entry.type === 'text') {
            this._ignoreNextOwnerChange = true;
            clipboard.set_text(St.ClipboardType.CLIPBOARD, entry.text);
        } else {
            let contents;
            try {
                [contents] = await this._dir.get_child(`${entry.id}.img`)
                    .load_contents_async(this._cancellable);
            } catch (error) {
                if (!this._cancellable.is_cancelled())
                    console.warn(`Notchbar: cannot restore clipboard image: ${error.message}`);
                return false;
            }
            this._ignoreNextOwnerChange = true;
            clipboard.set_content(St.ClipboardType.CLIPBOARD, entry.mimetype, new GLib.Bytes(contents));
        }
        return true;
    }

    /** Copies files, to paste them in a file manager or an app. They stay out of the history. */
    copyFiles(uris) {
        this._ignoreNextOwnerChange = true;
        St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'text/uri-list',
            new GLib.Bytes(new TextEncoder().encode(toUriList(uris))));
    }

    async _capture() {
        if (this.paused || this._cancellable.is_cancelled())
            return;
        const mimetypes = this._selection.get_mimetypes(CLIPBOARD) ?? [];
        if (hasSensitiveMime(mimetypes))
            return;
        const image = mimetypes.find(m => m.toLowerCase() === 'image/png') ??
            mimetypes.find(m => m.toLowerCase().startsWith('image/'));
        const text = mimetypes.find(m => TEXT_MIMETYPES.includes(m.toLowerCase())) ??
            mimetypes.find(m => m.toLowerCase().startsWith('text/'));
        if (image)
            await this._captureImage(image);
        else if (text)
            await this._captureText(text);
    }

    async _captureText(mimetype) {
        const bytes = await this._read(mimetype, MAX_TEXT_BYTES);
        if (!acceptsTextPayload(bytes))
            return;
        const text = cleanText(new TextDecoder().decode(bytes));
        if (!text)
            return;
        // Re-copying the same text (or restoring it) must not duplicate the newest entry.
        if (isDuplicateText(this._entries, text))
            return;
        // Text that was copied before moves to the top instead of being listed twice.
        const same = entry => entry.type === 'text' && entry.text === text;
        const pinned = this._entries.some(entry => same(entry) && entry.pinned);
        this._entries = this._entries.filter(entry => !same(entry));
        this._push({
            id: GLib.uuid_string_random(),
            type: 'text',
            mimetype: 'text/plain',
            text,
            createdAtMs: Date.now(),
            pinned,
        });
    }

    async _captureImage(mimetype) {
        const limit = this._settings.get_uint('clipboard-max-image-bytes');
        const bytes = await this._read(mimetype, limit);
        if (!acceptsImagePayload(bytes, limit))
            return;
        const entry = {
            id: GLib.uuid_string_random(),
            type: 'image',
            mimetype,
            width: 0,
            height: 0,
            createdAtMs: Date.now(),
        };
        let thumbnail = null;
        try {
            const loader = new GdkPixbuf.PixbufLoader();
            loader.write(bytes);
            loader.close();
            const pixbuf = loader.get_pixbuf();
            if (pixbuf) {
                entry.width = pixbuf.get_width();
                entry.height = pixbuf.get_height();
                const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(entry.width, entry.height));
                if (scale < 1) {
                    const thumb = pixbuf.scale_simple(
                        Math.max(1, Math.round(entry.width * scale)),
                        Math.max(1, Math.round(entry.height * scale)),
                        GdkPixbuf.InterpType.BILINEAR);
                    const [ok, buffer] = thumb.save_to_bufferv('png', [], []);
                    if (ok)
                        thumbnail = buffer;
                }
            }
        } catch (error) {
            console.warn(`Notchbar: cannot thumbnail clipboard image: ${error.message}`);
        }
        await this._ensureDir();
        await this._dir.get_child(`${entry.id}.img`)
            .replace_contents_async(bytes, null, false, Gio.FileCreateFlags.PRIVATE, this._cancellable);
        if (thumbnail)
            await this._dir.get_child(`${entry.id}.thumb.png`)
                .replace_contents_async(thumbnail, null, false, Gio.FileCreateFlags.PRIVATE, this._cancellable);
        this._push(entry);
    }

    /** Reads one mimetype of the clipboard, at most `limit` bytes; null on failure. */
    async _read(mimetype, limit) {
        const stream = Gio.MemoryOutputStream.new_resizable();
        try {
            await this._selection.transfer_async(CLIPBOARD, mimetype, limit, stream, this._cancellable);
            // The bytes can only be taken from a closed stream.
            stream.close(null);
            return stream.steal_as_bytes().toArray();
        } catch (error) {
            if (!this._cancellable.is_cancelled())
                console.warn(`Notchbar: clipboard read failed: ${error.message}`);
            return null;
        }
    }

    _push(entry) {
        this._entries.unshift(entry);
        this._trim();
        this.emit('changed');
        this._saveIndex().catch(logError);
    }

    /** Enforces the two FIFO bounds, deleting the files of evicted images. */
    _trim() {
        const maxTexts = this._settings.get_uint('clipboard-max-texts');
        const maxImages = this._settings.get_uint('clipboard-max-images');
        const {kept, evicted} = trimEntries(this._entries, maxTexts, maxImages);
        this._entries = kept;
        for (const entry of evicted)
            this._deleteEntryFiles(entry).catch(logError);
    }

    async _load() {
        let contents;
        try {
            [contents] = await this._dir.get_child('index.json').load_contents_async(this._cancellable);
        } catch {
            return; // No history yet.
        }
        if (this._cancellable.is_cancelled())
            return;
        const entries = parseEntries(new TextDecoder().decode(contents));
        if (entries)
            this._entries = entries;
        else
            console.warn('Notchbar: clipboard index unreadable');
        this._trim();
        this.emit('changed');
    }

    async _saveIndex() {
        await this._ensureDir();
        const bytes = new TextEncoder().encode(serializeEntries(this._entries));
        await this._dir.get_child('index.json')
            .replace_contents_async(bytes, null, false, Gio.FileCreateFlags.PRIVATE, this._cancellable);
    }

    async _deleteEntryFiles(entry) {
        if (entry.type !== 'image')
            return;
        await Promise.all(IMAGE_SUFFIXES.map(suffix =>
            this._dir.get_child(entry.id + suffix)
                .delete_async(GLib.PRIORITY_DEFAULT, this._cancellable).catch(() => {})));
    }

    /** Creates the cache directory chain and tightens its permissions to 0700. */
    async _ensureDir() {
        await this._makeDirectories(this._dir);
        const info = new Gio.FileInfo();
        info.set_attribute_uint32('unix::mode', 0o700);
        await this._dir.set_attributes_async(info, Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, this._cancellable).catch(() => {});
    }

    async _makeDirectories(file) {
        try {
            await file.make_directory_async(GLib.PRIORITY_DEFAULT, this._cancellable);
        } catch (error) {
            if (error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                return;
            if (error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                await this._makeDirectories(file.get_parent());
                return this._makeDirectories(file);
            }
            throw error;
        }
    }
}
