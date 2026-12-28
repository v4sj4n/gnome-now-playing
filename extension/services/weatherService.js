import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

const WEATHER_SCHEMA = 'org.gnome.Weather';
const DEFAULT_REFRESH_MINUTES = 30;
const RETRY_SECONDS = 60;

// Unwraps the 'v' layers GSettings puts around stored variants.
function unbox(variant) {
    while (variant.get_type_string() === 'v' && typeof variant.get_variant === 'function')
        variant = variant.get_variant();
    return variant;
}

/**
 * Current conditions from libgweather, following the locations configured in GNOME
 * Weather and falling back to the weather-fallback-location setting. Emits 'updated'
 * with {temp, condition, location, icon}, or null when no location is configured or the
 * GWeather-4.0 typelib is missing (it is imported dynamically, so the extension still
 * loads without it). All network work happens inside GWeather's own async update.
 */
export class WeatherService extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this.current = null;
        this.status = 'loading';
        this._weather = this._weatherSettings();
        this._gweather = null;
        this._info = null;
        this._updatedId = 0;
        this._timerId = 0;
        this._cancellable = new Gio.Cancellable();
        const reload = () => {
            this._setCurrent(null, 'loading');
            this.refresh().catch(logError);
        };
        this._weather?.connectObject('changed::locations', reload, this);
        settings.connectObject('changed::weather-fallback-location', reload,
            'changed::weather-refresh-minutes', () => this.refresh().catch(logError), this);
        this.refresh().catch(logError);
    }

    destroy() {
        this._weather?.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._cancellable.cancel();
        this._clearTimer();
        this._dropInfo();
        this.disconnectAll();
    }

    /** Re-reads the configuration and refreshes now. */
    async refresh() {
        this._clearTimer();
        this._dropInfo();
        if (this._cancellable.is_cancelled())
            return;
        try {
            this._gweather ??= (await import('gi://GWeather?version=4.0')).default;
        } catch {
            console.warn('Notchbar: GWeather-4.0 typelib not found, weather unavailable');
            this._setCurrent(null, 'unavailable');
            return;
        }
        if (this._cancellable.is_cancelled())
            return;
        const location = this._location();
        if (!location) {
            this._setCurrent(null, 'unconfigured');
            return;
        }
        const info = this._gweather.Info.new(location);
        // GWeather refuses to update without an application id and a contact.
        info.set_application_id('org.gnome.Shell.Extensions.Notchbar');
        info.set_contact_info('now-playing@formalsnake.dev');
        this._info = info;
        this._updatedId = info.connect('updated', () => this._read());
        // Not ALL: that asks the weather service of the US instead of met.no, which then has nothing
        // for other places when their airport has no report.
        const {METAR, MET_NO} = this._gweather.Provider;
        info.set_enabled_providers(METAR | MET_NO);
        info.update();
        this._schedule((this._settings.get_uint('weather-refresh-minutes') || DEFAULT_REFRESH_MINUTES) * 60);
    }

    _schedule(seconds) {
        this._clearTimer();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timerId = 0;
            this.refresh().catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }

    _location() {
        const GWeather = this._gweather;
        const weather = this._weather;
        if (weather) {
            const world = GWeather.Location.get_world();
            const locations = weather.get_value('locations');
            for (let i = 0; i < locations.n_children(); i++) {
                try {
                    const location = world.deserialize(unbox(locations.get_child_value(i)));
                    if (location)
                        return location;
                } catch {
                    // A stale entry must not hide the ones after it.
                }
            }
        }
        const [name, latitude, longitude] =
            this._settings.get_value('weather-fallback-location').recursiveUnpack();
        if (!name && !latitude && !longitude)
            return null;
        return GWeather.Location.new_detached(name || 'Custom', null, latitude, longitude);
    }

    _weatherSettings() {
        const source = Gio.SettingsSchemaSource.get_default();
        if (!source?.lookup(WEATHER_SCHEMA, true))
            return null;
        return new Gio.Settings({schema: WEATHER_SCHEMA});
    }

    _read() {
        const info = this._info;
        if (!info)
            return;
        if (!info.is_valid()) {
            // Offline or a failed request: the last reading stays until the next try.
            if (!this.current)
                this._setCurrent(null, 'offline');
            this._schedule(RETRY_SECONDS);
            return;
        }
        // In the unit that the locale or GNOME Weather asks for, without its letter.
        const temp = info.get_temp_summary().replace(/\s*°\s*[CF]?$/, '°');
        // Conditions are only things like rain; without any this is '-' and the sky says more.
        const conditions = info.get_conditions();
        const condition = conditions && conditions !== '-' ? conditions : info.get_sky();
        this._setCurrent({
            temp,
            condition: condition === '-' ? '' : condition,
            location: info.get_location_name() ?? '',
            icon: info.get_symbolic_icon_name(),
        });
    }

    _setCurrent(current, status = 'ready') {
        this.status = status;
        this.current = current;
        this.emit('updated', current);
    }

    _dropInfo() {
        if (!this._info)
            return;
        if (this._updatedId)
            this._info.disconnect(this._updatedId);
        this._updatedId = 0;
        this._info.abort();
        this._info = null;
    }

    _clearTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }
}
