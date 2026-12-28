import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {BarLevel} from 'resource:///org/gnome/shell/ui/barLevel.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {SECONDARY_OPACITY, button} from '../ui/controls.js';
import {formatFanPercent, fractionToRpm, rpmToFraction} from '../services/fanControlParser.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;
// The temperature that fills its bar.
const HOT_CELSIUS = 100;
const TEMP_ITEMS = [
    {key: 'cpu', label: 'CPU'},
    {key: 'gpu', label: 'GPU'},
    {key: 'ssd', label: 'SSD'},
    {key: 'battery', label: 'Battery'},
    {key: 'wifi', label: 'Wi-Fi'},
];
const NET_ITEMS = [
    {key: 'rate', label: 'Network'},
    {key: 'ip', label: 'Local IP'},
];

function formatBytes(bytes) {
    if (bytes >= 1024 ** 4)
        return `${(bytes / 1024 ** 4).toFixed(1)} TiB`;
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
 * The monitor tab: processor, memory, temperature, storage, optional fan control,
 * network and local IP fed by SysStatsService and FanControlService.
 * Both services only poll RPM/stats while started, so the tab starts them when
 * shown and stops them when hidden or destroyed.
 */
export class MonitorView {
    constructor({sysStats, fanControl}) {
        this._sysStats = sysStats;
        this._fanControl = fanControl ?? null;
        this._fanState = this._fanControl?.state ?? null;
        this._draggingFan = false;
        this._syncingFan = false;

        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-monitor-view'});
        this._cpu = this._addRow('Processor');
        this._ram = this._addRow('Memory');
        this._temp = this._addRow('Temperature');
        this._disk = this._addRow('Storage');
        this._fanCard = this._buildFanCard();
        this.actor.add_child(this._fanCard);
        this._netRow = this._buildTiles(NET_ITEMS);
        this.actor.add_child(this._netRow.actor);
        this._tempRow = this._buildTiles(TEMP_ITEMS);
        this._tempRow.actor.visible = false;
        this.actor.add_child(this._tempRow.actor);

        this._updatedId = sysStats.connect('updated', (_emitter, stats) => this._update(stats));
        this._fanUpdatedId = this._fanControl
            ? this._fanControl.connect('updated', (_emitter, state) => this._updateFan(state))
            : 0;
        if (this._fanState)
            this._updateFan(this._fanState);
    }

    get isDragging() {
        return this._draggingFan;
    }

    _addRow(name) {
        const row = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-monitor-row'});
        const line = new St.BoxLayout();
        line.add_child(new St.Label({text: name, x_expand: true}));
        const value = new St.Label({opacity: SECONDARY_OPACITY, style_class: 'np-secondary np-numeric', text: '—'});
        line.add_child(value);
        row.add_child(line);
        const level = new BarLevel({style_class: 'slider np-level', x_expand: true, accessible_name: name});
        row.add_child(level);
        this.actor.add_child(row);
        return {row, value, level};
    }

    /** Equally wide tiles next to each other, each with a value under its label. */
    _buildTiles(items) {
        const actor = new St.BoxLayout({style_class: 'np-tiles', x_expand: true});
        actor.layout_manager.homogeneous = true;
        const tiles = {};
        for (const {key, label} of items) {
            const tile = new St.BoxLayout({
                orientation: VERTICAL,
                style_class: 'np-tile',
                x_expand: true,
            });
            tile.add_child(new St.Label({
                text: label,
                opacity: SECONDARY_OPACITY,
                style_class: 'np-tile-label',
                x_align: CENTER,
            }));
            const value = new St.Label({
                text: '—',
                style_class: 'np-tile-value np-numeric',
                x_align: CENTER,
            });
            tile.add_child(value);
            actor.add_child(tile);
            tiles[key] = {tile, value};
        }
        return {actor, tiles};
    }

    _chip(text, name, action) {
        const chip = button(name, action, 'button np-chip',
            new St.Label({text, x_align: CENTER, y_align: CENTER}));
        chip.toggle_mode = true;
        return chip;
    }

    _buildFanCard() {
        const card = new St.BoxLayout({
            orientation: VERTICAL,
            style_class: 'np-card np-fan-card',
            visible: false,
        });

        const header = new St.BoxLayout({style_class: 'np-card-row'});
        header.add_child(new St.Label({
            text: 'Fan',
            style_class: 'np-heading',
            y_align: CENTER,
        }));
        this._fanRpm = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary np-numeric',
            text: '—',
            y_align: CENTER,
            x_expand: true,
        });
        header.add_child(this._fanRpm);

        this._fanAuto = this._chip('Auto', 'Automatic fan speed', () => {
            if (!this._fanControl)
                return;
            this._fanControl.setMode('auto');
            this._syncFanChips();
        });
        this._fanManual = this._chip('Manual', 'Manual fan speed', () => {
            if (!this._fanControl)
                return;
            this._fanControl.setMode('manual');
            this._syncFanChips();
        });
        header.add_child(this._fanAuto);
        header.add_child(this._fanManual);
        card.add_child(header);

        this._fanLevel = new BarLevel({
            style_class: 'slider np-level',
            x_expand: true,
            accessible_name: 'Current fan speed',
        });
        card.add_child(this._fanLevel);

        this._fanManualBox = new St.BoxLayout({
            orientation: VERTICAL,
            style_class: 'np-fan-manual',
            visible: false,
        });
        const targetLine = new St.BoxLayout();
        targetLine.add_child(new St.Label({
            text: 'Target speed',
            style_class: 'np-secondary',
            x_expand: true,
        }));
        this._fanTargetLabel = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary np-numeric',
            text: '—',
        });
        targetLine.add_child(this._fanTargetLabel);
        this._fanManualBox.add_child(targetLine);

        this._fanSlider = new Slider(0);
        this._fanSlider.add_style_class_name('np-fan-slider');
        this._fanSlider.accessible_name = 'Manual fan speed';
        this._fanSlider.connect('drag-begin', () => {
            this._draggingFan = true;
        });
        this._fanSlider.connect('notify::value', () => {
            if (this._syncingFan || !this._fanControl || !this._fanState)
                return;
            const rpm = fractionToRpm(this._fanSlider.value, this._fanState.minRpm, this._fanState.maxRpm);
            this._updateTargetLabel(rpm, this._fanState.minRpm, this._fanState.maxRpm);
            this._fanControl.setTargetRpm(rpm, !this._draggingFan);
        });
        this._fanSlider.connect('drag-end', () => {
            this._draggingFan = false;
            if (!this._fanControl || !this._fanState)
                return;
            const rpm = fractionToRpm(this._fanSlider.value, this._fanState.minRpm, this._fanState.maxRpm);
            this._fanControl.setTargetRpm(rpm, true);
        });
        this._fanManualBox.add_child(this._fanSlider);

        const bounds = new St.BoxLayout();
        this._fanMinLabel = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-fan-bound np-numeric',
            x_expand: true,
        });
        this._fanMaxLabel = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-fan-bound np-numeric',
        });
        bounds.add_child(this._fanMinLabel);
        bounds.add_child(this._fanMaxLabel);
        this._fanManualBox.add_child(bounds);
        card.add_child(this._fanManualBox);

        this._fanNote = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary np-fan-note',
            visible: false,
        });
        card.add_child(this._fanNote);

        return card;
    }

    start() {
        this._sysStats.start(this);
        this._fanControl?.start();
    }

    stop() {
        this._sysStats.stop(this);
        this._fanControl?.stop();
    }

    _update({cpuPercent, ramUsed, ramTotal, diskUsed, diskTotal, netUp, netDown, localIp, tempCelsius, temps}) {
        this._cpu.value.text = `${Math.round(cpuPercent)}%`;
        this._cpu.level.value = cpuPercent / 100;
        this._ram.value.text = `${formatBytes(ramUsed)} of ${formatBytes(ramTotal)}`;
        this._ram.level.value = ramTotal ? ramUsed / ramTotal : 0;
        this._disk.row.visible = diskTotal > 0;
        if (diskTotal > 0) {
            this._disk.value.text = `${formatBytes(diskUsed)} of ${formatBytes(diskTotal)}`;
            this._disk.level.value = diskUsed / diskTotal;
        }
        this._netRow.tiles.rate.value.text = `↓ ${formatRate(netDown)}   ↑ ${formatRate(netUp)}`;
        this._netRow.tiles.ip.value.text = localIp ?? 'Not connected';
        // No row for a sensor that this machine does not have.
        this._temp.row.visible = tempCelsius !== null;
        if (tempCelsius !== null) {
            this._temp.value.text = `${Math.round(tempCelsius)} °C`;
            this._temp.level.value = tempCelsius / HOT_CELSIUS;
        }
        let anyTemp = false;
        for (const {key} of TEMP_ITEMS) {
            const entry = this._tempRow.tiles[key];
            const celsius = temps?.[key] ?? null;
            entry.tile.visible = celsius !== null;
            if (celsius !== null) {
                entry.value.text = `${Math.round(celsius)} °C`;
                anyTemp = true;
            }
        }
        this._tempRow.actor.visible = anyTemp;
    }

    _syncFanChips() {
        const manual = this._fanState?.mode === 'manual';
        this._fanAuto.checked = !manual;
        this._fanManual.checked = manual;
    }

    _updateTargetLabel(rpm, minRpm, maxRpm) {
        this._fanTargetLabel.text = `${rpm} RPM (${formatFanPercent(rpm, minRpm, maxRpm)})`;
    }

    _updateFan(state) {
        this._fanState = state;
        this._fanCard.visible = state.available;
        if (!state.available)
            return;

        const {mode, rpm, minRpm, maxRpm, targetRpm, error} = state;
        this._fanRpm.text = rpm !== null ? `${rpm} RPM` : '—';
        this._fanLevel.value = rpm !== null ? rpmToFraction(rpm, minRpm, maxRpm) : 0;
        this._fanMinLabel.text = `${minRpm} RPM`;
        this._fanMaxLabel.text = `${maxRpm} RPM`;
        this._syncFanChips();

        const manual = mode === 'manual';
        this._fanManualBox.visible = manual;
        if (manual && !this._draggingFan) {
            this._syncingFan = true;
            try {
                this._fanSlider.value = rpmToFraction(targetRpm, minRpm, maxRpm);
                this._updateTargetLabel(targetRpm, minRpm, maxRpm);
            } finally {
                this._syncingFan = false;
            }
        }

        this._fanNote.visible = !!error;
        if (error)
            this._fanNote.text = error;
    }

    destroy() {
        this._sysStats.disconnect(this._updatedId);
        this._updatedId = 0;
        if (this._fanControl && this._fanUpdatedId) {
            this._fanControl.disconnect(this._fanUpdatedId);
            this._fanUpdatedId = 0;
        }
        this.actor.destroy();
    }
}
