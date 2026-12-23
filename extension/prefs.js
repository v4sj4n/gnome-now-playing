import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class NowPlayingPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const bar = new Adw.PreferencesGroup({title: 'Top Bar'});
        for (const [key, title, subtitle] of [
            ['wrap-notch', 'Wrap around the notch', 'When off, the song looks the same on every screen'],
            ['show-title', 'Show the song title', 'Around the notch, it appears below the bar when you hover over the song'],
            ['hover-expand', 'Auto-expand on hover', 'Expand the player panel when hovering over the indicator'],
            ['date-on-left', 'Move date to the left', 'Place the system date and clock on the left side of the top bar'],
            ['hide-activities', 'Hide Activities button', 'Hide the top-left workspace dots so the date and time move all the way left'],
        ]) {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            bar.add(row);
        }

        const page = new Adw.PreferencesPage();
        page.add(bar);
        window.add(page);
    }
}
