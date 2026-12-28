import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {button, SECONDARY_OPACITY, sensitive} from './controls.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

/** GNOME Weather, or null if it is not installed. */
export const weatherApp = () => Shell.AppSystem.get_default().lookup_app('org.gnome.Weather.desktop');

/** A compact current-conditions button, independent of the top bar weather switch. */
export function dashboardWeather({weather, panel}) {
    const row = new St.BoxLayout({style_class: 'np-row-line'});
    const icon = new St.Icon({style_class: 'np-forecast-icon np-accent', y_align: CENTER});
    const temp = new St.Label({style_class: 'np-dashboard-title np-numeric', y_align: CENTER});
    const details = new St.BoxLayout({orientation: VERTICAL, y_align: CENTER});
    const city = new St.Label({style_class: 'np-heading'});
    const condition = new St.Label({style_class: 'np-secondary', opacity: SECONDARY_OPACITY});
    for (const label of [city, condition]) {
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        details.add_child(label);
    }
    row.add_child(icon);
    row.add_child(temp);
    row.add_child(details);
    const app = weatherApp();
    const actor = button('Weather', () => {
        if (app) {
            panel.closeMenu();
            app.activate();
        } else if (weather.current) {
            panel.setTab('utilities');
        } else {
            weather.refresh().catch(logError);
        }
    }, 'np-link np-forecast', row);
    const sync = () => {
        const {current, status} = weather;
        const setup = status === 'unconfigured' && !!app;
        const messages = {
            loading: 'Updating weather…',
            unconfigured: setup ? 'Set up weather' : 'No weather location',
            unavailable: 'Weather unavailable',
            offline: 'Weather offline',
        };
        icon.icon_name = current?.icon || 'weather-few-clouds-symbolic';
        temp.visible = !!current;
        temp.text = current?.temp ?? '';
        city.text = current?.location || (current ? 'Weather' : messages[status]);
        condition.text = current?.condition || '';
        condition.visible = !!condition.text;
        actor.accessible_name = ['Weather', city.text, temp.text, condition.text].filter(Boolean).join(', ');
        sensitive(actor, !!current || setup || status === 'offline');
    };
    weather.connectObject('updated', sync, actor);
    sync();
    return actor;
}
