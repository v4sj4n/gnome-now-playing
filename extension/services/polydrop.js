import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');
Gio._promisify(Gio.DBusProxy.prototype, 'call', 'call_finish');
Gio._promisify(Gio.DBusProxy.prototype, 'init_async', 'init_finish');

const NAME = 'io.github.v4sj4n.PolyDrop';
const PATH = '/io/github/v4sj4n/PolyDrop';
const INTERFACE = 'io.github.v4sj4n.PolyDrop1';
const OVER = ['completed', 'declined', 'expired', 'cancelled', 'failed'];

/**
 * Sends files to nearby devices with PolyDrop, when that is installed. It only searches between
 * start() and stop(). Emits 'changed' when the devices, a transfer or its presence do, and
 * 'finished' with a transfer that was sent from here.
 */
export class PolyDrop extends EventEmitter {
    constructor() {
        super();
        this._cancellable = new Gio.Cancellable();
        this._activatable = false;
        this._searching = false;
        // By device, the last transfer that was sent to it from here.
        this._sent = new Map();
    }

    destroy() {
        this.stop();
        this._cancellable.cancel();
        this._proxy?.disconnectObject(this);
        this._proxy = null;
        this.disconnectAll();
    }

    get available() {
        return this._activatable || !!this._proxy?.g_name_owner;
    }

    /** Each is {id, name, type, protocol, problem?}. */
    get devices() {
        return this._proxy?.get_cached_property('Devices')?.recursiveUnpack() ?? [];
    }

    transferTo(deviceId) {
        return this._sent.get(deviceId) ?? null;
    }

    /** Looks whether PolyDrop is there, without starting it. */
    async refresh() {
        if (!this._proxy) {
            const proxy = new Gio.DBusProxy({
                g_connection: Gio.DBus.session,
                g_name: NAME,
                g_object_path: PATH,
                g_interface_name: INTERFACE,
                g_flags: Gio.DBusProxyFlags.DO_NOT_AUTO_START_AT_CONSTRUCTION,
            });
            this._proxy = proxy;
            await proxy.init_async(GLib.PRIORITY_DEFAULT, this._cancellable);
            if (this._cancellable.is_cancelled())
                return;
            proxy.connectObject(
                'g-properties-changed', () => this._syncTransfers(),
                'g-signal', (_proxy, _sender, signal, parameters) => this._onSignal(signal, parameters),
                'notify::g-name-owner', () => this._onOwnerChanged(),
                this);
        }
        const reply = await Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'ListActivatableNames', null, null,
            Gio.DBusCallFlags.NONE, -1, this._cancellable);
        this._activatable = reply.recursiveUnpack()[0].includes(NAME);
        this.emit('changed');
    }

    /** Searches for devices; throws when PolyDrop cannot. */
    async start() {
        this._searching = true;
        await this._call('StartDiscovery', '(s)', ['quickshare']);
        // Refused unless this computer is shown on AirDrop, which is up to PolyDrop.
        await this._call('StartDiscovery', '(s)', ['airdrop']).catch(() => {});
        // Closed again while it was starting.
        if (!this._searching)
            this._stopSearch();
    }

    stop() {
        if (!this._searching)
            return;
        this._searching = false;
        this._stopSearch();
    }

    async send(device, paths) {
        const [id] = await this._call('SendFiles', '(sas)', [device.id, paths]);
        this._sent.set(device.id, {id, device: device.name, state: 'waiting', size: 0, done: 0});
        this._syncTransfers();
    }

    _stopSearch() {
        if (!this._proxy?.g_name_owner)
            return;
        for (const protocol of ['quickshare', 'airdrop'])
            this._call('StopDiscovery', '(s)', [protocol], null).catch(() => {});
    }

    async _call(method, signature, args, cancellable = this._cancellable) {
        try {
            const reply = await this._proxy.call(method, new GLib.Variant(signature, args),
                Gio.DBusCallFlags.NONE, -1, cancellable);
            return reply.recursiveUnpack();
        } catch (error) {
            // Its own errors are sentences for people, after the name of the error.
            Gio.DBusError.strip_remote_error(error);
            throw error;
        }
    }

    _onOwnerChanged() {
        if (this._proxy.g_name_owner) {
            // It forgot the search when it stopped.
            if (this._searching)
                this.start().catch(() => {});
        } else {
            this._sent.clear();
        }
        this.emit('changed');
    }

    _onSignal(signal, parameters) {
        if (signal === 'TransferProgress') {
            const [id, done, size] = parameters.recursiveUnpack();
            this._update(id, {done, size, state: 'transferring'});
        } else if (signal === 'TransferFinished') {
            const [id, state, hint] = parameters.recursiveUnpack();
            this._update(id, {state, hint});
        }
    }

    _syncTransfers() {
        const transfers = this._proxy.get_cached_property('Transfers')?.recursiveUnpack() ?? [];
        for (const {id, state, size, done, code, hint} of transfers)
            this._update(id, {state, size, done, code, hint}, false);
        this.emit('changed');
    }

    _update(id, values, emit = true) {
        const transfer = [...this._sent.values()].find(candidate => candidate.id === id);
        if (!transfer || OVER.includes(transfer.state))
            return;
        // The property is only sent when the state changes, so it can be behind the progress.
        Object.assign(transfer, values, {done: Math.max(transfer.done, values.done ?? 0)});
        if (OVER.includes(transfer.state))
            this.emit('finished', transfer);
        if (emit)
            this.emit('changed');
    }
}
