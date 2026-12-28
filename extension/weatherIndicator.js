import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {clickable} from './ui/controls.js';
import {weatherApp} from './ui/weather.js';

/** The current weather beside the date. Opens GNOME Weather, or without it the calendar, through openCalendar. */
export const WeatherIndicator = GObject.registerClass(
class NotchbarWeather extends PanelMenu.Button {
    _init(settings, weather, openCalendar) {
        // No menu of its own.
        super._init(0.5, 'Weather', true);
        clickable(this);
        this._settings = settings;
        this._weather = weather;
        this._openCalendar = openCalendar;
        const box = new St.BoxLayout({style_class: 'np-bar-weather'});
        this._icon = new St.Icon({style_class: 'system-status-icon', y_align: Clutter.ActorAlign.CENTER});
        this._label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        box.add_child(this._icon);
        box.add_child(this._label);
        this.add_child(box);
        this.connect('button-press-event', () => this._activate());
        this.connect('touch-event', (_actor, event) => event.type() === Clutter.EventType.TOUCH_BEGIN
            ? this._activate() : Clutter.EVENT_PROPAGATE);
        this.connect('key-press-event', (_actor, event) =>
            [Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(event.get_key_symbol())
                ? this._activate() : Clutter.EVENT_PROPAGATE);
        this._updatedId = weather.connect('updated', () => this.sync());
        settings.connectObject('changed::weather-in-bar', () => this.sync(), this);
        this.connect('destroy', () => {
            weather.disconnect(this._updatedId);
            settings.disconnectObject(this);
        });
        this.sync();
    }

    _activate() {
        const app = weatherApp();
        if (app) {
            Main.overview.hide();
            app.activate();
        } else {
            this._openCalendar();
        }
        return Clutter.EVENT_STOP;
    }

    sync() {
        const {current} = this._weather;
        this.visible = !!current && this._settings.get_boolean('weather-in-bar');
        if (!current)
            return;
        this._icon.icon_name = current.icon;
        this._label.text = current.temp;
        this.accessible_name = [current.temp, current.condition, current.location].filter(Boolean).join(', ');
    }

    /** On the primary top bar, puts it right after the date, or last on the left while the date is elsewhere. */
    place() {
        const box = Main.panel._leftBox;
        const date = Main.panel.statusArea.dateMenu?.container;
        const {container} = this;
        const children = box.get_children().filter(child => child !== container);
        const index = date?.get_parent() === box ? children.indexOf(date) + 1 : children.length;
        if (container.get_parent() === box && box.get_children().indexOf(container) === index)
            return;
        container.get_parent()?.remove_child(container);
        box.insert_child_at_index(container, index);
    }
});
