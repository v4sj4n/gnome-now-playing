import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {describeDevice, findProfile, parseProfile, pickColor} from './deviceProfile.js';
import {askSonyColor} from './sonyColor.js';
import {SONY_UUID} from './sonyProtocol.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');
Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');

const DEVICE = 'org.bluez.Device1';
// Some drop out and come back while they connect.
const REPEAT_US = 8_000_000;
// A device that is seen for the first time has this long to tell its colour.
const COLOR_TIMEOUT_MS = 3000;
const MAX_FILES = 200;
// Prune seen-device entries older than this to keep the maps bounded.
const STALE_US = 24 * 60 * 60 * 1e6;
const PRUNE_THRESHOLD = 50;

/**
 * Tells when a Bluetooth device connects or disconnects whose looks are in
 * ~/.local/share/notchbar/devices. Emits 'connected' and 'disconnected' with what DeviceGreeting
 * takes. The colour comes from the device when it connects and can tell, and is remembered in the
 * settings.
 */
export class BluetoothDevices extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._cancellable = new Gio.Cancellable();
        this._greeted = new Map();
        this._departed = new Map();
        this._folder = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_data_dir(), 'notchbar', 'devices']));
        // Only changes are announced, so what is connected already stays quiet.
        this._signal = Gio.DBus.system.signal_subscribe('org.bluez', 'org.freedesktop.DBus.Properties',
            'PropertiesChanged', null, DEVICE, Gio.DBusSignalFlags.NONE, (_bus, _sender, path, _iface, _name, args) => {
                const connected = args.get_child_value(1).lookup_value('Connected', null);
                if (!connected)
                    return;
                this._onChanged(path, connected.get_boolean()).catch(error => this._report(error));
            });
    }

    destroy() {
        this._cancellable.cancel();
        Gio.DBus.system.signal_unsubscribe(this._signal);
        this.disconnectAll();
    }

    _report(error) {
        if (!this._cancellable.is_cancelled())
            logError(error, 'Notchbar: Bluetooth device');
    }

    async _onChanged(path, connected) {
        const seen = connected ? this._greeted : this._departed;
        const now = GLib.get_monotonic_time();

        // Prune stale entries when the map grows large.
        if (seen.size > PRUNE_THRESHOLD) {
            for (const [p, timestamp] of seen) {
                if (now - timestamp > STALE_US)
                    seen.delete(p);
            }
        }

        if (now - (seen.get(path) ?? -Infinity) < REPEAT_US)
            return;
        seen.set(path, now);

        const [profiles, reply] = await Promise.all([
            this._loadProfiles(),
            Gio.DBus.system.call('org.bluez', path, 'org.freedesktop.DBus.Properties', 'GetAll',
                new GLib.Variant('(s)', [DEVICE]), null, Gio.DBusCallFlags.NONE, -1, this._cancellable),
        ]);
        const [{Name: name, Alias: alias, Address: address, UUIDs: uuids}] = reply.recursiveUnpack();
        // The user may have renamed it.
        const profile = findProfile(profiles, name ?? '') ?? findProfile(profiles, alias ?? '');
        if (!profile)
            return;

        // Only ask a live device for its colour; disconnecting devices use the remembered one.
        const reported = connected
            ? await this._color(profile, path, address, uuids ?? [])
            : this._settings.get_value('device-colors').deepUnpack()[address];
        const color = pickColor(profile, reported);
        if (this._cancellable.is_cancelled())
            return;
        const {layers, poses} = describeDevice(profile, color);
        const pictures = this._folder.get_child(profile.folder).get_child(color);
        this.emit(connected ? 'connected' : 'disconnected', {
            id: `${address}-${color}`,
            name: alias ?? name,
            layers: layers.map(layer => ({...layer, file: pictures.get_child(`${layer.name}.png`)})),
            poses,
        });
    }

    async _color(profile, path, address, uuids) {
        const known = this._settings.get_value('device-colors').deepUnpack();
        if (known[address] || Object.keys(profile.colors).length < 2 || !uuids.includes(SONY_UUID))
            return known[address];

        const cancellable = new Gio.Cancellable();
        const chained = this._cancellable.connect(() => cancellable.cancel());
        const timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, COLOR_TIMEOUT_MS, () => {
            cancellable.cancel();
            return GLib.SOURCE_CONTINUE;
        });
        try {
            const color = await askSonyColor(path, cancellable);
            if (color && !this._cancellable.is_cancelled()) {
                this._settings.set_value('device-colors', new GLib.Variant('a{ss}',
                    {...this._settings.get_value('device-colors').deepUnpack(), [address]: color}));
            }
            return color;
        } catch (error) {
            if (!this._cancellable.is_cancelled())
                console.debug(`Notchbar: no colour from the headphones: ${error.message}`);
            return null;
        } finally {
            GLib.source_remove(timeout);
            if (!this._cancellable.is_cancelled())
                this._cancellable.disconnect(chained);
        }
    }

    // Read every time, so that a new folder works at once.
    async _loadProfiles() {
        let infos;
        try {
            const files = await this._folder.enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT, this._cancellable);
            infos = await files.next_files_async(MAX_FILES, GLib.PRIORITY_DEFAULT, this._cancellable);
        } catch (error) {
            if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                return [];
            throw error;
        }
        const profiles = await Promise.all(infos.map(async info => {
            const folder = info.get_name();
            try {
                const [bytes] = await this._folder.get_child(folder).get_child('device.json')
                    .load_contents_async(this._cancellable);
                return {...parseProfile(new TextDecoder().decode(bytes)), folder};
            } catch (error) {
                if (!this._cancellable.is_cancelled())
                    console.warn(`Notchbar: devices/${folder}/device.json: ${error.message}`);
                return null;
            }
        }));
        return profiles.filter(profile => profile);
    }
}
