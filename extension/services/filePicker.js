import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');

const PORTAL = 'org.freedesktop.portal.Desktop';
const REQUEST = 'org.freedesktop.portal.Request';

/**
 * Asks for files, or for one folder, with the file chooser of the desktop portal. Resolves to
 * their URIs, which are none when it is closed without a choice or cancelled.
 */
export async function pickFiles(title, {folder = false}, cancellable) {
    const bus = Gio.DBus.session;
    const token = `notchbar_${GLib.random_int()}`;
    const sender = bus.get_unique_name().slice(1).replaceAll('.', '_');
    const path = `/org/freedesktop/portal/desktop/request/${sender}/${token}`;
    let subscription = 0;
    let cancelId = 0;
    // Before the call, so that an answer cannot come too early.
    const answer = new Promise(resolve => {
        subscription = bus.signal_subscribe(PORTAL, REQUEST, 'Response', path, null,
            Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _iface, _signal, parameters) => {
                const [response, results] = parameters.recursiveUnpack();
                resolve(response === 0 ? results.uris ?? [] : []);
            });
        cancelId = cancellable.connect(() => {
            bus.call(PORTAL, path, REQUEST, 'Close', null, null,
                Gio.DBusCallFlags.NONE, -1, null).catch(() => {});
            resolve([]);
        });
    });
    try {
        await bus.call(PORTAL, '/org/freedesktop/portal/desktop', 'org.freedesktop.portal.FileChooser', 'OpenFile',
            new GLib.Variant('(ssa{sv})', ['', title, {
                handle_token: new GLib.Variant('s', token),
                directory: new GLib.Variant('b', folder),
                multiple: new GLib.Variant('b', !folder),
            }]), null, Gio.DBusCallFlags.NONE, -1, cancellable);
        return await answer;
    } finally {
        bus.signal_unsubscribe(subscription);
        cancellable.disconnect(cancelId);
    }
}
