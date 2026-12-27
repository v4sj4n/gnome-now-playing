import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {newlyConnected, newlyDisconnected, parseControllers, SIDES} from './joyconSettings.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.SocketClient.prototype, 'connect_async', 'connect_finish');
Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish');

const SETTLE_MS = 50;
const ANSWER_TIMEOUT_MS = 1000;
// While at least one Joy-Con is connected, check once per interval for disconnects.
const WATCH_MS = 500;

/**
 * Tells when a Switch 2 Joy-Con connects or disconnects through the joy2con driver
 * (https://github.com/jacc/joy2con). Emits 'connected' with the sides that just did and all connected
 * sides, and 'disconnected' with the sides that just left and the sides that remain connected.
 *
 * The driver has a socket, but sends its whole state there 60 times a second. It saves its settings
 * whenever a Joy-Con has connected, so connects watch that file and read the socket once. While any
 * Joy-Con is connected, the socket is sampled twice a second to notice disconnects.
 */
export class JoyCons extends EventEmitter {
    constructor() {
        super();
        this._cancellable = new Gio.Cancellable();
        this._file = Gio.File.new_for_path(
            GLib.build_filenamev([GLib.get_user_config_dir(), 'joy2con', 'config.json']));
        this._known = null;
        this._connected = [];
        this._generation = 0;
        this._watchId = 0;
        this._readId = 0;
        this._polling = false;
        this._monitor = this._file.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connectObject('changed', () => this._queueRead(), this);
        this._read().catch(logError);
    }

    destroy() {
        this._cancellable.cancel();
        this._monitor.disconnectObject(this);
        this._monitor.cancel();
        if (this._readId)
            GLib.source_remove(this._readId);
        if (this._watchId)
            GLib.source_remove(this._watchId);
        this._readId = 0;
        this._watchId = 0;
        this.disconnectAll();
    }

    // Replacing a file is several changes.
    _queueRead() {
        if (this._readId)
            return;
        this._readId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
            this._readId = 0;
            this._read().catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncWatch() {
        if (this._watchId) {
            GLib.source_remove(this._watchId);
            this._watchId = 0;
        }
        if (!this._connected.length || this._cancellable.is_cancelled())
            return;
        this._watchId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WATCH_MS, () => {
            this._watchId = 0;
            this._poll().catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }

    async _read() {
        let text = '';
        try {
            const [bytes] = await this._file.load_contents_async(this._cancellable);
            text = new TextDecoder().decode(bytes);
        } catch (error) {
            if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            // Without the driver there is no file.
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                throw error;
        }
        const before = this._known;
        this._known = parseControllers(text);
        // Seed live connections on startup so already-connected Joy-Cons can still animate out later.
        if (!before) {
            const live = await this._connectedSides();
            if (this._cancellable.is_cancelled())
                return;
            if (live) {
                this._generation++;
                this._connected = live;
                this._syncWatch();
            }
            return;
        }
        const arrived = newlyConnected(before, this._known);
        if (!arrived.length)
            return;

        const live = await this._connectedSides();
        if (this._cancellable.is_cancelled())
            return;
        const connected = SIDES.filter(side => arrived.includes(side) || (live ?? this._connected).includes(side));
        this._generation++;
        this._connected = connected;
        this._syncWatch();
        this.emit('connected', arrived, connected);
    }

    async _poll() {
        if (this._polling || !this._connected.length || this._cancellable.is_cancelled())
            return;
        this._polling = true;
        const generation = this._generation;
        const before = this._connected;
        try {
            const live = await this._connectedSides();
            if (this._cancellable.is_cancelled() || generation !== this._generation || !live)
                return;
            const removed = newlyDisconnected(before, live);
            if (!removed.length)
                return;
            const kept = before.filter(side => !removed.includes(side));
            this._connected = kept;
            this.emit('disconnected', removed, kept);
        } finally {
            this._polling = false;
            this._syncWatch();
        }
    }

    // The sides that the driver is connected to, [] when it is stopped, or null when it did not answer.
    async _connectedSides() {
        let sides = null;
        const cancellable = new Gio.Cancellable();
        const chained = this._cancellable.connect(() => cancellable.cancel());
        const timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ANSWER_TIMEOUT_MS, () => {
            cancellable.cancel();
            return GLib.SOURCE_CONTINUE;
        });
        let connection = null;
        try {
            const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'joy2con.sock']);
            connection = await new Gio.SocketClient().connect_async(
                Gio.UnixSocketAddress.new(path), cancellable);
            const lines = new Gio.DataInputStream({base_stream: connection.get_input_stream()});
            for (;;) {
                // eslint-disable-next-line no-await-in-loop
                const [line] = await lines.read_line_async(GLib.PRIORITY_DEFAULT, cancellable);
                if (line === null)
                    break;
                // The log comes first.
                const {state} = JSON.parse(new TextDecoder().decode(line));
                if (!state)
                    continue;
                sides = SIDES.filter(side => state.joycons?.[side]);
                break;
            }
        } catch (error) {
            if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ||
                error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CONNECTION_REFUSED)) {
                sides = [];
            } else if (!this._cancellable.is_cancelled()) {
                console.debug(`Notchbar: no answer from joy2con: ${error.message}`);
            }
        } finally {
            GLib.source_remove(timeout);
            if (!this._cancellable.is_cancelled())
                this._cancellable.disconnect(chained);
            connection?.close_async(GLib.PRIORITY_DEFAULT, null, null);
        }
        return sides;
    }
}
