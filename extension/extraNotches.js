import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Hint} from './hint.js';
import {LiquidDrop} from './liquidDrop.js';
import {findMonitorCutout} from './notch.js';
import {Panel} from './panel.js';
import {ShelfDrop} from './shelfDrop.js';
import {clickable} from './ui/controls.js';
import {PopupHover} from './ui/popupHover.js';
import {Pill} from './ui/pill.js';
import {monitorMode} from './services/displayMode.js';
import {computeEmulatedCutout} from './services/notchGeometry.js';
import {VEME_ALL_DISPLAYS_KEY, VEME_UUID, loadVemeSettings} from './services/veme.js';
import {WeatherIndicator} from './weatherIndicator.js';

class ExtraNotch {
    constructor(manager, monitor, vemeEntry, compact) {
        this._manager = manager;
        this._monitor = monitor;
        this._vemeBox = vemeEntry.box;
        this._vemePanel = vemeEntry.panel;
        this._settings = manager.settings;
        this.compact = compact;
        this._priority = 'idle';
        this._origClockParent = null;
        this._origClockIndex = -1;
        this._appliedPanelHeight = null;
        this._emulated = true;
        this._destroyed = false;

        this.button = new PanelMenu.Button(0.5, 'Notchbar');
        this.button.add_style_class_name('np-bar-button');
        clickable(this.button);
        Main.panel.menuManager?.addMenu(this.button.menu);
        this._pill = new Pill({
            artwork: manager.artwork,
            wave: manager.visualizer.addActor('np-wave'),
            providerIcon: manager.providerIcon,
            idleIcon: manager.idleIcon,
        });
        const {row, gap, lead, tail} = this._pill;
        this.button.add_child(row);
        if (compact) {
            // First in the pill of the app indicators. Older Veme versions empty that pill
            // when an app comes or goes, so there it gets a pill of its own beside it.
            const shared = this._vemePanel._appButtons ? this._vemePanel._appsPill : null;
            this._chrome = new St.BoxLayout({
                style_class: shared ? '' : 'veme-panel-pill veme-right-pill veme-apps-pill',
                y_expand: true,
            });
            (shared ?? this._vemePanel._rightBox).insert_child_at_index(this._chrome, 0);
        } else {
            this._chrome = new St.Widget({
                style_class: 'np-extra-notch',
                layout_manager: new Clutter.BinLayout(),
                reactive: false,
                visible: false,
            });
            Main.layoutManager.addChrome(this._chrome, {affectsStruts: false, trackFullscreen: true});
            gap.visible = true;
            this.button.add_style_class_name('np-wrapped');
            this.button.menu.actor.add_style_class_name('np-below-notch');
        }
        this.button.set({y_align: Clutter.ActorAlign.FILL, y_expand: true});
        this.button.container.set({y_align: Clutter.ActorAlign.FILL, y_expand: true});
        this._chrome.add_child(this.button.container);

        this._hint = new Hint(this._settings, this.button, this._pill.gap, {
            getPanelBox: () => this._vemeBox,
            getMonitor: () => this._currentMonitor(),
        });

        // Heavy objects (Panel, LiquidDrop) are created lazily on first menu open via
        // _ensureHeavy(), saving memory for monitors whose menu is never opened. ShelfDrop
        // and PopupHover stay eager: file drops and hovering can be what opens it first.
        this.panel = null;
        this._liquidDrop = null;
        this._wings = [lead, tail];

        this._shelfDrop = new ShelfDrop(this.button, uris => manager.onFilesDropped(uris, this), {
            getPanelBox: () => this._vemeBox,
            getMonitor: () => this._currentMonitor(),
        });

        this._hover = new PopupHover(this.button, null, this._settings);

        // Intercept menu.open to create heavy objects just before the first open.
        // LiquidDrop must exist before actor.open is called, since it overrides it.
        const origOpen = this.button.menu.open.bind(this.button.menu);
        this.button.menu.open = animate => {
            this._ensureHeavy();
            origOpen(animate);
        };

        this.button.menu.connectObject('open-state-changed', (_menu, open) => {
            this._manager.onMotionChange();
            this._manager.onMenuStateChanged?.(this._monitor.index, open);
            this.panel?.sync();
            this.panel?.syncSources();
            this._liquidDrop?.syncPassengers();
        }, this);
        this.button.connectObject(
            'notify::mapped', () => this._manager.onMotionChange(),
            this);
        this._vemeBox.connectObject(
            'notify::height', () => this.place(),
            'destroy', () => this._onVemeBoxDestroyed(),
            this);
        if (!compact)
            this._moveClockToLeft();
        this.updateCover(manager.artwork);
        this.applyState(manager.getPillState());
    }

