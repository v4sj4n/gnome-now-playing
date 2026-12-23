import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {SECONDARY_OPACITY, button, sensitive} from '../panel.js';
import {entryCategory} from '../services/clipboardRules.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

const CATEGORIES = [
    {name: 'all', label: 'All', empty: 'Copied text, links and images appear here'},
    {name: 'text', label: 'Text', empty: 'No copied text', icon: 'text-x-generic-symbolic'},
    {name: 'link', label: 'Links', empty: 'No copied links', icon: 'insert-link-symbolic'},
    {name: 'image', label: 'Images', empty: 'No copied images'},
];

function mmss(seconds) {
    const pad = n => String(n).padStart(2, '0');
    return `${pad(Math.floor(seconds / 60))}:${pad(Math.floor(seconds) % 60)}`;
}

/**
 * The utilities tab: a Pomodoro timer with its presets, the current weather when
 * there is any, and the clipboard history. Connects itself
 * to the services' signals; sync() re-reads every piece of state, and destroy()
 * disconnects everything.
 */
export class UtilitiesView {
    constructor({pomodoro, weather, clipboard, settings}) {
        this._pomodoro = pomodoro;
        this._weather = weather;
        this._clipboard = clipboard;
        this._settings = settings;
        this._signals = [];

        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-utilities-view'});

        const top = new St.BoxLayout({style_class: 'np-cards', x_expand: true});
        top.layout_manager.homogeneous = true;
        this.actor.add_child(top);
        for (const card of [this._timerCard(), this._weatherCard()]) {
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

        this._listen(pomodoro, 'tick', () => this._syncTime());
        this._listen(pomodoro, 'state-changed', () => {
            this._syncTime();
            this._syncPomodoroState();
        });
        this._listen(weather, 'updated', () => this._syncWeather());
        this._listen(clipboard, 'changed', () => this._syncClipboard());
        if (settings)
            this._listen(settings, 'changed::clipboard-paused', () => this._syncPause());

        this.sync();
    }

    _chip(text, name, action) {
        return button(name, action, 'button np-chip', new St.Label({text, x_align: CENTER, y_align: CENTER}));
    }

    _timerCard() {
        const pomodoro = this._pomodoro;
        const card = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card'});
        const row = new St.BoxLayout({style_class: 'np-card-row', y_expand: true});
        card.add_child(row);
        this._time = new St.Label({style_class: 'np-big', y_align: CENTER, x_expand: true});
        row.add_child(this._time);
        this._stop = button('Stop', () => pomodoro.stop());
        this._stop.child.icon_name = 'media-playback-stop-symbolic';
        row.add_child(this._stop);
        this._toggle = button('Start', () => this._onToggle(), 'icon-button default');
        row.add_child(this._toggle);

        const presets = new St.BoxLayout({style_class: 'np-card-row', x_expand: true});
        presets.layout_manager.homogeneous = true;
        for (const minutes of pomodoro.presets) {
            const preset = this._chip(`${minutes} min`, `Start ${minutes} minutes`, () => pomodoro.start(minutes));
            preset.x_expand = true;
            presets.add_child(preset);
        }
        card.add_child(presets);
        return card;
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

    _onToggle() {
        const pomodoro = this._pomodoro;
        if (pomodoro.state === 'running')
            pomodoro.pause();
        else if (pomodoro.state === 'paused')
            pomodoro.resume();
        else
            pomodoro.start(pomodoro.presets[0]);
    }

    _onPause() {
        if (this._clipboard.paused)
            this._clipboard.resume();
        else
            this._clipboard.pause();
        this._syncPause();
    }

    // Between countdowns this is what the start button would run.
    _syncTime() {
        const {remainingSeconds, presets} = this._pomodoro;
        this._time.text = mmss(remainingSeconds || presets[0] * 60);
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

    _syncPomodoroState() {
        const running = this._pomodoro.state === 'running';
        this._toggle.child.icon_name = running
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
        this._toggle.accessible_name = running ? 'Pause' : 'Start';
        this._stop.visible = running || this._pomodoro.state === 'paused';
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
        this._syncTime();
        this._syncPomodoroState();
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
