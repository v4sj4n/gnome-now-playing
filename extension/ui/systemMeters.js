import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {BarLevel} from 'resource:///org/gnome/shell/ui/barLevel.js';

import {button} from './controls.js';

const VERTICAL = Clutter.Orientation.VERTICAL;

function meter(box, name) {
    const column = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-monitor-row', x_expand: true});
    const line = new St.BoxLayout();
    const label = new St.Label({text: name, style_class: 'np-secondary', x_expand: true});
    const value = new St.Label({style_class: 'np-heading np-numeric', text: '—'});
    const bar = new BarLevel({style_class: 'slider np-level', accessible_name: name});
    line.add_child(label);
    line.add_child(value);
    column.add_child(line);
    column.add_child(bar);
    box.add_child(column);
    return (percent, unit = '%') => {
        column.visible = Number.isFinite(percent);
        if (!column.visible)
            return;
        value.text = `${Math.round(percent)}${unit}`;
        bar.value = Math.clamp(percent / 100, 0, 1);
    };
}

/** A single button opens Monitor. The service owns the polling interval. */
export class SystemMeters {
    constructor({sysStats, panel}) {
        const row = new St.BoxLayout({style_class: 'np-meters', x_expand: true});
        row.layout_manager.homogeneous = true;
        this.actor = button('Open system monitor', () => panel.setTab('monitor'), 'np-card np-link', row);
        const cpu = meter(row, 'CPU');
        const memory = meter(row, 'RAM');
        const storage = meter(row, 'Disk');
        const temperature = meter(row, 'Temp');
        sysStats.connectObject('updated', (_service, stats) => {
            const {cpuPercent, ramUsed, ramTotal, diskUsed, diskTotal, tempCelsius, temps} = stats;
            cpu(cpuPercent);
            memory(ramTotal ? 100 * ramUsed / ramTotal : null);
            storage(diskTotal ? 100 * diskUsed / diskTotal : null);
            // The hottest sensor of all can be a voltage regulator. It only stands in without one for the CPU.
            temperature(temps.cpu ?? tempCelsius, '°');
        }, this.actor);
    }
}
