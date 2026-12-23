import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {BarLevel} from 'resource:///org/gnome/shell/ui/barLevel.js';

import {SECONDARY_OPACITY} from '../panel.js';

const VERTICAL = Clutter.Orientation.VERTICAL;
// The temperature that fills its bar.
const HOT_CELSIUS = 100;

function formatBytes(bytes) {
    if (bytes >= 1024 ** 3)
        return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
    if (bytes >= 1024 ** 2)
        return `${Math.round(bytes / 1024 ** 2)} MiB`;
    return `${Math.round(bytes / 1024)} KiB`;
}

function formatRate(bytesPerSecond) {
    if (bytesPerSecond >= 1024 ** 2)
        return `${(bytesPerSecond / 1024 ** 2).toFixed(1)} MiB/s`;
    if (bytesPerSecond >= 1024)
        return `${Math.round(bytesPerSecond / 1024)} KiB/s`;
    return `${Math.round(bytesPerSecond)} B/s`;
}

/**
 * The monitor tab: processor, memory, temperature, network and local IP rows fed by
 * SysStatsService. The service only polls while started, so the tab is started
 * when it is shown and stopped when it is hidden or destroyed.
 */
export class MonitorView {
    constructor({sysStats}) {
        this._sysStats = sysStats;
        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-monitor-view'});
        this._cpu = this._addRow('Processor', true);
        this._ram = this._addRow('Memory', true);
        this._temp = this._addRow('Temperature', true);
        this._net = this._addRow('Network', false);
        this._ip = this._addRow('Local IP', false);
        this._updatedId = sysStats.connect('updated', (_emitter, stats) => this._update(stats));
    }

    _addRow(name, hasLevel) {
        const row = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-monitor-row'});
        const line = new St.BoxLayout();
        line.add_child(new St.Label({text: name, x_expand: true}));
        const value = new St.Label({opacity: SECONDARY_OPACITY, style_class: 'np-secondary np-numeric', text: '—'});
        line.add_child(value);
        row.add_child(line);
        let level = null;
        if (hasLevel) {
            level = new BarLevel({style_class: 'slider np-level', x_expand: true, accessible_name: name});
            row.add_child(level);
        }
        this.actor.add_child(row);
        return {row, value, level};
    }

    start() {
        this._sysStats.start();
    }

    stop() {
        this._sysStats.stop();
    }

    _update({cpuPercent, ramUsed, ramTotal, netUp, netDown, localIp, tempCelsius}) {
        this._cpu.value.text = `${Math.round(cpuPercent)}%`;
        this._cpu.level.value = cpuPercent / 100;
        this._ram.value.text = `${formatBytes(ramUsed)} of ${formatBytes(ramTotal)}`;
        this._ram.level.value = ramTotal ? ramUsed / ramTotal : 0;
        this._net.value.text = `↓ ${formatRate(netDown)}   ↑ ${formatRate(netUp)}`;
        this._ip.value.text = localIp ?? 'Not connected';
        // No row for a sensor that this machine does not have.
        this._temp.row.visible = tempCelsius !== null;
        if (tempCelsius !== null) {
            this._temp.value.text = `${Math.round(tempCelsius)} °C`;
            this._temp.level.value = tempCelsius / HOT_CELSIUS;
        }
    }

    destroy() {
        this.stop();
        this._sysStats.disconnect(this._updatedId);
        this._updatedId = 0;
        this.actor.destroy();
    }
}
