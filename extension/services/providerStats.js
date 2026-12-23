import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {parseProvider, sumUsage} from './t3code.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');

const DECODER = new TextDecoder();

/**
 * The AI providers set up in T3 Code with their limits and usage, from the status files that
 * it keeps up to date by itself. Reads only when asked to, and never signs in anywhere.
 * `list` holds {id, name, limits, usage}; 'updated' is emitted when it was read again.
 */
export class ProviderStats extends EventEmitter {
    constructor() {
        super();
        this.list = [];
        this._cancellable = new Gio.Cancellable();
        this._root = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_home_dir(), '.t3']));
        this._reading = false;
    }

    destroy() {
        this._cancellable.cancel();
        this.disconnectAll();
    }

    refresh() {
        if (this._reading)
            return;
        this._reading = true;
        this._read().catch(error => {
            if (!this._cancellable.is_cancelled())
                console.warn(`Notchbar: cannot read AI providers: ${error.message}`);
        }).finally(() => {
            this._reading = false;
        });
    }

    async _read() {
        const dir = this._root.get_child('caches');
        const [names, usage] = await Promise.all([
            this._listNames(dir),
            this._load(this._root.resolve_relative_path('userdata/usage-summary-cache-v1.json')),
        ]);
        const files = await Promise.all(names.filter(name => name.endsWith('.json')).sort()
            .map(name => this._load(dir.get_child(name))));
        if (this._cancellable.is_cancelled())
            return;
        const today = GLib.DateTime.new_now_local().format('%Y-%m-%d');
        const list = [];
        for (const json of files) {
            // One file in an unexpected form must not hide the other providers.
            try {
                const provider = parseProvider(json);
                if (provider)
                    list.push({...provider, usage: sumUsage(usage || '{}', provider.usageName, today)});
            } catch {}
        }
        this.list = list;
        this.emit('updated');
    }

    async _load(file) {
        try {
            const [contents] = await file.load_contents_async(this._cancellable);
            return DECODER.decode(contents);
        } catch {
            return '';
        }
    }

    async _listNames(dir) {
        try {
            const enumerator = await dir.enumerate_children_async(
                'standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, this._cancellable);
            const names = [];
            for (;;) {
                const infos = await enumerator.next_files_async(64, GLib.PRIORITY_DEFAULT, this._cancellable);
                if (!infos.length)
                    return names;
                names.push(...infos.map(info => info.get_name()));
            }
        } catch {
            return []; // No T3 Code here.
        }
    }
}
