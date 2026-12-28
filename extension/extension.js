import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Artwork} from './artwork.js';
import {DeviceGreeting} from './deviceGreeting.js';
import {ExtraNotches} from './extraNotches.js';
import {Fingerprints} from './services/fingerprints.js';
import {Flight} from './flight.js';
import {Hint} from './hint.js';
import {LiquidDrop} from './liquidDrop.js';
import {Notch} from './notch.js';
import {Panel} from './panel.js';
import {PopupHover} from './ui/popupHover.js';
import {Pill} from './ui/pill.js';
import {playerAccent} from './ui/playerColors.js';
import {clickable, clock} from './ui/controls.js';
import {Players} from './players.js';
import {ShelfDrop} from './shelfDrop.js';
import {Spectrum} from './spectrum.js';
import {Title} from './title.js';
import {Visualizer} from './visualizer.js';
import {WeatherIndicator} from './weatherIndicator.js';
import {AgentAggregator} from './services/agentAggregator.js';
import {ClipboardStore} from './services/clipboardStore.js';
import {BluetoothDevices} from './services/bluetoothDevices.js';
import {JoyCons} from './services/joycons.js';
import {SIDES} from './services/joyconSettings.js';
import {PolyDrop} from './services/polydrop.js';
import {ProviderStats} from './services/providerStats.js';
import {PomodoroTimer} from './services/pomodoroTimer.js';
import {KeepAwake} from './services/keepAwake.js';
import {NoteStore} from './services/noteStore.js';
import {ToolState} from './services/toolState.js';
import {FanControlService} from './services/fanControlService.js';
import {ShelfStore} from './services/shelfStore.js';
import {SysStatsService} from './services/sysStatsService.js';
import {WeatherService} from './services/weatherService.js';
import {formatElapsedMinutes, getDotBadges, rankPriority} from './services/pillPriority.js';
import {transferStatus} from './services/shelfRules.js';
import {providerIconName} from './services/t3code.js';

// The aggregator has no reason to emit when only the elapsed minutes change, so the
// pill refreshes itself on a slow timer while an AI session owns it.
const PILL_REFRESH_SECONDS = 30;
const POMODORO_ICON = 'alarm-symbolic';

