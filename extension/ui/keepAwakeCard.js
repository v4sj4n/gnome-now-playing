import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {Switch} from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {DURATIONS, UNTIL_OFF} from '../services/keepAwake.js';
import {button} from './controls.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;
const LABELS = {30: '30 min', 60: '1 hour', [UNTIL_OFF]: 'Until off'};

/** Keeps the screen on, for one of a few durations. Looks like the timer beside it. */
export class KeepAwakeCard {
    constructor({keepAwake}) {
        this._keepAwake = keepAwake;
        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card np-timer', x_expand: true});
        this.actor.add_child(new St.Label({text: 'Keep awake', style_class: 'np-caption'}));
        const row = new St.BoxLayout({style_class: 'np-card-row', y_expand: true});
        this.actor.add_child(row);
        this._status = new St.Label({style_class: 'np-big', y_align: CENTER, x_expand: true});
        row.add_child(this._status);
        // The button around it takes the clicks, and the keyboard.
        this._switch = new Switch(false);
        this._switch.reactive = false;
        this._toggle = button('Keep awake', () => {
            if (keepAwake.active)
                keepAwake.stop();
            else
                keepAwake.start();
            this._sync();
        }, 'np-switch', this._switch);
        this._toggle.toggle_mode = true;
        row.add_child(this._toggle);

        const chips = new St.BoxLayout({style_class: 'np-card-row'});
        chips.layout_manager.homogeneous = true;
        this.actor.add_child(chips);
        this._chips = DURATIONS.map(minutes => {
            const name = minutes === UNTIL_OFF ? 'Keep awake until turned off' : `Keep awake for ${LABELS[minutes]}`;
            const chip = button(name, () => {
                keepAwake.start(minutes);
                this._sync();
            }, 'button np-chip', new St.Label({text: LABELS[minutes], x_align: CENTER}));
            chip.toggle_mode = true;
            chip.x_expand = true;
            chips.add_child(chip);
            return {minutes, chip};
        });
        keepAwake.connectObject('changed', () => this._sync(), this.actor);
        this._sync();
    }

    _sync() {
        const {active, minutes, minutesLeft} = this._keepAwake;
        this._status.text = !active ? 'Off' : minutesLeft === null ? 'On' : `${minutesLeft} min left`;
        this._switch.state = active;
        this._toggle.checked = active;
        for (const {minutes: own, chip} of this._chips)
            chip.checked = active && own === minutes;
    }
}
