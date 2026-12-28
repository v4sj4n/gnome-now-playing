import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const VEME_ACCENT = '#85ced1';

/** 'dark' or 'light' while Veme styles the Shell, else null. */
export function vemeStyle() {
    const path = Main.getThemeStylesheet()?.get_path() ?? '';
    if (!path.includes('/Veme/gnome-shell/'))
        return null;
    return path.endsWith('-light.css') ? 'light' : 'dark';
}

/** The one colour of the player as '#rrggbb': the theme's accent, or that of the cover. */
export function playerAccent(settings, artwork) {
    if (settings.get_string('player-colors') === 'cover')
        return artwork.accent;
    if (vemeStyle())
        return VEME_ACCENT;
    const [accent] = St.ThemeContext.get_for_stage(global.stage).get_accent_color();
    return `#${[accent.red, accent.green, accent.blue].map(c => c.toString(16).padStart(2, '0')).join('')}`;
}