export default class Notchbar extends Extension {
    enable() {
        this.settings = this.getSettings();
        this.players = new Players();
        this.artwork = new Artwork(this.settings);
        this.spectrum = new Spectrum();
        this.fingerprints = new Fingerprints();
        this.spectrum.onLoudness = (player, level, seconds) => this.fingerprints.hear(player, level, seconds);
        this.pomodoro = new PomodoroTimer(this.settings);
        this.weather = new WeatherService(this.settings);
        this.clipboard = new ClipboardStore(this.settings);
        this.keepAwake = new KeepAwake();
        this.note = new NoteStore();
        this.sysStats = new SysStatsService();
        this.fanControl = new FanControlService();
        this.aggregator = new AgentAggregator(this.settings);
        this.providers = new ProviderStats();
        this.shelf = new ShelfStore();
        this.polydrop = new PolyDrop();
        this._providerIcons = new Map();
        this._priority = 'idle';
        this.button = new PanelMenu.Button(0.5, 'Notchbar');
        this.button.add_style_class_name('np-bar-button');
        clickable(this.button);

        this.title = new Title({style_class: 'np-track', y_align: Clutter.ActorAlign.CENTER});
        this.visualizer = new Visualizer(this.spectrum);
        const idleIcon = new Gio.FileIcon({file: this.dir.get_child('icons').get_child('notchbar-symbolic.svg')});
        const providerIcon = provider => this._providerIcon(provider);
        this.pill = new Pill({
            artwork: this.artwork, wave: this.visualizer.actor, providerIcon, idleIcon, title: this.title,
        });
        const {row, lead, tail, gap} = this.pill;
        // Veme mirrors ordinary BoxLayouts onto every display. These buttons have
        // their own per-monitor placement and menu, so do not mirror the row.
        const content = new St.Widget({layout_manager: new Clutter.BinLayout()});
        content.add_child(row);
        this.button.add_child(content);
        this.hint = new Hint(this.settings, this.button, this.pill.gap);
        const panelServices = {
            settings: this.settings,
            fingerprints: this.fingerprints,
            getPriority: () => this._priority,
            openPreferences: () => this.openPreferences(),
            pomodoro: this.pomodoro,
            weather: this.weather,
            clipboard: this.clipboard,
            keepAwake: this.keepAwake,
            note: this.note,
            tools: new ToolState(),
            sysStats: this.sysStats,
            fanControl: this.fanControl,
            aggregator: this.aggregator,
            providers: this.providers,
            shelf: this.shelf,
            polydrop: this.polydrop,
            providerIcon,
            icon: name => new Gio.FileIcon({file: this.dir.get_child('icons').get_child(name)}),
        };
        this.panel = new Panel(this.button.menu, this.players, this.artwork, panelServices);

        this.flight = new Flight([lead, tail]);
        this.liquidDrop = new LiquidDrop(this.button, this.pill.gap, this.panel, {
            wings: [lead, tail],
            getPassengers: () => this.pill.flights(this.panel),
            hasCamera: () => !this.notch?.emulated,
        });
        this.greeting = new DeviceGreeting(this.button, this.pill.gap, {
            getTarget: monitorIndex => this.extraNotches?.getAnchorForMonitor(monitorIndex) ?? null,
        });
        this._syncJoycons();
        this._syncBluetooth();
        this.shelfDrop = new ShelfDrop(this.button, uris => this._onFilesDropped(uris).catch(logError));

        this._hover = new PopupHover(this.button, this.panel, this.settings);

        this.players.connectObject(
            'changed', () => this._update(),
            'sources', () => {
                this.panel.syncSources();
                this.extraNotches?.syncPanels();
            },
            'position', () => {
                this.panel.updateTime();
                this.extraNotches?.updateTime();
            },
            this);
        this.artwork.connectObject('changed', () => this._updateCover(), this);
        this.pomodoro.connectObject(
            'tick', () => this._updatePill(),
            'state-changed', () => this._updatePill(),
            this);
        this.aggregator.connectObject('changed', () => this._updatePill(), this);
        this.keepAwake.connectObject('changed', () => this._updatePill(), this);
        this.shelf.connectObject('changed', () => this._updatePill(), this);
        this.polydrop.connectObject('finished', (_polydrop, transfer) =>
            Main.notify(`PolyDrop: ${transfer.device}`, transferStatus(transfer)), this);
        this.button.menu.connectObject('open-state-changed', (_menu, open) => {
            this._syncMotion();
            this.panel.sync();
            this.panel.syncSources();
            this._fly(open);
        }, this);
        this.button.connectObject(
            'notify::mapped', () => this._syncMotion(),
            this);
        this.pill.gap.connectObject('notify::visible', () => {
            if (!this.pill.gap.visible) {
                this.flight.reset();
                this.liquidDrop.reset(false);
            }
            this._syncTitle();
        }, this);
        this.settings.connectObject(
            'changed::show-title', () => this._syncTitle(),
            'changed::pill-priority', () => this._updatePill(),
            'changed::player-colors', () => this._updateCover(),
            'changed::seek-bar-style', () => this._syncMotion(),
            'changed::joycon-greeting', () => this._syncJoycons(),
            'changed::device-greeting', () => this._syncBluetooth(),
            this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this._updateCover(), this);
        global.display.connectObject('in-fullscreen-changed', () => this._syncMotion(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._syncMotion(), this);
        St.Settings.get().connectObject(
            'notify::enable-animations', () => this._syncMotion(),
            'notify::reduced-motion', () => this._syncMotion(), this);
        Main.panel.addToStatusArea(this.uuid, this.button, 0, 'right');
        this.weatherIndicator = new WeatherIndicator(this.settings, this.weather,
            () => Main.panel.statusArea.dateMenu?.menu.toggle());
        Main.panel.addToStatusArea(`${this.uuid}-weather`, this.weatherIndicator, -1, 'left');
        this.notch = new Notch(this.settings, this.button, row, gap, lead, tail,
            () => this.weatherIndicator?.place(), () => this._syncTitle());
        this.extraNotches = new ExtraNotches({
            settings: this.settings,
            players: this.players,
            artwork: this.artwork,
            visualizer: this.visualizer,
            panelServices,
            providerIcon,
            idleIcon,
            getPillState: () => this._pillState(),
            onFilesDropped: (uris, notch) => this._onFilesDropped(uris, notch).catch(logError),
            onMotionChange: () => this._syncMotion(),
            onMenuStateChanged: (monitorIndex, open) => this.greeting?.onMenuStateChanged(monitorIndex, open),
        });
        this._pillRefreshId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, PILL_REFRESH_SECONDS, () => {
            if (this._priority === 'ai-waiting' || this._priority === 'ai-working')
                this._updatePill();
            return GLib.SOURCE_CONTINUE;
        });
        this._syncTitle();
        this._updateCover();
        this._update();
    }

    _update() {
        const player = this.players.current;
        this.artwork.setTrack(player?.title ? player : null);
        this._updatePill();
        this.panel.sync();
        this.extraNotches?.syncPanels();
    }

    _joyconDevice(sides, name) {
        return {
            id: 'joycon',
            name: name ?? (sides.length > 1 ? 'Joy-Cons' : 'Joy-Con'),
            layers: sides.map(side => ({
                name: side,
                file: this.dir.get_child('icons').get_child(`joycon-${side}.png`),
                size: 154,
                width: 55,
                height: 154,
                shadow: true,
                shine: true,
            })),
        };
    }

