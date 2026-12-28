import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    applyIndicatorKeepout,
    computeEmulatedCutout,
    deriveNotchBandCutout,
    isValidCutout,
    parseCaptureIndicator,
    parseCutoutGeometry,
    parseDtCutout,
    projectCutout,
} from './services/notchGeometry.js';
import {monitorMode} from './services/displayMode.js';

const TOPBAR = 'aurora-topbar@aurorasilicon.org';
const DECODER = new TextDecoder();

let GUdev = null;
try {
    ({default: GUdev} = await import('gi://GUdev'));
} catch {
    // Optional: without GUdev, live capture indicator uevents are not watched.
}

function readTextFile(file) {
    if (!file.query_exists(null))
        return null;
    try {
        const [, bytes] = file.load_contents(null);
        return DECODER.decode(bytes);
    } catch {
        return null;
    }
}

function readDtCutout(rootPath = '/sys/firmware/devicetree/base') {
    try {
        const root = Gio.File.new_for_path(rootPath);
        const aliasText = readTextFile(root.resolve_relative_path('aliases/dcp'));
        if (!aliasText)
            return null;
        const dcpPath = aliasText.split('\0')[0];
        if (!dcpPath.startsWith('/') || dcpPath.split('/').includes('..'))
            return null;

        const dcp = root.resolve_relative_path(dcpPath.slice(1));
        const notchFile = dcp.get_child('apple,notch-height');
        if (!notchFile.query_exists(null))
            return null;
        const [, notchBytes] = notchFile.load_contents(null);

        let cutoutBytes = null;
        const cutoutFile = dcp.get_child('apple,panel-cutout');
        if (cutoutFile.query_exists(null))
            [, cutoutBytes] = cutoutFile.load_contents(null);

        return parseDtCutout(cutoutBytes, notchBytes);
    } catch {
        return null;
    }
}

function findConnectorDirs(connector) {
    const dirs = [];
    const drm = Gio.File.new_for_path('/sys/class/drm');
    let enumerator;
    try {
        enumerator = drm.enumerate_children(
            'standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (let info; (info = enumerator.next_file(null)); ) {
            const name = info.get_name();
            const match = /^card[0-9]+-(.+)$/.exec(name);
            if (match && match[1] === connector)
                dirs.push(drm.get_child(name));
        }
    } catch {
        return [];
    } finally {
        enumerator?.close(null);
    }
    return dirs;
}

function readConnectorCutout(connector) {
    const dirs = findConnectorDirs(connector);
    let found = null;
    for (const dir of dirs) {
        if (dir.get_child('camera_above_active_area').query_exists(null))
            return null;

        let geometry = parseCutoutGeometry(readTextFile(dir.get_child('cutout_geometry')));
        if (!geometry) {
            const dt = readDtCutout();
            if (isValidCutout(dt))
                geometry = dt;
            else if (dt?.notchRows)
                geometry = deriveNotchBandCutout(dt.notchRows, readTextFile(dir.get_child('modes')));
        }
        if (geometry) {
            if (found)
                return null;
            found = geometry;
        }
    }
    return found;
}

function readCaptureIndicator(connector) {
    for (const dir of findConnectorDirs(connector)) {
        const text = readTextFile(dir.get_child('capture_indicator'));
        if (text !== null)
            return parseCaptureIndicator(text);
    }
    return null;
}

// Puts its child at a place in the top bar, wherever the centre box puts this. The child matches
// the notch band height (as Aurora Top Bar does), even when the theme bar is shorter.
const Island = GObject.registerClass(
class NotchbarIsland extends St.Widget {
    place(x, reserve, height = 0) {
        this._x = x;
        this._height = height;
        this._reserve = reserve;
        this.queue_relayout();
    }

    vfunc_get_preferred_width() {
        return [this._reserve ?? 0, this._reserve ?? 0];
    }

    vfunc_get_preferred_height() {
        return this.get_first_child()?.get_preferred_height(-1) ?? [0, 0];
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const child = this.get_first_child();
        if (!child)
            return;
        const [, width] = child.get_preferred_width(-1);
        const x1 = (this._x ?? 0) - this.get_parent().get_allocation_box().x1 - box.x1;
        child.allocate(new Clutter.ActorBox({x1, y1: 0, x2: x1 + width, y2: this._height || box.y2 - box.y1}));
    }
});

