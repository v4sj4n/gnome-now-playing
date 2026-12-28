import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {button, clock} from './controls.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

/** Both views control the same countdown. Only Utilities shows the preset buttons. */
export class TimerCard {
    constructor({pomodoro, settings}, showPresets = false) {
        this._timer = pomodoro;
        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card np-timer', x_expand: true});
        this._caption = new St.Label({style_class: 'np-caption'});
        this.actor.add_child(this._caption);
        const row = new St.BoxLayout({style_class: 'np-card-row', y_expand: true});
        this.actor.add_child(row);
        this.time = new St.Label({style_class: 'np-big', y_align: CENTER, x_expand: true});
        row.add_child(this.time);
        this.stop = button('Stop timer', () => pomodoro.stop());
        this.stop.child.icon_name = 'media-playback-stop-symbolic';
        row.add_child(this.stop);
        this.toggle = button('Start timer', () => this._toggle(), 'icon-button default');
        row.add_child(this.toggle);

        if (showPresets) {
            this._presets = new St.BoxLayout({style_class: 'np-card-row'});
            this._presets.layout_manager.homogeneous = true;
            this.actor.add_child(this._presets);
        }
        settings.connectObject('changed::pomodoro-presets', () => this._syncPresets(), this.actor);
        pomodoro.connectObject('state-changed', () => this._sync(), 'tick', () => this._sync(), this.actor);
        this._syncPresets();
    }

    _syncPresets() {
        const presets = this._timer.presets;
        this._minutes = presets[0];
        this._sync();
        if (!this._presets)
            return;
        this._presets.destroy_all_children();
        for (const minutes of presets) {
            const preset = button(`Start ${minutes} minutes`, () => this._timer.start(minutes),
                'button np-chip', new St.Label({text: `${minutes} min`, x_align: CENTER}));
            preset.x_expand = true;
            this._presets.add_child(preset);
        }
    }

    _toggle() {
        if (this._timer.running)
            this._timer.pause();
        else if (this._timer.state === 'paused')
            this._timer.resume();
        else
            this._timer.start(this._minutes);
    }

    _sync() {
        const {state, remainingSeconds, running} = this._timer;
        const paused = state === 'paused';
        this._caption.text = paused ? 'Focus paused' : running ? 'Focusing' : 'Focus timer';
        this.time.text = clock(running || paused ? remainingSeconds : this._minutes * 60).padStart(5, '0');
        this.toggle.child.icon_name = running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this.toggle.accessible_name = running ? 'Pause timer' : paused ? 'Resume timer' : 'Start timer';
        this.stop.visible = running || paused;
    }
}