    _ensureHeavy() {
        if (this.panel || this._destroyed)
            return;
        const manager = this._manager;
        this.panel = new Panel(this.button.menu, manager.players, manager.artwork, manager.panelServices);
        this._liquidDrop = new LiquidDrop(this.button, this._pill.gap, this.panel, {
            wings: this._wings,
            getPassengers: () => this._pill.flights(this.panel),
            getPanelBox: () => this._vemeBox,
            hasCamera: () => !this._emulated,
        });
        this._hover.panel = this.panel;
    }

    get isOpen() {
        return !!this.button?.menu?.isOpen;
    }

    get isShowingMedia() {
        const monitor = this._currentMonitor();
        return !!(!this.compact && this.button?.mapped && this._priority === 'media' && !monitor?.inFullscreen);
    }

    _currentMonitor() {
        return Main.layoutManager.monitors.find(m => m.index === this._monitor.index) ?? this._monitor;
    }

    _onVemeBoxDestroyed() {
        this._vemeBox = null;
        this._vemePanel = null;
        this._origClockParent = null;
        this._origClockIndex = -1;
        this._appliedPanelHeight = null;
    }

    // Older Veme versions center the clock. Move it next to Activities so the notch never covers it.
    _moveClockToLeft() {
        const clock = this._vemePanel?._clockButton;
        const leftBox = this._vemePanel?._leftBox;
        if (!clock || !leftBox || clock.get_parent() !== this._vemePanel._centerBox)
            return;
        const parent = clock.get_parent();
        this._origClockParent = parent;
        this._origClockIndex = parent.get_children().indexOf(clock);
        parent.remove_child(clock);
        const activities = this._vemePanel._activitiesButton;
        const actIdx = activities && activities.get_parent() === leftBox
            ? leftBox.get_children().indexOf(activities) : -1;
        leftBox.insert_child_at_index(clock, actIdx + 1);
    }

    _restoreClock() {
        const clock = this._vemePanel?._clockButton;
        const target = this._origClockParent;
        // Current Veme versions keep the clock on the left themselves, so it never moved.
        if (!clock || !target?.get_stage())
            return;
        clock.get_parent()?.remove_child(clock);
        target.insert_child_at_index(clock, Math.min(this._origClockIndex, target.get_n_children()));
        this._origClockParent = null;
        this._origClockIndex = -1;
    }

    _resetPanelHeight() {
        if (this._appliedPanelHeight !== null && this._vemePanel) {
            this._vemePanel.set_height(-1);
            this._appliedPanelHeight = null;
        }
    }

    _syncPanelHeight(targetHeight, isRealCutout) {
        if (!this._vemePanel || !isRealCutout || !(targetHeight > 0)) {
            this._resetPanelHeight();
            return;
        }
        const target = Math.ceil(targetHeight - 1e-6);
        if (target === this._appliedPanelHeight)
            return;
        if (this._appliedPanelHeight === null) {
            const [, natural] = this._vemePanel.get_preferred_height(-1);
            if (natural > target)
                return;
        }
        this._vemePanel.set_height(target);
        this._appliedPanelHeight = target;
    }