/** Returns the physical built-in cutout info for a logical monitor, or null. */
export function findMonitorCutout(monitor, getLiveIndicator = readCaptureIndicator) {
    if (!monitor)
        return null;

    const manager = global.backend.get_monitor_manager();
    const logicalMonitors = manager?.get_logical_monitors?.() ?? [];
    const logical = logicalMonitors.find(l => l.get_number() === monitor.index);
    if (!logical)
        return null;

    const physicalMonitors = logical.get_monitors();
    if (physicalMonitors.length !== 1 || !physicalMonitors[0].is_builtin())
        return null;

    const connector = physicalMonitors[0].get_connector();
    const transform = typeof logical.get_transform === 'function' ? logical.get_transform() : 0;
    const cutout = readConnectorCutout(connector);
    const projected = projectCutout(cutout, monitor.width, monitor.height, transform);
    if (!projected)
        return null;

    const indicator = transform === 0 ? getLiveIndicator(connector) : null;
    const geometry = applyIndicatorKeepout(projected, indicator);
    const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
    const workAreaOffset = workArea
        ? 2 * (workArea.x - monitor.x) + workArea.width - monitor.width
        : 0;

    return {
        geometry,
        panelWidth: monitor.width,
        workAreaOffset,
    };
}

// Wraps the button around the notch. When Aurora Top Bar is active, uses its cutout and
// coordinates with its split clock; otherwise reads the display cutout directly from sysfs/DT.
export class Notch {
    constructor(settings, button, row, gap, lead, tail, onDateMoved, onViewChanged) {
        this._onViewChanged = onViewChanged;
        Object.assign(this, {_settings: settings, _button: button, _row: row, _gap: gap, _lead: lead, _tail: tail, _onDateMoved: onDateMoved});
        this._island = new Island({y_expand: true});
        this._injections = new InjectionManager();
        this._liveIndicators = new Map();
        this._udevClient = null;
        this._udevSignalId = 0;
        this._appliedPanelHeight = null;

        if (GUdev) {
            try {
                this._udevClient = new GUdev.Client({subsystems: ['drm']});
                this._udevSignalId = this._udevClient.connect('uevent',
                    (_client, action, device) => this._onDrmUevent(action, device));
            } catch {
                this._udevClient = null;
                this._udevSignalId = 0;
            }
        }

        Main.extensionManager.connectObject('extension-state-changed', (_manager, extension) => {
            if (extension.uuid === TOPBAR)
                this._attach(extension);
        }, this);
        settings.connectObject(
            'changed::monitor-views', () => this._attach(Main.extensionManager.lookup(TOPBAR)),
            'changed::wrap-notch', () => this._attach(Main.extensionManager.lookup(TOPBAR)),
            'changed::date-on-left', () => this._onDateSettingChanged(),
            'changed::hide-activities', () => this._syncActivities(),
            this);
        Main.sessionMode.connectObject('updated', () => this._syncActivities(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._attach(Main.extensionManager.lookup(TOPBAR)), this);
        global.display.connectObject('workareas-changed', () => this._read(), this);
        Main.panel.connectObject('notify::text-direction', () => this.sync(), this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this.sync(), this);
        this._attach(Main.extensionManager.lookup(TOPBAR));
        this._syncActivities();
    }

    _onDrmUevent(action, device) {
        if (action !== 'change' || !device)
            return;
        const prop = device.get_property?.('CAPTURE_INDICATOR');
        if (prop) {
            const sysName = device.get_name?.();
            const match = sysName ? /^card[0-9]+-(.+)$/.exec(sysName) : null;
            if (match)
                this._liveIndicators.set(match[1], parseCaptureIndicator(prop));
        } else {
            this._liveIndicators.clear();
        }
        if (!this._topbar)
            this._read();
    }

    _getLiveIndicator(connector) {
        if (this._liveIndicators.has(connector))
            return this._liveIndicators.get(connector);
        const indicator = readCaptureIndicator(connector);
        this._liveIndicators.set(connector, indicator);
        return indicator;
    }

    _findOwnCutout() {
        return findMonitorCutout(
            Main.layoutManager.primaryMonitor,
            connector => this._getLiveIndicator(connector));
    }

    _syncActivities(forceRestore = false) {
        const activities = Main.panel.statusArea.activities?.container;
        if (!activities)
            return;
        const hide = !forceRestore && this._settings.get_boolean('hide-activities');
        if (hide) {
            if (activities.visible) {
                this._hidActivities = true;
                activities.hide();
            }
        } else if (this._hidActivities) {
            this._hidActivities = false;
            activities.show();
        }
    }

    _onDateSettingChanged() {
        this._attach(Main.extensionManager.lookup(TOPBAR));
        this._syncDatePosition();
    }

    _syncDatePosition(forceRestore = false) {
        this._moveDate(forceRestore);
        this._onDateMoved();
    }

    _moveDate(forceRestore) {
        const dateMenu = Main.panel.statusArea.dateMenu;
        const container = dateMenu?.container;
        if (!container)
            return;
        const wantLeft = !forceRestore && (this.emulated || this._settings.get_boolean('date-on-left'));
        const leftBox = Main.panel._leftBox;
        const centerBox = Main.panel._centerBox;
        if (wantLeft) {
            if (container.get_parent() !== leftBox) {
                this._origDateParent = container.get_parent();
                this._origDateIndex = this._origDateParent?.get_children().indexOf(container) ?? -1;
                this._origDateParent?.remove_child(container);
                const activities = Main.panel.statusArea.activities?.container;
                const actIdx = activities && activities.get_parent() === leftBox
                    ? leftBox.get_children().indexOf(activities) : -1;
                leftBox.insert_child_at_index(container, actIdx + 1);
            }
        } else {
            if (container.get_parent() === leftBox) {
                leftBox.remove_child(container);
                const targetParent = this._origDateParent && this._origDateParent.get_stage()
                    ? this._origDateParent : centerBox;
                const children = targetParent.get_children();
                const idx = this._origDateIndex >= 0
                    ? Math.min(this._origDateIndex, children.length) : 0;
                targetParent.insert_child_at_index(container, idx);
            }
            this._origDateParent = null;
            this._origDateIndex = -1;
        }
    }

    _attach(extension) {
        const mode = monitorMode(this._settings, Main.layoutManager.primaryMonitor);
        const changed = this._mode !== mode;
        this._mode = mode;
        this.compact = mode === 'indicator';
        const wrap = mode === 'notch' || (!this.compact && this._settings.get_boolean('wrap-notch'));
        this._wrap = wrap;
        if (changed)
            this._onViewChanged();
        const dateLeft = this._settings.get_boolean('date-on-left');
        const topbar = (wrap || dateLeft) && extension?.state === ExtensionState.ACTIVE ? extension.stateObj : null;
        if (topbar !== this._topbar) {
            this._detach(false);
            if (topbar?._syncLayout && topbar._findActiveCutout) {
                this._topbar = topbar;
                const notch = this;
                if (topbar._getCenterDateMenu) {
                    this._injections.overrideMethod(topbar, '_getCenterDateMenu', original => function () {
                        if (notch.emulated || notch._settings.get_boolean('date-on-left'))
                            return null;
                        return original.call(this);
                    });
                }
                this._injections.overrideMethod(topbar, '_syncLayout', original => function () {
                    original.call(this);
                    notch._read();
                });
            }
        }
        if (this._topbar)
            this._topbar._syncLayout();
        else
            this._read();
    }

    _resetPanelHeight() {
        if (this._appliedPanelHeight !== null) {
            Main.panel.set_height(-1);
            this._appliedPanelHeight = null;
        }
    }

    _syncPanelHeight(minPanelHeight) {
        if (this._topbar || !(minPanelHeight > 0)) {
            this._resetPanelHeight();
            return;
        }
        const target = Math.ceil(minPanelHeight - 1e-6);
        if (target === this._appliedPanelHeight)
            return;
        if (this._appliedPanelHeight === null) {
            const [, natural] = Main.panel.get_preferred_height(-1);
            if (natural > target)
                return;
        }
        Main.panel.set_height(target);
        this._appliedPanelHeight = target;
    }

    _detach(restoreDate = false) {
        const topbar = this._topbar;
        this._topbar = this._cutout = null;
        this._resetPanelHeight();
        if (restoreDate)
            this._syncDatePosition(true);
        this._injections.clear();
        this.sync();
        // Gives the date and time their own places back.
        topbar?._syncLayout();
    }

    _read() {
        const monitor = Main.layoutManager.primaryMonitor;
        const cutout = this._wrap
            ? (this._topbar ? this._topbar._findActiveCutout() : this._findOwnCutout())
            : null;
        // Without a notch this is the privacy dot alone, which has no height for the bar to match.
        this._cutout = cutout?.geometry.minPanelHeight > 0 ? cutout : null;
        this.emulated = !this._cutout && this._mode === 'notch' && !!monitor;
        if (this.emulated) {
            const height = Main.panel.get_preferred_height(-1)[1] || 32;
            const geometry = computeEmulatedCutout(monitor.width, height);
            this._cutout = {geometry, panelWidth: monitor.width, workAreaOffset: 0};
        }
        this._syncDatePosition();
        this.sync();
    }

    _move(box, wrap) {
        const {container} = this._button;
        if (box.contains(container))
            return;
        this._button.menu.close();
        container.get_parent()?.remove_child(container);
        this._island.get_parent()?.remove_child(this._island);
        box.insert_child_at_index(container, 0);
        if (wrap)
            Main.panel._centerBox.add_child(this._island);
        this._gap.visible = wrap;
    }

    sync() {
        this._lead.min_width_set = this._lead.natural_width_set = false;
        this._tail.min_width_set = this._tail.natural_width_set = false;
        if (!this._cutout) {
            this._resetPanelHeight();
            this._move(Main.panel._rightBox, false);
            this._button.menu.setSourceAlignment(0.5);
            return;
        }

        const {geometry, panelWidth, workAreaOffset} = this._cutout;
        const notchHeight = Math.ceil(geometry.minPanelHeight - 1e-6);
        this._syncPanelHeight(this.emulated ? 0 : notchHeight);
        const clock = this._topbar?._splitBox;
        this._move(this._island, true);
        if (!this._button.visible) {
            this._island.place(0, 0);
            clock?.setGeometry(geometry, panelWidth, workAreaOffset);
            return;
        }

        const left = Math.floor(geometry.left - geometry.leftGap);
        const right = Math.ceil(geometry.right + geometry.rightGap);
        this._gap.width = right - left;
        // Equal wings, so that the button is centred on the notch, as its popup is.
        const wing = Math.max(...[this._lead, this._tail].map(actor => actor.get_preferred_width(-1)[1]));
        this._lead.width = this._tail.width = wing;
        const [, width] = this._button.get_preferred_width(-1);
        const [, content] = this._row.get_preferred_width(-1);
        const [, tail] = this._tail.get_preferred_width(-1);
        const beside = this._row.get_theme_node().get_length('spacing') + tail + (width - content) / 2;
        const rtl = this._row.get_text_direction() === Clutter.TextDirection.RTL;
        const start = Math.round(rtl ? left - beside : right + beside - width);
        const end = start + width;
        const middle = (panelWidth + workAreaOffset) / 2;

        // The date and time make room for the button themselves. Without them the island has to.
        this._island.place(start, clock ? 0 : 2 * Math.ceil(Math.max(middle - start, end - middle)),
            notchHeight);
        clock?.setGeometry(
            {...geometry, leftGap: geometry.left - start, rightGap: end - geometry.right},
            panelWidth, workAreaOffset);
        this._button.menu.setSourceAlignment((geometry.center - start) / width);
    }

    destroy() {
        if (this._udevSignalId && this._udevClient) {
            this._udevClient.disconnect(this._udevSignalId);
            this._udevSignalId = 0;
        }
        this._udevClient = null;
        Main.extensionManager.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.panel.disconnectObject(this);
        this._settings.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        this._syncActivities(true);
        this._detach(true);
        this._island.destroy();
    }
}
