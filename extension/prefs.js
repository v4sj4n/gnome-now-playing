import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {displayPreferences} from './ui/displayPreferences.js';

const PLAYER_COLORS = [
    ['theme', 'Theme', 'The seek bar and music bars use the accent color of the theme'],
    ['cover', 'Album cover', 'The seek bar and music bars use shades of the cover’s color'],
];
const SEEK_BAR_STYLES = [
    ['hills', 'Hills', 'Soft hills roll along the line while the music plays'],
    ['wave', 'Wave', 'The line itself is a wave while the music plays'],
    ['line', 'Plain', 'A straight line that does not move'],
    ['fingerprint', 'Fingerprint', 'Bars record how loud the song is as you hear it. Needs PipeWire’s tools'],
];
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost'];
const PRIORITY_OPTIONS = [
    ['ai', 'AI first', 'Active AI agents take priority over playing music'],
    ['waiting', 'AI when waiting', 'Music stays while AI works; AI surfaces when waiting for input'],
    ['music', 'Music first', 'Playing music takes priority over AI agents'],
];

// Parse a comma-separated list of positive whole minutes.
// Returns null when any token is invalid.
function parsePresets(text) {
    const tokens = text.split(',')
        .map(t => t.trim())
        .filter(t => t.length > 0);
    if (tokens.length === 0)
        return null;
    const values = tokens.map(t => Number(t));
    if (values.some(v => !Number.isInteger(v) || v <= 0))
        return null;
    return values;
}

// Only http(s) URLs whose host is 127.0.0.1 or localhost are accepted.
function isLoopbackEndpoint(text) {
    let uri;
    try {
        uri = GLib.Uri.parse(text, GLib.UriFlags.NONE);
    } catch (e) {
        return false;
    }
    const scheme = uri.get_scheme();
    if (scheme !== 'http' && scheme !== 'https')
        return false;
    return LOOPBACK_HOSTS.includes(uri.get_host());
}