    _barHeight() {
        if (this._vemeBox?.height > 0)
            return this._vemeBox.height;
        const natural = this._vemePanel?.get_preferred_height(-1)?.[1] ?? 0;
        if (natural > 0)
            return natural;
        return Main.panel.height > 0 ? Main.panel.height : 32;
    }

    _computeCutout() {
        const monitor = this._currentMonitor();
        if (!monitor)
            return null;
        const real = findMonitorCutout(monitor);
        if (real?.geometry?.minPanelHeight > 0)
            return {geometry: real.geometry, real: true};
        const barHeight = this._barHeight();
        const emulated = computeEmulatedCutout(monitor.width, barHeight);
        return emulated ? {geometry: emulated, real: false} : null;
    }

    place() {
        if (this.compact)
            return;
        if (this._destroyed || !this._vemeBox) {
            this._chrome.hide();
            return;
        }
        const monitor = this._currentMonitor();
        const info = this._computeCutout();
        if (!monitor || !info) {
            this._resetPanelHeight();
            this._chrome.hide();
            return;
        }
        const {geometry, real} = info;
        this._emulated = !real;
        const notchHeight = real
            ? Math.ceil(geometry.minPanelHeight - 1e-6)
            : Math.ceil(this._barHeight() - 1e-6);
        this._syncPanelHeight(notchHeight, real);

        this._pill.lead.min_width_set = this._pill.lead.natural_width_set = false;
        this._pill.tail.min_width_set = this._pill.tail.natural_width_set = false;
        const left = Math.floor(geometry.left - geometry.leftGap);
        const right = Math.ceil(geometry.right + geometry.rightGap);
        this._pill.gap.width = right - left;

        const wing = Math.max(
            this._pill.lead.get_preferred_width(-1)[1],
            this._pill.tail.get_preferred_width(-1)[1]);
        this._pill.lead.width = this._pill.tail.width = wing;

        const [, width] = this.button.get_preferred_width(-1);
        const [, content] = this._pill.row.get_preferred_width(-1);
        const [, tail] = this._pill.tail.get_preferred_width(-1);
        const beside = this._pill.row.get_theme_node().get_length('spacing') + tail + (width - content) / 2;
        const rtl = this._pill.row.get_text_direction() === Clutter.TextDirection.RTL;
        const start = Math.round(rtl ? left - beside : right + beside - width);

        this._chrome.set_position(monitor.x + start, monitor.y);
        this._chrome.set_size(width, notchHeight);
        this.button.set_height(notchHeight);
        // As the shell does for its chrome, which it only checks when fullscreen starts or ends.
        this._chrome.visible = !(global.window_group.visible && monitor.inFullscreen);
        this.button.menu.setSourceAlignment((geometry.center - start) / width);
    }

    applyState(state) {
        if (this._destroyed)
            return;
        this._priority = state.priority;
        this._pill.sync(state, this.compact);
        this._hint.text = state.hintText;
        this.button.accessible_name = state.accessibleName;
        this.place();
    }

    updateCover(artwork) {
        if (this._destroyed)
            return;
        this._pill.syncCover(artwork);
        this.panel?.updateCover(artwork);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._hover.destroy();
        this._hover = null;
        this._shelfDrop.destroy();
        this._shelfDrop = null;
        this.button.menu.disconnectObject(this);
        this.button.disconnectObject(this);
        this._vemeBox?.disconnectObject(this);
        this._resetPanelHeight();
        if (!this.compact)
            this._restoreClock();
        this._liquidDrop?.destroy();
        this._liquidDrop = null;
        this._hint.destroy();
        this._hint = null;
        // The menu manager would keep an open menu as its active one.
        this.button.menu.close({animate: false});
        Main.panel.menuManager?.removeMenu(this.button.menu);
        this.button.destroy();
        this.button = null;
        this.panel = null;
        this._pill = null;
        if (!this.compact)
            Main.layoutManager.removeChrome(this._chrome);
        this._chrome.destroy();
        this._chrome = null;
    }
}

