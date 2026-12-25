import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';

import {ACK, ASK_COLOR, COMMAND, Decoder, encode, HELLO, parseColor, SONY_UUID} from './sonyProtocol.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async', 'read_bytes_finish');
Gio._promisify(Gio.OutputStream.prototype, 'write_bytes_async', 'write_bytes_finish');

const PATH = '/com/vasjan/notchbar/sony';
const PROFILE = `<node><interface name="org.bluez.Profile1">
  <method name="Release"/>
  <method name="NewConnection"><arg type="o" direction="in"/><arg type="h" direction="in"/><arg type="a{sv}" direction="in"/></method>
  <method name="RequestDisconnection"><arg type="o" direction="in"/></method>
</interface></node>`;

const bluez = (path, iface, method, args, cancellable) => Gio.DBus.system.call('org.bluez', path, iface, method,
    args, null, Gio.DBusCallFlags.NONE, -1, cancellable);

// Has the conversation, on a connection that is open.
async function converse(fd, cancellable) {
    const input = new GioUnix.InputStream({fd, close_fd: false});
    const output = new GioUnix.OutputStream({fd, close_fd: false});
    const send = bytes => output.write_bytes_async(new GLib.Bytes(bytes), GLib.PRIORITY_DEFAULT, cancellable);
    const decoder = new Decoder();
    const questions = [HELLO, ASK_COLOR];
    await send(encode(COMMAND, 0, questions.shift()));
    for (;;) {
        // eslint-disable-next-line no-await-in-loop
        const bytes = await input.read_bytes_async(512, GLib.PRIORITY_DEFAULT, cancellable);
        if (!bytes.get_size())
            return null;
        for (const {type, sequence, payload} of decoder.push(bytes.toArray())) {
            if (type === ACK) {
                // It has heard the last question, and tells the number for the next.
                if (questions.length)
                    await send(encode(COMMAND, sequence, questions.shift())); // eslint-disable-line no-await-in-loop
                continue;
            }
            await send(encode(ACK, 1 - sequence)); // eslint-disable-line no-await-in-loop
            const color = parseColor(payload);
            if (color !== undefined)
                return color;
        }
    }
}

let busy = false;

/**
 * Asks connected Sony headphones for their colour, on the channel that Sony's app uses, and closes it.
 * Null when they do not say. BlueZ opens the channel, and hands it to an object on the bus.
 */
export async function askSonyColor(devicePath, cancellable) {
    // There is one such object.
    if (busy)
        return null;
    busy = true;
    let fd = -1;
    let registered = false;
    let arrived;
    const connection = new Promise(resolve => {
        arrived = resolve;
    });
    const stop = cancellable.connect(() => arrived());
    const exported = Gio.DBusExportedObject.wrapJSObject(PROFILE, {
        Release() {},
        RequestDisconnection() {},
        NewConnectionAsync([path, index], invocation) {
            if (path === devicePath && fd < 0)
                fd = invocation.get_message().get_unix_fd_list().get(index);
            invocation.return_value(null);
            arrived();
        },
    });
    try {
        exported.export(Gio.DBus.system, PATH);
        await bluez('/org/bluez', 'org.bluez.ProfileManager1', 'RegisterProfile', new GLib.Variant('(osa{sv})', [
            PATH, SONY_UUID, {
                Name: new GLib.Variant('s', 'Notchbar'),
                Role: new GLib.Variant('s', 'client'),
                AutoConnect: new GLib.Variant('b', false),
            }]), cancellable);
        registered = true;
        await bluez(devicePath, 'org.bluez.Device1', 'ConnectProfile', new GLib.Variant('(s)', [SONY_UUID]), cancellable);
        await connection;
        return fd < 0 ? null : await converse(fd, cancellable);
    } finally {
        if (!cancellable.is_cancelled())
            cancellable.disconnect(stop);
        if (fd >= 0)
            GLib.close(fd);
        // Also closes the channel, and only that.
        if (registered) {
            bluez('/org/bluez', 'org.bluez.ProfileManager1', 'UnregisterProfile',
                new GLib.Variant('(o)', [PATH]), null).catch(() => {});
        }
        exported.unexport();
        busy = false;
    }
}
