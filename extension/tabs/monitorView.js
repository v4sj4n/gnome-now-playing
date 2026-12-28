import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {BarLevel} from 'resource:///org/gnome/shell/ui/barLevel.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {SECONDARY_OPACITY, briefly, button} from '../ui/controls.js';
import {formatFanPercent, fractionToRpm, rpmToFraction} from '../services/fanControlParser.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;
// More cores than this go on further lines.
const CORES_PER_LINE = 16;
const CORE_SPACING = 5;
const CORE_RADIUS = 4;
// The temperature that fills its bar.
const HOT_CELSIUS = 100;
const TEMP_ITEMS = [
    {key: 'cpu', label: 'CPU'},
    {key: 'system', label: 'System'},
    {key: 'gpu', label: 'GPU'},
    {key: 'ssd', label: 'SSD'},
    {key: 'battery', label: 'Battery'},
    {key: 'wifi', label: 'Wi-Fi'},
];
const NET_ITEMS = [
    {key: 'down', label: 'Download'},
    {key: 'up', label: 'Upload'},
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

function formatCelsius(celsius) {
    return `${Math.round(celsius)} °C`;
}

/** Fills a bar from below, in the text colour, with round corners. */
function paintCore(track, percent) {
    const cr = track.get_context();
    const [width, height] = track.get_surface_size();
    const radius = CORE_RADIUS * St.ThemeContext.get_for_stage(global.stage).scale_factor;
    cr.newSubPath();
    cr.arc(width - radius, radius, radius, -Math.PI / 2, 0);
    cr.arc(width - radius, height - radius, radius, 0, Math.PI / 2);
    cr.arc(radius, height - radius, radius, Math.PI / 2, Math.PI);
    cr.arc(radius, radius, radius, Math.PI, 1.5 * Math.PI);
    cr.closePath();
    cr.clip();
    const node = track.get_theme_node();
    // A drawing area does not paint the background of its style.
    cr.setSourceColor(node.get_background_color());
    cr.paint();
    cr.setSourceColor(node.get_foreground_color());
    const filled = height * percent / 100;
    cr.rectangle(0, height - filled, width, filled);
    cr.fill();
    cr.$dispose();
}

/** The load of every core as an upright bar, with efficiency and performance cores apart. */
class CoreBars {
    constructor() {
        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-core-groups', visible: false});
        this._layout = '';
        this._cores = new Map();
        this._groups = [];
    }

    sync(cores, clusterTemps) {
        // Cores can go offline and come back.
        const layout = cores.map(({id, efficiency}) => `${id}${efficiency ? 'e' : 'p'}`).join();
        if (layout !== this._layout) {
            this._layout = layout;
            this._build(cores);
        }
        this.actor.visible = cores.length > 0;
        for (const {id, percent} of cores) {
            const core = this._cores.get(id);
            const {track, value, cell} = core;
            core.percent = percent;
            track.queue_repaint();
            value.text = `${Math.round(percent)}`;
            cell.accessible_name = `Core ${id}, ${Math.round(percent)}%`;
        }
        for (const {key, detail} of this._groups) {
            const celsius = clusterTemps?.[key] ?? null;
            detail.text = celsius === null ? '' : formatCelsius(celsius);
        }
    }

    _build(cores) {
        this.actor.destroy_all_children();
        this._cores.clear();
        this._groups = [];
        const kinds = [
            {key: 'efficiency', name: 'Efficiency', members: cores.filter(core => core.efficiency)},
            {key: 'performance', name: 'Performance', members: cores.filter(core => !core.efficiency)},
        ].filter(({members}) => members.length);
        const named = kinds.length > 1;
        if (cores.length <= CORES_PER_LINE) {
            // Next to each other, with one empty column in between and all bars equally wide.
            const grid = this._grid();
            let column = 0;
            for (const kind of kinds) {
                // The grid gives no width to a column without anything in it.
                if (column)
                    grid.attach(new St.Widget(), column++, 0, 1, 1);
                this._attach(grid, kind, column, named);
                column += kind.members.length;
            }
        } else {
            for (const kind of kinds)
                this._attach(this._grid(), kind, 0, named);
        }
    }

    _grid() {
        const layout = new Clutter.GridLayout({column_homogeneous: true});
        const spacing = CORE_SPACING * St.ThemeContext.get_for_stage(global.stage).scale_factor;
        layout.set({column_spacing: spacing, row_spacing: spacing});
        this.actor.add_child(new St.Widget({layout_manager: layout, x_expand: true}));
        return layout;
    }

    _attach(grid, {key, name, members}, column, named) {
        if (named) {
            const header = new St.BoxLayout({style_class: 'np-core-header', x_expand: true});
            header.add_child(new St.Label({text: name, opacity: SECONDARY_OPACITY, x_expand: true}));
            const detail = new St.Label({style_class: 'np-numeric'});
            header.add_child(detail);
            grid.attach(header, column, 0, Math.min(members.length, CORES_PER_LINE), 1);
            this._groups.push({key, detail});
        }
        members.forEach(({id}, i) => {
            const cell = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-core', x_expand: true});
            const track = new St.DrawingArea({style_class: 'np-core-track', x_expand: true});
            cell.add_child(track);
            const value = new St.Label({
                opacity: SECONDARY_OPACITY,
                style_class: 'np-core-value np-numeric',
                x_align: CENTER,
            });
            cell.add_child(value);
            grid.attach(cell, column + i % CORES_PER_LINE, 1 + Math.floor(i / CORES_PER_LINE), 1, 1);
            const core = {cell, track, value, percent: 0};
            track.connect('repaint', () => paintCore(track, core.percent));
            this._cores.set(id, core);
        });
    }
}

/**
 * The monitor tab, in groups: the processor with its cores, graphics, memory and storage,
 * temperatures, network and optional fan control, fed by SysStatsService and FanControlService.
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
        this._cpu = this._buildMeter('Processor');
        this._cores = new CoreBars();
        this._cpu.card.add_child(this._cores.actor);
        this.actor.add_child(this._cpu.card);

        const space = new St.BoxLayout({style_class: 'np-cards'});
        space.layout_manager.homogeneous = true;
        this._gpu = this._buildMeter('Graphics', true);
        this._gpu.card.visible = false;
        this._ram = this._buildMeter('Memory', true);
        this._disk = this._buildMeter('Storage', true);
        space.add_child(this._gpu.card);
        space.add_child(this._ram.card);
        space.add_child(this._disk.card);
        this.actor.add_child(space);

        this._tempRow = this._buildTiles('Temperatures', TEMP_ITEMS, true);
        this._tempRow.card.visible = false;
        this.actor.add_child(this._tempRow.card);
        this._netRow = this._buildTiles('Network', NET_ITEMS);
        this._addCopyIp(this._netRow.tiles.ip);
        this.actor.add_child(this._netRow.card);
        this._fanCard = this._buildFanCard();
        this.actor.add_child(this._fanCard);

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

    /** A card with a name, a percentage and its bar. The detail is beside the name, or `below` the bar. */
    _buildMeter(name, below = false) {
        const card = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card', x_expand: true});
        const line = new St.BoxLayout({style_class: 'np-card-row'});
        line.add_child(new St.Label({text: name, style_class: 'np-heading', x_expand: below, y_align: CENTER}));
        const detail = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary np-numeric',
            x_expand: !below,
            y_align: CENTER,
        });
        if (!below)
            line.add_child(detail);
        const value = new St.Label({style_class: 'np-heading np-numeric', text: '—', y_align: CENTER});
        line.add_child(value);
        card.add_child(line);
        const level = new BarLevel({style_class: 'slider np-level', x_expand: true, accessible_name: name});
        card.add_child(level);
        if (below)
            card.add_child(detail);
        return {card, detail, value, level};
    }

    /** A card with equally wide columns, each with a value under its label, and a bar if there are `levels`. */
    _buildTiles(name, items, levels = false) {
        const card = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card'});
        card.add_child(new St.Label({text: name, style_class: 'np-heading'}));
        const actor = new St.BoxLayout({style_class: 'np-tiles', x_expand: true});
        card.add_child(actor);
        actor.layout_manager.homogeneous = true;
        const tiles = {};
        for (const {key, label} of items) {
            const tile = new St.BoxLayout({
                orientation: VERTICAL,
                style_class: 'np-stat',
                x_expand: true,
            });
            tile.add_child(new St.Label({
                text: label,
                opacity: SECONDARY_OPACITY,
                style_class: 'np-tile-label',
            }));
            const value = new St.Label({
                text: '—',
                style_class: 'np-tile-value np-numeric',
            });
            tile.add_child(value);
            const level = levels
                ? new BarLevel({style_class: 'slider np-level', x_expand: true, accessible_name: label}) : null;
            if (level)
                tile.add_child(level);
            actor.add_child(tile);
            tiles[key] = {tile, value, level};
        }
        return {card, tiles};
    }

    _addCopyIp({tile, value}) {
        this._localIp = null;
        this._copyIp = button('Copy local IP', () => {
            if (!this._localIp)
                return;
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._localIp);
            briefly(this._copyIp, () => {
                this._copyIp.child.icon_name = 'object-select-symbolic';
            }, () => {
                this._copyIp.child.icon_name = 'edit-copy-symbolic';
            });
        }, 'icon-button flat np-copy');
        this._copyIp.child.icon_name = 'edit-copy-symbolic';
        this._copyIp.visible = false;
        const line = new St.BoxLayout({style_class: 'np-copy-line'});
        tile.replace_child(value, line);
        value.y_align = CENTER;
        line.add_child(value);
        line.add_child(this._copyIp);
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

    _update(stats) {
        const {cpuPercent, cores, clusterTemps, gpu, ramUsed, ramTotal, diskUsed, diskTotal} = stats;
        const {netUp, netDown, localIp, tempCelsius, temps} = stats;
        const cpuCelsius = temps?.cpu ?? null;
        this._cpu.value.text = `${Math.round(cpuPercent)}%`;
        this._cpu.level.value = cpuPercent / 100;
        this._cpu.detail.text = cpuCelsius === null ? '' : formatCelsius(cpuCelsius);
        this._cores.sync(cores, clusterTemps);
        this._gpu.card.visible = !!gpu;
        if (gpu) {
            this._gpu.value.text = `${Math.round(gpu.percent)}%`;
            this._gpu.level.value = gpu.percent / 100;
            const clock = gpu.clockHz === null ? null
                : gpu.clockHz ? `${(gpu.clockHz / 1e9).toFixed(2)} GHz` : 'Idle';
            const celsius = temps?.gpu ?? null;
            this._gpu.detail.text = [clock, celsius === null ? null : formatCelsius(celsius)]
                .filter(Boolean).join(' · ');
        }
        this._syncSpace(this._ram, ramUsed, ramTotal);
        this._disk.card.visible = diskTotal > 0;
        this._syncSpace(this._disk, diskUsed, diskTotal);

        this._netRow.tiles.down.value.text = formatRate(netDown);
        this._netRow.tiles.up.value.text = formatRate(netUp);
        this._netRow.tiles.ip.value.text = localIp ?? 'Not connected';
        this._localIp = localIp ?? null;
        this._copyIp.visible = !!localIp;

        // Without a sensor that says what it measures, the hottest one stands for all.
        const known = Object.values(temps ?? {}).some(celsius => celsius !== null);
        const shown = {...temps, system: known ? null : tempCelsius};
        let anyTemp = false;
        for (const {key} of TEMP_ITEMS) {
            const {tile, value, level} = this._tempRow.tiles[key];
            const celsius = shown[key] ?? null;
            // No column for a sensor that this machine does not have.
            tile.visible = celsius !== null;
            if (celsius !== null) {
                value.text = formatCelsius(celsius);
                level.value = Math.max(0, celsius / HOT_CELSIUS);
                anyTemp = true;
            }
        }
        this._tempRow.card.visible = anyTemp;
    }

    _syncSpace({detail, value, level}, used, total) {
        const share = total ? used / total : 0;
        detail.text = `${formatBytes(used)} of ${formatBytes(total)}`;
        value.text = `${Math.round(share * 100)}%`;
        level.value = share;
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
