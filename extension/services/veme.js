import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const VEME_UUID = 'veme@v4sj4n';
export const VEME_SCHEMA_ID = 'org.gnome.shell.extensions.veme';
export const VEME_ALL_DISPLAYS_KEY = 'all-displays';

function findVemeSchema(schemaDir) {
    const candidates = [];
    if (schemaDir)
        candidates.push(schemaDir);
    candidates.push(GLib.build_filenamev([
        GLib.get_user_data_dir(), 'gnome-shell', 'extensions', VEME_UUID, 'schemas',
    ]));

    for (const dir of candidates) {
        if (!GLib.file_test(GLib.build_filenamev([dir, 'gschemas.compiled']), GLib.FileTest.EXISTS))
            continue;
        try {
            const source = Gio.SettingsSchemaSource.new_from_directory(
                dir, Gio.SettingsSchemaSource.get_default(), false);
            const schema = source.lookup(VEME_SCHEMA_ID, true);
            if (schema)
                return schema;
        } catch {
            // Try the next candidate or the default source.
        }
    }

    return Gio.SettingsSchemaSource.get_default()?.lookup(VEME_SCHEMA_ID, true) ?? null;
}

/**
 * Loads Veme's Gio.Settings when its schema is installed and exposes `all-displays`.
 * Returns null if Veme is not installed or lacks the setting.
 */
export function loadVemeSettings(schemaDir = null) {
    const schema = findVemeSchema(schemaDir);
    if (!schema?.has_key(VEME_ALL_DISPLAYS_KEY))
        return null;
    try {
        return new Gio.Settings({settings_schema: schema});
    } catch {
        return null;
    }
}
