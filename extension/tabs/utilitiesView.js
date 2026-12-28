import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {SECONDARY_OPACITY, button, sensitive} from '../ui/controls.js';
import {TimerCard} from '../ui/timerCard.js';
import {entryCategory} from '../services/clipboardRules.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

const CATEGORIES = [
    {name: 'all', label: 'All', empty: 'Copied text, links and images appear here'},
    {name: 'text', label: 'Text', empty: 'No copied text', icon: 'text-x-generic-symbolic'},
    {name: 'link', label: 'Links', empty: 'No copied links', icon: 'insert-link-symbolic'},
    {name: 'image', label: 'Images', empty: 'No copied images'},
];

/**
 * The utilities tab: a Pomodoro timer with its presets, the current weather when
 * there is any, and the clipboard history. Connects itself
 * to the services' signals; sync() re-reads every piece of state, and destroy()
 * disconnects everything.
 */
export class UtilitiesView {
    constructor({pomodoro, weather, clipboard, settings}) {
        this._weather = weather;
        this._clipboard = clipboard;
        this._signals = [];

        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-utilities-view'});

        const top = new St.BoxLayout({style_class: 'np-cards', x_expand: true});
        top.layout_manager.homogeneous = true;
        this.actor.add_child(top);
        for (const card of [new TimerCard({pomodoro, settings}, true).actor, this._weatherCard()]) {
            card.x_expand = true;
            top.add_child(card);
        }

        const card = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card'});
        this.actor.add_child(card);
        const header = new St.BoxLayout({style_class: 'np-card-row'});
        card.add_child(header);
        header.add_child(new St.Label({
            text: 'Clipboard',
            style_class: 'np-heading',
            y_align: CENTER,
            x_expand: true,
        }));
        this._category = CATEGORIES[0];
        this._filters = CATEGORIES.map(category => {
            const filter = this._chip(category.label, `Show ${category.label.toLowerCase()}`, () => {
                this._category = category;
                this._syncClipboard();
            });
            filter.toggle_mode = true;
            header.add_child(filter);
            return filter;
        });
        this._pause = button('Pause clipboard', () => this._onPause(), 'icon-button flat np-small');
        header.add_child(this._pause);
        this._clear = button('Clear clipboard', () => clipboard.clear().catch(logError),
            'icon-button flat np-small');
        this._clear.child.icon_name = 'user-trash-symbolic';
        header.add_child(this._clear);

        this._emptyLabel = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary np-empty',
            x_expand: true,
            x_align: CENTER,
        });
        card.add_child(this._emptyLabel);
        this._scroll = new St.ScrollView({
            style_class: 'np-list',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._rows = new St.BoxLayout({orientation: VERTICAL});
        this._scroll.set_child(this._rows);
        card.add_child(this._scroll);

        this._listen(weather, 'updated', () => this._syncWeather());
        this._listen(clipboard, 'changed', () => this._syncClipboard());
        if (settings)
            this._listen(settings, 'changed::clipboard-paused', () => this._syncPause());

        this.sync();
    }

    _chip(text, name, action) {
        return button(name, action, 'button np-chip', new St.Label({text, x_align: CENTER, y_align: CENTER}));
    }

    _weatherCard() {
        const card = new St.BoxLayout({style_class: 'np-card np-weather'});
        this._weatherIcon = new St.Icon({style_class: 'np-weather-icon', y_align: CENTER});
        card.add_child(this._weatherIcon);
        const labels = new St.BoxLayout({orientation: VERTICAL, y_align: CENTER, x_expand: true});
        card.add_child(labels);
        this._weatherTemp = new St.Label({style_class: 'np-big'});
        this._weatherCondition = new St.Label({style_class: 'np-heading'});
        this._weatherLocation = new St.Label({opacity: SECONDARY_OPACITY, style_class: 'np-secondary'});
        for (const label of [this._weatherTemp, this._weatherCondition, this._weatherLocation]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            labels.add_child(label);
        }
        this._weatherActor = card;
        return card;
    }

    _listen(emitter, signal, callback) {
        this._signals.push([emitter, emitter.connect(signal, callback)]);
    }

    _onPause() {
        if (this._clipboard.paused)
            this._clipboard.resume();
        else
            this._clipboard.pause();
        this._syncPause();
    }

    _syncWeather() {
        const {current} = this._weather;
        this._weatherActor.visible = !!current;
        if (!current)
            return;
        this._weatherIcon.icon_name = current.icon;
        this._weatherTemp.text = current.temp;
        this._weatherCondition.text = current.condition;
        this._weatherCondition.visible = !!current.condition;
        this._weatherLocation.text = current.location;
    }

    _syncPause() {
        const paused = this._clipboard.paused;
        this._pause.child.icon_name = paused ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic';
        this._pause.accessible_name = paused ? 'Resume clipboard capture' : 'Pause clipboard capture';
    }

    _syncClipboard() {
        this._filters.forEach((filter, i) => {
            filter.checked = CATEGORIES[i] === this._category;
        });
        this._rows.destroy_all_children();
        const entries = this._clipboard.getEntries();
        for (const entry of entries) {
            const category = entryCategory(entry);
            if (this._category.name !== 'all' && this._category.name !== category)
                continue;
            const text = entry.type === 'text'
                ? entry.text.replace(/\s+/g, ' ').trim()
                : `Image ${entry.width}×${entry.height}`;
            const label = new St.Label({text, y_align: CENTER, x_expand: true, x_align: Clutter.ActorAlign.START});
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            const icon = new St.Icon({
                style_class: category === 'image' ? 'np-row-thumbnail' : 'np-row-icon',
                y_align: CENTER,
            });
            if (category === 'image')
                icon.gicon = this._clipboard.getThumbnail(entry);
            else
                icon.icon_name = CATEGORIES.find(({name}) => name === category).icon;
            const line = new St.BoxLayout({style_class: 'np-row-line', x_expand: true});
            line.add_child(icon);
            line.add_child(label);
            const row = button(`Restore ${text}`, () => {
                this._clipboard.restoreEntry(entry.id).catch(logError);
            }, 'button flat np-row', line);
            this._rows.add_child(row);
        }
        const empty = this._rows.get_n_children() === 0;
        this._scroll.visible = !empty;
        this._emptyLabel.visible = empty;
        this._emptyLabel.text = this._category.empty;
        sensitive(this._clear, entries.length > 0);
    }

    sync() {
        this._syncPause();
        this._syncWeather();
        this._syncClipboard();
    }

    destroy() {
        for (const [emitter, id] of this._signals)
            emitter.disconnect(id);
        this._signals = [];
        this.actor.destroy();
    }
}