/** Owns a notch or compact indicator for each enabled Veme top bar. */
export class ExtraNotches {
    constructor({
        settings,
        players,
        artwork,
        visualizer,
        panelServices,
        providerIcon,
        idleIcon,
        getPillState,
        onMotionChange,
        onFilesDropped,
        onMenuStateChanged = null,
    }) {
        this.settings = settings;
        this.players = players;
        this.artwork = artwork;
        this.visualizer = visualizer;
        this.panelServices = panelServices;
        this.providerIcon = providerIcon;
        this.idleIcon = idleIcon;
        this.getPillState = getPillState;
        this.onMotionChange = onMotionChange;
        this.onFilesDropped = onFilesDropped;
        this.onMenuStateChanged = onMenuStateChanged;

        this._entries = new Map();
        this._weathers = new Map();
        this._veme = null;
        this._vemeSettings = null;
        this._injections = new InjectionManager();
        this._syncIdle = 0;

        Main.extensionManager.connectObject('extension-state-changed', (_manager, extension) => {
            if (extension.uuid === VEME_UUID)
                this._attachVeme(extension);
        }, this);
        settings.connectObject(
            'changed::monitor-views', () => this.sync(),
            this);
        Main.layoutManager.connectObject('monitors-changed', () => this._queueSync(), this);
        global.display.connectObject('workareas-changed', () => this._placeAll(), this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this._placeAll(), this);

        this._attachVeme(Main.extensionManager.lookup(VEME_UUID));
    }

    _attachVeme(extension) {
        const active = extension?.state === ExtensionState.ACTIVE ? extension.stateObj : null;
        if (active === this._veme) {
            this.sync();
            return;
        }
        this._detachVeme();
        if (active) {
            this._veme = active;
            this._vemeSettings = loadVemeSettings(extension.dir?.get_child('schemas')?.get_path() ?? null);
            this._vemeSettings?.connectObject(
                `changed::${VEME_ALL_DISPLAYS_KEY}`, () => this._queueSync(), this);
            // Disabling another extension makes the shell restart those after it, without a
            // state change. Veme then has new panels.
            const notches = this;
            this._injections.overrideMethod(active, 'enable', original => function () {
                const result = original.call(this);
                notches._reattach = true;
                notches._queueSync();
                return result;
            });
            // Veme now stores ExtraPanels alongside other modules. Older versions
            // expose it directly. Release our children before Veme destroys its bars.
            const extraPanels = active._extraPanels ?? active._modules?.find(
                mod => Array.isArray(mod._panels) && typeof mod.sync === 'function');
            this._extraPanels = extraPanels;
            if (extraPanels?._clearPanels) {
                const manager = this;
                this._injections.overrideMethod(extraPanels, '_clearPanels', original => function () {
                    manager._clearEntries();
                    original.call(this);
                });
            }
            if (extraPanels?.sync) {
                const manager = this;
                this._injections.overrideMethod(extraPanels, 'sync', original => function () {
                    if (!extraPanels._clearPanels)
                        manager._clearEntries();
                    original.call(this);
                    manager._queueSync();
                });
            }
        }
        this.sync();
    }

    _detachVeme() {
        this._vemeSettings?.disconnectObject(this);
        this._vemeSettings = null;
        this._injections.clear();
        this._veme = null;
        this._extraPanels = null;
    }

