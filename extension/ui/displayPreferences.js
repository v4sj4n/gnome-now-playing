import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {DISPLAY_MODES, displayMode, setDisplayMode} from '../services/displayMode.js';
import {VEME_ALL_DISPLAYS_KEY, loadVemeSettings} from '../services/veme.js';

// In the order of DISPLAY_MODES.
const POSITIONS = [
    ['Automatic', 'Center on a display with a camera notch, right on any other'],
    ['Center', 'Around the camera, or in a simulated notch'],
    ['Right', 'A compact button beside the app indicators'],
];

/** An accordion with one row per monitor, each with its own position for the dropdown panel. */
export function displayPreferences(window, settings) {
    const group = new Adw.PreferencesGroup({title: 'Displays'});
    const monitors = Gdk.Display.get_default().get_monitors();
    const veme = loadVemeSettings();
    const overrides = () => settings.get_value('monitor-views').recursiveUnpack();
    let rows = [];

    const describe = () => {
        group.description = veme?.get_boolean(VEME_ALL_DISPLAYS_KEY)
            ? 'Choose where the dropdown opens on each display'
            : 'For extra displays, enable “Show on all displays” in Veme';
    };

    const makeRow = (connector, name) => {
        const expander = new Adw.ExpanderRow({title: name, use_markup: false});
        const position = new Adw.ComboRow({
            title: 'Dropdown position',
            model: Gtk.StringList.new(POSITIONS.map(([label]) => label)),
        });
        expander.add_row(position);

        const sync = () => {
            const index = DISPLAY_MODES.indexOf(displayMode(overrides(), connector));
            position.selected = index;
            const [label, subtitle] = POSITIONS[index];
            position.subtitle = subtitle;
            expander.subtitle = `${connector} · ${label}`;
        };
        sync();
        position.connect('notify::selected', () => {
            const mode = DISPLAY_MODES[position.selected];
            if (!mode || mode === displayMode(overrides(), connector))
                return;
            settings.set_value('monitor-views',
                new GLib.Variant('a{ss}', setDisplayMode(overrides(), connector, mode)));
        });
        expander.connect('notify::expanded', () => {
            if (!expander.expanded)
                return;
            for (const other of rows) {
                if (other.expander !== expander)
                    other.expander.expanded = false;
            }
        });
        return {connector, expander, sync};
    };

    const refresh = () => {
        const open = rows.find(({expander}) => expander.expanded)?.connector;
        for (const {expander} of rows)
            group.remove(expander);
        rows = [];
        for (let i = 0; i < monitors.get_n_items(); i++) {
            const item = monitors.get_item(i);
            const connector = item.get_connector();
            if (connector)
                rows.push(makeRow(connector, item.get_description() || item.get_model() || connector));
        }
        for (const {connector, expander} of rows) {
            group.add(expander);
            expander.expanded = connector === open;
        }
    };

    describe();
    refresh();
    const vemeId = veme?.connect(`changed::${VEME_ALL_DISPLAYS_KEY}`, describe);
    const monitorId = monitors.connect('items-changed', refresh);
    const settingsId = settings.connect('changed::monitor-views', () => rows.forEach(row => row.sync()));
    window.connect('close-request', () => {
        monitors.disconnect(monitorId);
        settings.disconnect(settingsId);
        if (vemeId)
            veme.disconnect(vemeId);
        return false;
    });
    return group;
}