    _syncJoycons() {
        if (this.settings.get_boolean('joycon-greeting') === !!this.joycons)
            return;
        if (this.joycons) {
            this.joycons.destroy();
            this.joycons = null;
            return;
        }
        this.joycons = new JoyCons();
        this.joycons.connect('connected', (_joycons, _arrived, connected) =>
            this.greeting.greet(this._joyconDevice(connected)));
        this.joycons.connect('disconnected', (_joycons, removed, kept) => {
            const shown = SIDES.filter(side => removed.includes(side) || kept.includes(side));
            const name = removed.length > 1
                ? 'Joy-Cons'
                : kept.length
                    ? `${removed[0] === 'left' ? 'Left' : 'Right'} Joy-Con`
                    : 'Joy-Con';
            this.greeting.farewell(this._joyconDevice(shown, name), kept);
        });
    }

    _syncBluetooth() {
        if (this.settings.get_boolean('device-greeting') === !!this.bluetooth)
            return;
        if (this.bluetooth) {
            this.bluetooth.destroy();
            this.bluetooth = null;
            return;
        }
        this.bluetooth = new BluetoothDevices(this.settings);
        this.bluetooth.connect('connected', (_bluetooth, device) => this.greeting.greet(device));
        this.bluetooth.connect('disconnected', (_bluetooth, device) => this.greeting.farewell(device));
    }

    // Shows what has just been dropped, on whichever tab the panel would have opened.
    async _onFilesDropped(uris, target = this) {
        await this.shelf.add(uris);
        // Its display may be gone by now.
        if (!target.button)
            return;
        target.button.menu.open(PopupAnimation.FULL);
        target.panel.setTab('shelf');
    }

    _computePillState() {
        const player = this.players.current;
        const mediaPlaying = !!(player?.playing && player.title);
        const sessions = this.aggregator.getSessions();
        const waiting = sessions.find(s => s.state === 'waiting') ?? null;
        const working = sessions.find(s => s.state === 'working') ?? null;
        const aiSession = waiting ?? working;
        const pomodoroRunning = this.pomodoro.running;
        let priority = rankPriority({
            aiWaiting: !!waiting,
            aiWorking: !!working,
            mediaPlaying,
            pomodoroRunning,
            mode: this.settings.get_string('pill-priority'),
        });
        // A paused track keeps the button, or there would be no way to resume it.
        if (priority === 'idle' && player?.title)
            priority = 'media';

        const ai = priority === 'ai-waiting' || priority === 'ai-working';
        const pomodoro = priority === 'pomodoro';
        const media = priority === 'media';
        const labelText = ai
            ? formatElapsedMinutes(aiSession.startedAtMs)
            : pomodoro ? clock(this.pomodoro.remainingSeconds) : '';

        let hintText = '';
        let accessibleName = 'Notchbar';
        if (ai) {
            hintText = aiSession.title;
            accessibleName = [aiSession.title, aiSession.provider].filter(Boolean).join(', ');
        } else if (pomodoro) {
            hintText = 'Pomodoro';
            accessibleName = `Pomodoro, ${labelText} remaining`;
        } else if (media) {
            hintText = player.title;
            accessibleName = [player.title, player.artist].filter(Boolean).join(', ');
        }

        const dotColors = getDotBadges({
            aiActive: !!aiSession,
            mediaPlaying,
            pomodoroRunning,
            shelfFilled: this.shelf.items.length > 0,
            awake: this.keepAwake.active,
            primaryPriority: priority,
        });

        return {
            priority,
            aiSession,
            labelText,
            hintText,
            accessibleName,
            dotColors,
            pomodoroIcon: POMODORO_ICON,
        };
    }

    _pillState() {
        return this._lastPillState ?? this._computePillState();
    }

    // Renders the collapsed pill for whichever task wins the priority ranking:
    // AI waiting/working (agent icon + elapsed minutes + dot badges), media
    // (cover + visualizer), pomodoro (timer icon + remaining time), or idle (the hub icon).
    _updatePill() {
        const state = this._computePillState();
        this._lastPillState = state;
        this._priority = state.priority;
        this.title.text = this.hint.text = state.hintText;
        this.button.accessible_name = state.accessibleName;
        this._syncTitle();
        this.notch.sync();
        this.extraNotches?.updatePill(state);
    }

    _providerIcon(provider) {
        const name = providerIconName(provider);
        let icon = this._providerIcons.get(name);
        if (!icon) {
            icon = new Gio.FileIcon({file: this.dir.get_child('icons').get_child(name)});
            this._providerIcons.set(name, icon);
        }
        return icon;
    }