export default class NotchbarPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const switches = (title, rows) => {
            const group = new Adw.PreferencesGroup({title});
            for (const [key, label, subtitle] of rows) {
                const row = new Adw.SwitchRow({title: label, subtitle});
                settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
                group.add(row);
            }
            return group;
        };
        const bar = switches('Top bar', [
            ['show-title', 'Show the song title', 'Show the title beside the cover or below the notch on hover'],
            ['open-dashboard', 'Open on the dashboard', 'Turn off to open the tab for the current top bar activity'],
            ['hover-expand', 'Auto-expand on hover', 'Expand the panel when hovering over the indicator'],
            ['weather-in-bar', 'Weather beside the clock', 'Show the current conditions and temperature'],
            ['date-on-left', 'Move the clock to the left', 'A simulated notch always keeps the center clear'],
            ['hide-activities', 'Hide Activities', 'Hide the workspace dots in the top bar'],
        ]);
        const animations = switches('Animations', [
            ['animated-covers', 'Animated covers', 'Sends the artist and album to Apple Music to find a moving cover. Needs ffmpeg'],
            ['joycon-greeting', 'Joy-Con animation', 'Show Switch 2 Joy-Cons under the bar when they connect. Needs the joy2con driver'],
            ['device-greeting', 'Bluetooth device animation', 'Show headphones, speakers and keyboards under the bar when they connect. Needs pictures of them, see the README'],
        ]);

        const choice = (key, title, options) => {
            const keys = options.map(([value]) => value);
            const row = new Adw.ComboRow({title, model: Gtk.StringList.new(options.map(([, label]) => label))});
            const sync = () => {
                const index = Math.max(0, keys.indexOf(settings.get_string(key)));
                row.selected = index;
                row.subtitle = options[index][2];
            };
            sync();
            row.connect('notify::selected', () => {
                const value = keys[row.selected];
                if (value && settings.get_string(key) !== value)
                    settings.set_string(key, value);
            });
            settings.connect(`changed::${key}`, sync);
            return row;
        };
        bar.add(choice('pill-priority', 'Bar priority', PRIORITY_OPTIONS));
        bar.add(choice('player-colors', 'Player colors', PLAYER_COLORS));
        bar.add(choice('seek-bar-style', 'Seek bar', SEEK_BAR_STYLES));

        const makeSpinRow = (key, title, subtitle, lower, upper, pageIncrement = 10) => {
            const row = new Adw.SpinRow({
                title,
                subtitle,
                adjustment: new Gtk.Adjustment({
                    lower,
                    upper,
                    step_increment: 1,
                    page_increment: pageIncrement,
                    value: settings.get_uint(key),
                }),
            });
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            return row;
        };

        const utilities = new Adw.PreferencesGroup({title: 'Utilities'});

        // Adw.EntryRow has no subtitle property; hints go in a dimmed label below.
        const makeHint = text => new Gtk.Label({
            label: text,
            wrap: true,
            xalign: 0,
            css_classes: ['dim-label'],
            margin_top: 4,
            margin_bottom: 8,
            margin_start: 12,
            margin_end: 12,
        });

        // 'ai' cannot be bound to a text property directly, so read/write
        // the variant manually as comma-separated minutes.
        const presetsRow = new Adw.EntryRow({
            title: 'Pomodoro presets',
            text: settings.get_value('pomodoro-presets').deep_unpack().join(','),
            show_apply_button: true,
        });
        const savePresets = () => {
            const values = parsePresets(presetsRow.get_text());
            if (values === null) {
                presetsRow.add_css_class('error');
                return;
            }
            presetsRow.remove_css_class('error');
            settings.set_value('pomodoro-presets', new GLib.Variant('ai', values));
        };
        presetsRow.connect('apply', savePresets);
        presetsRow.connect('entry-activated', savePresets);
        settings.connect('changed::pomodoro-presets', () => {
            presetsRow.set_text(
                settings.get_value('pomodoro-presets').deep_unpack().join(','));
            presetsRow.remove_css_class('error');
        });
        utilities.add(presetsRow);
        utilities.add(makeHint('Comma-separated timer lengths in minutes'));

        const soundRow = new Adw.SwitchRow({
            title: 'Pomodoro sound',
            subtitle: 'Play an alert sound when a timer completes',
        });
        settings.bind('pomodoro-sound-enabled', soundRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        utilities.add(soundRow);

        utilities.add(makeSpinRow('weather-refresh-minutes',
            'Weather refresh interval', 'Minutes between weather updates', 5, 120));
        utilities.add(makeSpinRow('clipboard-max-texts',
            'Clipboard max texts', 'Recent text entries kept in the clipboard history', 5, 50));
        utilities.add(makeSpinRow('clipboard-max-images',
            'Clipboard max images', 'Recent images kept in the clipboard history', 3, 20));

        const ai = new Adw.PreferencesGroup({title: 'AI Connectors'});

        const t3Row = new Adw.SwitchRow({
            title: 'T3 Code',
            subtitle: 'Show its running threads, read from its local database with sqlite3',
        });
        settings.bind('ai-t3code', t3Row, 'active', Gio.SettingsBindFlags.DEFAULT);
        ai.add(t3Row);

        const statusLabel = new Gtk.Label({
            label: 'Other agents are read from ~/.local/state/notchbar/agents/*.json',
            wrap: true,
            xalign: 0,
            selectable: true,
            css_classes: ['dim-label'],
            margin_top: 12,
            margin_bottom: 12,
            margin_start: 12,
            margin_end: 12,
        });
        ai.add(statusLabel);

        const endpointRow = new Adw.EntryRow({
            title: 'Add loopback endpoint',
            show_apply_button: true,
        });
        const addEndpoint = () => {
            const text = endpointRow.get_text().trim();
            if (!isLoopbackEndpoint(text)) {
                endpointRow.add_css_class('error');
                return;
            }
            endpointRow.remove_css_class('error');
            const endpoints = settings.get_strv('ai-agent-http-endpoints');
            if (!endpoints.includes(text)) {
                endpoints.push(text);
                settings.set_strv('ai-agent-http-endpoints', endpoints);
            }
            endpointRow.set_text('');
        };
        endpointRow.connect('apply', addEndpoint);
        endpointRow.connect('entry-activated', addEndpoint);
        ai.add(endpointRow);
        ai.add(makeHint('Only http(s) URLs on 127.0.0.1 or localhost are accepted'));

        // One removable row per configured endpoint, rebuilt on change.
        let endpointRows = [];
        const rebuildEndpoints = () => {
            for (const row of endpointRows)
                ai.remove(row);
            endpointRows = [];
            for (const endpoint of settings.get_strv('ai-agent-http-endpoints')) {
                const row = new Adw.ActionRow({title: endpoint});
                const removeButton = new Gtk.Button({
                    icon_name: 'list-remove-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                    tooltip_text: 'Remove endpoint',
                });
                removeButton.connect('clicked', () => {
                    settings.set_strv('ai-agent-http-endpoints',
                        settings.get_strv('ai-agent-http-endpoints')
                            .filter(e => e !== endpoint));
                });
                row.add_suffix(removeButton);
                ai.add(row);
                endpointRows.push(row);
            }
        };
        settings.connect('changed::ai-agent-http-endpoints', rebuildEndpoints);
        rebuildEndpoints();

        ai.add(makeSpinRow('ai-completed-ttl-seconds',
            'Keep finished sessions', 'Seconds before a completed session disappears', 60, 3600, 60));

        for (const [title, icon, groups] of [
            ['Panel', 'preferences-desktop-display-symbolic', [displayPreferences(window, settings), bar]],
            ['Utilities', 'applications-utilities-symbolic', [utilities, animations]],
            ['AI', 'starred-symbolic', [ai]],
        ]) {
            const page = new Adw.PreferencesPage({title, icon_name: icon});
            for (const group of groups)
                page.add(group);
            window.add(page);
        }
    }
}
