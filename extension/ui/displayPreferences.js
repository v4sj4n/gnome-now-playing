import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {DISPLAY_MODES, displayMode, setDisplayMode} from '../services/displayMode.js';
import {VEME_ALL_DISPLAYS_KEY, loadVemeSettings} from '../services/veme.js';

export function displayPreferences(window, settings) {
    const group = new Adw.PreferencesGroup({title: 'Displays'});
    const monitors = Gdk.Display.get_default().get_monitors();
    const monitor = new Adw.ComboRow({title: 'Monitor'});
    const view = new Adw.ComboRow({
        title: 'Top bar view',
        model: Gtk.StringList.new(['Automatic', 'Notch', 'AppIndicator']),
    });
    group.add(monitor);
    group.add(view);

    const veme = loadVemeSettings();
    const describe = () => {
        group.description = veme?.get_boolean(VEME_ALL_DISPLAYS_KEY)
            ? 'Choose a view for each display. Extra displays use Veme’s top bars.'
            : 'For extra displays, enable “Show on all displays” in Veme.';
    };
    describe();
    const vemeId = veme?.connect(`changed::${VEME_ALL_DISPLAYS_KEY}`, describe);

    let connectors = [];
    let updating = false;
    const overrides = () => settings.get_value('monitor-views').recursiveUnpack();
    const sync = () => {
        if (updating)
            return;
        const connector = connectors[monitor.selected];
        updating = true;
        view.sensitive = !!connector;
        view.selected = DISPLAY_MODES.indexOf(displayMode(overrides(), connector));
        view.subtitle = [
            'Use the default notch settings below',
            'Center the panel around a real or simulated notch',
            'Show a compact icon on the right side of the top bar',
        ][view.selected];
        updating = false;
    };
    const refresh = () => {
        const previous = connectors[monitor.selected];
        updating = true;
        connectors = [];
        const names = [];
        for (let i = 0; i < monitors.get_n_items(); i++) {
            const item = monitors.get_item(i);
            const connector = item.get_connector();
            if (!connector)
                continue;
            connectors.push(connector);
            const name = item.get_description() || item.get_model();
            names.push(name ? `${name} · ${connector}` : connector);
        }
        monitor.model = Gtk.StringList.new(names);
        monitor.selected = Math.max(0, connectors.indexOf(previous));
        updating = false;
        sync();
    };
    view.connect('notify::selected', () => {
        const connector = connectors[monitor.selected];
        if (updating || !connector)
            return;
        const next = setDisplayMode(overrides(), connector, DISPLAY_MODES[view.selected]);
        settings.set_value('monitor-views', new GLib.Variant('a{ss}', next));
    });
    monitor.connect('notify::selected', sync);
    const monitorId = monitors.connect('items-changed', refresh);
    const settingsId = settings.connect('changed::monitor-views', sync);
    window.connect('close-request', () => {
        monitors.disconnect(monitorId);
        settings.disconnect(settingsId);
        if (vemeId)
            veme.disconnect(vemeId);
        return false;
    });
    refresh();
    return group;
}