    _updateCover() {
        this.pill.syncCover(this.artwork);
        this.visualizer.accent = playerAccent(this.settings, this.artwork);
        this.panel.updateCover(this.artwork);
        this.extraNotches?.updateCover(this.artwork);
    }

    // Only a button around the notch has the gap, and there the hint shows the title.
    _syncTitle() {
        const compact = this.notch?.compact ?? false;
        const wrapped = this.pill.gap.visible;
        const change = wrapped ? 'add_style_class_name' : 'remove_style_class_name';
        this.button[change]('np-wrapped');
        this.button.menu.actor[change]('np-below-notch');
        this.title.visible = !wrapped && !compact && this._priority !== 'idle' && this.settings.get_boolean('show-title');
        this.pill.sync(this._pillState(), compact);
        this._syncMotion();
    }

    // Around the notch, both wings hide on open and travel inside the liquid morph.
    _fly() {
        if (!this.pill.gap.visible)
            return;
        this.liquidDrop.syncPassengers();
    }

    _syncMotion() {
        const player = this.players.current;
        const settings = St.Settings.get();
        const primaryVisible = this.button.mapped && !Main.layoutManager.primaryMonitor?.inFullscreen;
        const extraVisible = this.extraNotches?.hasVisibleMedia() ?? false;
        const animate = (primaryVisible || extraVisible) && settings.enable_animations && !settings.reduced_motion;
        // The visualizer only owns the right wing in the media priority, so the
        // spectrum is only listened to while the pill actually shows it.
        const play = !!(animate && this._priority === 'media' && player?.playing && player.title);
        const large = this.button.menu.isOpen || (this.extraNotches?.hasOpenMenu() ?? false);
        this.artwork.setMode({play, large});
        const showSpectrum = play && ((primaryVisible && !this.notch?.compact) || extraVisible);
        // The fingerprint of a song is recorded whatever the bar shows.
        const record = !!(player?.playing && player.title && player.length > 0) &&
            this.settings.get_string('seek-bar-style') === 'fingerprint';
        this.spectrum.listen(showSpectrum || record ? player : null);
        this.visualizer.sync(showSpectrum, animate);
        this.title.sync(play, animate && primaryVisible && this.title.visible);
    }

    disable() {
        this._hover.destroy();
        this._hover = null;
        if (this._pillRefreshId) {
            GLib.source_remove(this._pillRefreshId);
            this._pillRefreshId = 0;
        }

        // First, so that nothing below calls back into a half-destroyed extension.
        global.display.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        St.Settings.get().disconnectObject(this);
        this.settings.disconnectObject(this);
        this.players.disconnectObject(this);
        this.artwork.disconnectObject(this);
        this.pomodoro.disconnectObject(this);
        this.aggregator.disconnectObject(this);
        this.keepAwake.disconnectObject(this);
        this.shelf.disconnectObject(this);
        this.polydrop.disconnectObject(this);
        this.button.menu.disconnectObject(this);
        this.button.disconnectObject(this);
        this.pill.gap.disconnectObject(this);

        this.joycons?.destroy();
        this.joycons = null;
        this.bluetooth?.destroy();
        this.bluetooth = null;
        this.greeting.destroy();
        this.greeting = null;
        this.liquidDrop.destroy();
        this.liquidDrop = null;
        this.flight.destroy();
        this.flight = null;
        this.shelfDrop.destroy();
        this.shelfDrop = null;
        this.extraNotches?.destroy();
        this.extraNotches = null;
        this.notch.destroy();
        this.notch = null;
        this.weatherIndicator.destroy();
        this.weatherIndicator = null;
        this.visualizer.stop();
        this.visualizer = null;

        // Takes the panel with its menu. The views in there disconnect from the services, so
        // those go after it.
        this.button.destroy();
        this.button = null;
        this.panel = null;
        this.pill = null;
        this._lastPillState = null;
        this.title = null;
        this.hint.destroy();
        this.hint = null;

        this.artwork.destroy();
        this.artwork = null;
        this.spectrum.destroy();
        this.spectrum = null;
        this.fingerprints = null;
        this.players.destroy();
        this.players = null;
        this.pomodoro.destroy();
        this.pomodoro = null;
        this.weather.destroy();
        this.weather = null;
        this.clipboard.destroy();
        this.clipboard = null;
        this.keepAwake.destroy();
        this.keepAwake = null;
        this.note.destroy();
        this.note = null;
        this.fanControl.destroy();
        this.fanControl = null;
        this.sysStats.destroy();
        this.sysStats = null;
        this.aggregator.destroy();
        this.aggregator = null;
        this.providers.destroy();
        this.providers = null;
        this.shelf.destroy();
        this.shelf = null;
        this.polydrop.destroy();
        this.polydrop = null;
        this._providerIcons.clear();
        this._providerIcons = null;
        this.settings = null;
    }
}
