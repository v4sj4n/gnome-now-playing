import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {Cover, NotchCover} from './cover.js';
import {PRIORITY_TABS} from '../services/pillPriority.js';

const CENTER = Clutter.ActorAlign.CENTER;

/** Both top bars use the same actors and state. In indicator mode only the lead is shown. */
export class Pill {
    constructor({artwork, wave, providerIcon, idleIcon, title = null}) {
        this._providerIcon = providerIcon;
        this._idleIcon = idleIcon;
        this._colors = [];
        this._wave = wave;
        this.row = new St.BoxLayout({style_class: 'np-bar'});
        this.lead = new St.BoxLayout();
        this._cover = new Cover(artwork, true);
        // Around the notch it is the end of that instead.
        this._notchCover = new NotchCover(artwork);
        this._icon = new St.Icon({style_class: 'np-pill-icon', icon_size: 16, y_align: CENTER});
        this.lead.add_child(this._cover.actor);
        this.lead.add_child(this._notchCover.actor);
        this.lead.add_child(this._icon);
        this.row.add_child(this.lead);
        if (title)
            this.row.add_child(title);
        this.gap = new St.Widget({visible: false});
        this.row.add_child(this.gap);
        this.tail = new St.BoxLayout({style_class: 'np-bar-tail', y_align: CENTER});
        this._label = new St.Label({style_class: 'np-pill-label', y_align: CENTER});
        this._dots = new St.BoxLayout({style_class: 'np-pill-dots', y_align: CENTER, visible: false});
        this.tail.add_child(new St.Widget({x_expand: true}));
        this.tail.add_child(wave);
        this.tail.add_child(this._label);
        this.tail.add_child(this._dots);
        this.row.add_child(this.tail);
    }

    sync({priority, aiSession, pomodoroIcon, labelText, dotColors}, compact) {
        this._priority = priority;
        const media = priority === 'media';
        const idle = priority === 'idle';
        this._cover.actor.visible = media && !this.gap.visible;
        this._notchCover.actor.visible = media && this.gap.visible;
        this._icon.visible = !media && (!idle || !this.gap.visible);
        this._icon.icon_size = compact || idle ? 16 : 20;
        if (idle)
            this._icon.gicon = this._idleIcon;
        else if (priority === 'pomodoro')
            this._icon.icon_name = pomodoroIcon;
        else if (!media)
            this._icon.gicon = this._providerIcon(aiSession.provider);

        this._wave.visible = media;
        this._label.visible = !idle && !media;
        this._label.text = labelText;
        this._syncDots(dotColors);
        this.tail.visible = !compact && (this.gap.visible || !idle || this._dots.visible);
    }

    syncCover(artwork) {
        this._cover.sync(artwork);
        this._notchCover.sync(artwork);
    }

    _syncDots(colors) {
        if (colors.length === this._colors.length && colors.every((c, i) => c === this._colors[i]))
            return;
        this._colors = colors;
        this._dots.visible = colors.length > 0;
        this._dots.destroy_all_children();
        for (const color of colors) {
            this._dots.add_child(new St.Widget({
                style_class: 'np-pill-dot',
                style: `background-color: ${color};`,
                y_align: CENTER,
            }));
        }
    }

    flights(panel) {
        if (!this.gap.visible)
            return [];
        const flights = [];
        const tab = PRIORITY_TABS[this._priority];
        if (tab) {
            const [lead, tail] = panel.landings(tab);
            flights.push({from: this._notchCover.actor.visible ? this._notchCover.picture : this._icon, ...lead, side: -1});
            flights.push({from: this._wave.visible ? this._wave : this._label, ...tail, side: 1});
        }
        if (this._dots.visible)
            flights.push({from: this._dots, side: 1});
        return flights;
    }
}