    _queueSync() {
        if (this._syncIdle)
            return;
        this._syncIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._syncIdle = 0;
            if (this._reattach) {
                this._reattach = false;
                this._detachVeme();
                this._attachVeme(Main.extensionManager.lookup(VEME_UUID));
            } else {
                this.sync();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _placeAll() {
        for (const entry of this._entries.values())
            entry.place();
    }

    _clearEntries() {
        for (const entry of this._entries.values())
            entry.destroy();
        this._entries.clear();
        for (const weather of this._weathers.values())
            weather.destroy();
        this._weathers.clear();
    }

    // Beside the clock of an extra top bar, as on the primary one.
    _syncWeather(monitorIndex, panel) {
        if (!panel._leftBox || this._weathers.has(monitorIndex))
            return;
        const weather = new WeatherIndicator(this.settings, this.panelServices.weather, () =>
            this._extraPanels.toggleMenu(Main.panel.statusArea.dateMenu?.menu, panel._clockButton));
        panel._leftBox.add_child(weather.container);
        this._weathers.set(monitorIndex, weather);
    }

    _vemeExtraPanels() {
        return this._extraPanels?._panels ?? [];
    }

    sync() {
        const vemeActive = !!this._veme;
        const vemeExtraTopBar = this._vemeSettings
            ? this._vemeSettings.get_boolean(VEME_ALL_DISPLAYS_KEY)
            : false;

        if (!vemeActive || !vemeExtraTopBar) {
            this._clearEntries();
            this.onMotionChange();
            return;
        }

        const primaryIndex = Main.layoutManager.primaryIndex;
        const wanted = new Map();
        for (const vemeEntry of this._vemeExtraPanels()) {
            const monitorIndex = vemeEntry?.panel?._monitorIndex;
            if (monitorIndex === undefined || monitorIndex === primaryIndex)
                continue;
            const monitor = Main.layoutManager.monitors.find(m => m.index === monitorIndex);
            if (!monitor || !vemeEntry.box?.get_stage())
                continue;
            this._syncWeather(monitorIndex, vemeEntry.panel);
            const mode = monitorMode(this.settings, monitor);
            const compact = mode === 'indicator' ||
                (mode === 'auto' && !(findMonitorCutout(monitor)?.geometry.minPanelHeight > 0));
            if (compact && !vemeEntry.panel._rightBox)
                continue;
            wanted.set(monitorIndex, {monitor, vemeEntry, compact});
        }

        for (const [index, entry] of [...this._entries]) {
            const target = wanted.get(index);
            if (!target || entry.compact !== target.compact || entry._vemeBox !== target.vemeEntry.box) {
                entry.destroy();
                this._entries.delete(index);
            }
        }

        for (const [index, {monitor, vemeEntry, compact}] of wanted) {
            if (this._entries.has(index)) {
                this._entries.get(index).place();
                continue;
            }
            this._entries.set(index, new ExtraNotch(this, monitor, vemeEntry, compact));
        }
        this.onMotionChange();
    }

    updatePill(state) {
        for (const entry of this._entries.values())
            entry.applyState(state);
    }

    updateCover(artwork) {
        for (const entry of this._entries.values())
            entry.updateCover(artwork);
    }

    syncPanels() {
        for (const entry of this._entries.values()) {
            if (!entry.isOpen)
                continue;
            entry.panel?.sync();
            entry.panel?.syncSources();
        }
    }

    updateTime() {
        for (const entry of this._entries.values()) {
            if (entry.isOpen)
                entry.panel?.updateTime();
        }
    }

    hasOpenMenu() {
        for (const entry of this._entries.values()) {
            if (entry.isOpen)
                return true;
        }
        return false;
    }

    getAnchorForMonitor(monitorIndex) {
        const entry = this._entries.get(monitorIndex);
        if (!entry || !entry._chrome?.visible || !entry._vemeBox)
            return null;
        return {
            monitor: entry._currentMonitor(),
            button: entry.button,
            gap: entry._pill.gap,
            panelBox: entry._vemeBox,
        };
    }

    hasVisibleMedia() {
        for (const entry of this._entries.values()) {
            if (entry.isShowingMedia)
                return true;
        }
        return false;
    }

    destroy() {
        if (this._syncIdle) {
            GLib.source_remove(this._syncIdle);
            this._syncIdle = 0;
        }
        Main.extensionManager.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        this.settings.disconnectObject(this);
        this._clearEntries();
        this._detachVeme();
    }
}
