import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {newlyConnected, parseControllers, SIDES} from './joyconSettings.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.SocketClient.prototype, 'connect_async', 'connect_finish');
Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish');

const SETTLE_MS = 50;
const ANSWER_TIMEOUT_MS = 1000;

/**
 * Tells when a Switch 2 Joy-Con connects through the joy2con driver
 * (https://github.com/jacc/joy2con). Emits 'connected' with the sides that just did, and all the sides
 * that are connected.
 *
 * The driver has a socket, but sends its whole state there 60 times a second. It also saves its
 * settings whenever a Joy-Con has connected, so that is what this waits for, and then it reads the
 * socket only once.
 */
export class JoyCons extends EventEmitter {
    constructor() {
        super();
        this._cancellable = new Gio.Cancellable();
        this._file = Gio.File.new_for_path(
            GLib.build_filenamev([GLib.get_user_config_dir(), 'joy2con', 'config.json']));
        this._known = null;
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
        this._readId = 0;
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
        // What was there at first has not just connected.
        if (!before)
            return;
        const arrived = newlyConnected(before, this._known);
        if (!arrived.length)
            return;

        const connected = await this._connectedSides();
        if (this._cancellable.is_cancelled())
            return;
        this.emit('connected', arrived, SIDES.filter(side => arrived.includes(side) || connected.includes(side)));
    }

    // The sides that the driver is connected to. None when it does not answer.
    async _connectedSides() {
        let sides = [];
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
            if (!this._cancellable.is_cancelled())
                console.debug(`Notchbar: no answer from joy2con: ${error.message}`);
        } finally {
            GLib.source_remove(timeout);
            if (!this._cancellable.is_cancelled())
                this._cancellable.disconnect(chained);
            connection?.close_async(GLib.PRIORITY_DEFAULT, null, null);
        }
        return sides;
    }
}
