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
import {Flight} from './flight.js';
import {Hint} from './hint.js';
import {LiquidDrop} from './liquidDrop.js';
import {Notch} from './notch.js';
import {Cover, Panel} from './panel.js';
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
import {FanControlService} from './services/fanControlService.js';
import {ShelfStore} from './services/shelfStore.js';
import {SysStatsService} from './services/sysStatsService.js';
import {WeatherService} from './services/weatherService.js';
import {formatElapsedMinutes, getDotBadges, rankPriority} from './services/pillPriority.js';
import {transferStatus} from './services/shelfRules.js';
import {providerIconName} from './services/t3code.js';

const HOVER_OPEN_DELAY_MS = 80;
const HOVER_CHECK_INTERVAL_MS = 100;
const HOVER_CLOSE_DELAY_US = 260_000;
const CLICK_GUARD_US = 500_000;
// The aggregator has no reason to emit when only the elapsed minutes change, so the
// pill refreshes itself on a slow timer while an AI session owns it.
const PILL_REFRESH_SECONDS = 30;
const POMODORO_ICON = 'alarm-symbolic';
const IDLE_ICON = 'view-grid-symbolic';
// The popup opens on what the button is showing; while idle it keeps the last tab.
const PRIORITY_TABS = {'ai-waiting': 'ai', 'ai-working': 'ai', media: 'media', pomodoro: 'utilities'};

// mm:ss, or h:mm:ss past an hour.
function clock(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const pad = n => String(n).padStart(2, '0');
    return `${hours ? hours + ':' + pad(minutes) : minutes}:${pad(Math.floor(seconds) % 60)}`;
}

export default class Notchbar extends Extension {
    enable() {
        this.settings = this.getSettings();
        this.players = new Players();
        this.artwork = new Artwork(this.settings);
        this.spectrum = new Spectrum();
        this.pomodoro = new PomodoroTimer(this.settings);
        this.weather = new WeatherService(this.settings);
        this.clipboard = new ClipboardStore(this.settings);
        this.sysStats = new SysStatsService();
        this.fanControl = new FanControlService();
        this.aggregator = new AgentAggregator(this.settings);
        this.providers = new ProviderStats();
        this.shelf = new ShelfStore();
        this.polydrop = new PolyDrop();
        this._providerIcons = new Map();
        this._priority = 'idle';
        this._dotColors = [];
        this.button = new PanelMenu.Button(0.5, 'Notchbar');
        this.button.add_style_class_name('np-bar-button');

        const row = new St.BoxLayout({style_class: 'np-bar'});
        this.cover = new Cover(this.artwork, true);
        // Both wings are boxes, so that the notch can measure them and make them equally wide.
        this.lead = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER});
        // The left wing swaps between the cover, the AI agent icon and the timer
        // icon; only the one matching the current priority is visible.
        this.aiIcon = new St.Icon({
            gicon: this._providerIcon('custom'),
            style_class: 'np-pill-icon',
            icon_size: 20,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this.statusIcon = new St.Icon({
            style_class: 'np-pill-icon',
            icon_size: 20,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this.title = new Title({style_class: 'np-track', y_align: Clutter.ActorAlign.CENTER});
        this.visualizer = new Visualizer(this.spectrum);
        // The right wing swaps between the visualizer and a text label; the dots come after them.
        this.tail = new St.BoxLayout({style_class: 'np-bar-tail', y_align: Clutter.ActorAlign.CENTER});
        this.pillLabel = new St.Label({
            style_class: 'np-pill-label',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this.dots = new St.BoxLayout({
            style_class: 'np-pill-dots',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        // Pushes the others to the outer end of a wing that is wider than they are.
        this.tail.add_child(new St.Widget({x_expand: true}));
        this.tail.add_child(this.visualizer.actor);
        this.tail.add_child(this.pillLabel);
        this.tail.add_child(this.dots);
        this.lead.add_child(this.cover.actor);
        this.lead.add_child(this.aiIcon);
        this.lead.add_child(this.statusIcon);
        row.add_child(this.lead);
        row.add_child(this.title);
        this.gap = new St.Widget({visible: false});
        row.add_child(this.gap);
        row.add_child(this.tail);
        this.button.add_child(row);
        this.hint = new Hint(this.settings, this.button, this.gap);
        this.panel = new Panel(this.button.menu, this.players, this.artwork, {
            pomodoro: this.pomodoro,
            weather: this.weather,
            clipboard: this.clipboard,
            sysStats: this.sysStats,
            fanControl: this.fanControl,
            aggregator: this.aggregator,
            providers: this.providers,
            shelf: this.shelf,
            polydrop: this.polydrop,
            providerIcon: provider => this._providerIcon(provider),
        });

        this.flight = new Flight([this.lead, this.tail]);
        this.liquidDrop = new LiquidDrop(this.button, this.gap, this.panel, {
            wings: [this.lead, this.tail],
            getPassengers: () => this._wingFlights(),
        });
        this.greeting = new DeviceGreeting(this.button, this.gap);
        this._syncJoycons();
        this._syncBluetooth();
        this.shelfDrop = new ShelfDrop(this.button, uris => this._onFilesDropped(uris).catch(logError));

        const origToggle = this.button.menu.toggle.bind(this.button.menu);
        this.button.menu.toggle = () => {
            if (this.button.menu.isOpen && this._hoverOpened &&
                GLib.get_monotonic_time() - this._hoverOpenedAt < CLICK_GUARD_US)
                return;
            origToggle();
        };

        this.players.connectObject(
            'changed', () => this._update(),
            'sources', () => this.panel.syncSources(),
            'position', () => this.panel.updateTime(),
            this);
        this.artwork.connectObject('changed', () => this._updateCover(), this);
        this.pomodoro.connectObject(
            'tick', () => this._updatePill(),
            'state-changed', () => this._updatePill(),
            this);
        this.aggregator.connectObject('changed', () => this._updatePill(), this);
        this.shelf.connectObject('changed', () => this._updatePill(), this);
        this.polydrop.connectObject('finished', (_polydrop, transfer) =>
            Main.notify(`PolyDrop: ${transfer.device}`, transferStatus(transfer)), this);
        this.button.menu.connectObject('open-state-changed', (_menu, open) => {
            if (open && PRIORITY_TABS[this._priority])
                this.panel.setTab(PRIORITY_TABS[this._priority]);
            this._syncHoverWatch(open);
            this._syncMotion();
            this.panel.sync();
            this.panel.syncSources();
            this._fly(open);
        }, this);
        this.button.connectObject(
            'notify::hover', () => this._onButtonHover(),
            'notify::mapped', () => this._syncMotion(),
            this);
        this.gap.connectObject('notify::visible', () => {
            if (!this.gap.visible) {
                this.flight.reset();
                this.liquidDrop.reset(false);
            }
            this._syncTitle();
        }, this);
        this.settings.connectObject(
            'changed::show-title', () => this._syncTitle(),
            'changed::hover-expand', () => this._onHoverSettingChanged(),
            'changed::pill-priority', () => this._updatePill(),
            'changed::joycon-greeting', () => this._syncJoycons(),
            'changed::device-greeting', () => this._syncBluetooth(),
            this);
        global.display.connectObject('in-fullscreen-changed', () => this._syncMotion(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._syncMotion(), this);
        St.Settings.get().connectObject(
            'notify::enable-animations', () => this._syncMotion(),
            'notify::reduced-motion', () => this._syncMotion(), this);
        Main.panel.addToStatusArea(this.uuid, this.button, 0, 'right');
        this.weatherIndicator = new WeatherIndicator(this.settings, this.weather);
        Main.panel.addToStatusArea(`${this.uuid}-weather`, this.weatherIndicator, -1, 'left');
        this.notch = new Notch(this.settings, this.button, row, this.gap, this.lead, this.tail,
            () => this.weatherIndicator?.place());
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
    async _onFilesDropped(uris) {
        await this.shelf.add(uris);
        if (!this.button)
            return;
        this.button.menu.open(PopupAnimation.FULL);
        this.panel.setTab('shelf');
    }

    // Renders the collapsed pill for whichever task wins the priority ranking:
    // AI waiting/working (agent icon + elapsed minutes + dot badges), media
    // (cover + visualizer), pomodoro (timer icon + remaining time), or idle (the hub icon).
    _updatePill() {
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
        this._priority = priority;

        const ai = priority === 'ai-waiting' || priority === 'ai-working';
        const pomodoro = priority === 'pomodoro';
        const media = priority === 'media';
        const idle = priority === 'idle';

        // Left wing: agent icon, timer icon, or the cover.
        this.cover.actor.visible = media;
        this.aiIcon.visible = ai;
        this.statusIcon.visible = pomodoro || idle;
        this.statusIcon.icon_name = idle ? IDLE_ICON : POMODORO_ICON;

        // Right wing: the visualizer for media, a text label otherwise.
        this.visualizer.actor.visible = media;
        this.pillLabel.visible = ai || pomodoro;
        if (ai) {
            this.aiIcon.gicon = this._providerIcon(aiSession.provider);
            this.pillLabel.text = formatElapsedMinutes(aiSession.startedAtMs);
        } else if (pomodoro) {
            this.pillLabel.text = clock(this.pomodoro.remainingSeconds);
        }

        if (ai) {
            this.title.text = this.hint.text = aiSession.title;
            this.button.accessible_name = [aiSession.title, aiSession.provider].filter(Boolean).join(', ');
        } else if (pomodoro) {
            this.title.text = this.hint.text = 'Pomodoro';
            this.button.accessible_name = `Pomodoro, ${this.pillLabel.text} remaining`;
        } else if (media) {
            this.title.text = this.hint.text = player.title;
            this.button.accessible_name = [player.title, player.artist].filter(Boolean).join(', ');
        } else {
            this.title.text = this.hint.text = '';
            this.button.accessible_name = 'Notchbar';
        }

        // Dot badges for the active tasks that did not win the pill.
        this._syncDots(getDotBadges({
            aiActive: !!aiSession,
            mediaPlaying,
            pomodoroRunning,
            shelfFilled: this.shelf.items.length > 0,
            primaryPriority: priority,
        }));

        this._syncTitle();
        this.notch.sync();
        this._syncMotion();
    }

    _syncDots(colors) {
        const current = this._dotColors;
        if (colors.length === current.length && colors.every((c, i) => c === current[i]))
            return;
        this._dotColors = colors;
        this.dots.visible = colors.length > 0;
        for (const dot of this.dots.get_children())
            dot.destroy();
        for (const color of colors) {
            this.dots.add_child(new St.Widget({
                style_class: 'np-pill-dot',
                style: `width: 6px; height: 6px; border-radius: 3px; background-color: ${color};`,
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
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
        this.cover.sync(this.artwork);
        this.visualizer.accent = this.artwork.accent;
        this.panel.updateCover(this.artwork);
    }

    // Only a button around the notch has the gap, and there the hint shows the title.
    _syncTitle() {
        // Around the notch the button is a black bar that continues it, and nothing else while idle.
        if (this._priority === 'idle')
            this.statusIcon.visible = !this.gap.visible;
        const change = this.gap.visible ? 'add_style_class_name' : 'remove_style_class_name';
        this.button[change]('np-wrapped');
        this.button.menu.actor[change]('np-below-notch');
        this.title.visible = !this.gap.visible && this.settings.get_boolean('show-title');
        this._syncMotion();
    }

    _wingFlights() {
        if (!this.gap.visible)
            return [];
        const flights = [];
        const tab = PRIORITY_TABS[this._priority];
        if (tab) {
            const [lead, tail] = this.panel.landings(tab);
            const shown = wing => wing.find(actor => actor.visible);
            flights.push({from: shown([this.cover.actor, this.aiIcon, this.statusIcon]), ...lead, side: -1});
            flights.push({from: shown([this.visualizer.actor, this.pillLabel]), ...tail, side: 1});
        }
        if (this.dots.visible)
            flights.push({from: this.dots, side: 1});
        return flights;
    }

    // Around the notch, both wings hide on open and travel inside the liquid morph.
    _fly() {
        if (!this.gap.visible)
            return;
        this.liquidDrop.syncPassengers();
    }

    _syncMotion() {
        const player = this.players.current;
        const settings = St.Settings.get();
        const visible = this.button.mapped && !Main.layoutManager.primaryMonitor?.inFullscreen;
        const animate = visible && settings.enable_animations && !settings.reduced_motion;
        // The visualizer only owns the right wing in the media priority, so the
        // spectrum is only listened to while the pill actually shows it.
        const play = !!(animate && this._priority === 'media' && player?.playing && player.title);
        this.artwork.setMode({play, large: this.button.menu.isOpen});
        this.spectrum.listen(play ? player : null);
        this.visualizer.sync(play, animate);
        this.title.sync(play, animate && this.title.visible);
    }

    _clearHoverTimers() {
        if (this._openTimer) {
            GLib.source_remove(this._openTimer);
            this._openTimer = 0;
        }
        if (this._collapseTimer) {
            GLib.source_remove(this._collapseTimer);
            this._collapseTimer = 0;
        }
    }

    _onHoverSettingChanged() {
        if (!this.settings.get_boolean('hover-expand')) {
            this._clearHoverTimers();
            this._hoverOpened = false;
        } else if (this.button.menu.isOpen) {
            this._syncHoverWatch(true);
        }
    }

    _onButtonHover() {
        if (!this.settings?.get_boolean('hover-expand'))
            return;
        if (this.button.hover && !this.button.menu.isOpen) {
            if (!this._openTimer) {
                this._openTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_OPEN_DELAY_MS, () => {
                    this._openTimer = 0;
                    if (this.button?.mapped && this.button.visible && this.button.hover &&
                        !this.button.menu.isOpen && this.settings?.get_boolean('hover-expand')) {
                        this._hoverOpened = true;
                        this._hoverOpenedAt = GLib.get_monotonic_time();
                        this.button.menu.open(PopupAnimation.FULL);
                    }
                    return GLib.SOURCE_REMOVE;
                });
            }
        } else if (!this.button.hover && this._openTimer) {
            GLib.source_remove(this._openTimer);
            this._openTimer = 0;
        }
    }

    _pointerInside() {
        if (this.button.hover || this.button.menu.actor.hover || this.button.menu.box.hover)
            return true;
        const [px, py] = global.get_pointer();
        const inActor = (actor, padX = 0, padTop = 0, padBottom = 0) => {
            if (!actor?.mapped)
                return false;
            const [ax, ay] = actor.get_transformed_position();
            const [aw, ah] = actor.get_transformed_size();
            return px >= ax - padX && px <= ax + aw + padX &&
                   py >= ay - padTop && py <= ay + ah + padBottom;
        };
        return inActor(this.button, 4, 4, 16) || inActor(this.button.menu.actor, 6, 16, 6);
    }

    _syncHoverWatch(open) {
        if (this._collapseTimer) {
            GLib.source_remove(this._collapseTimer);
            this._collapseTimer = 0;
        }
        if (!open) {
            this._hoverOpened = false;
            return;
        }
        if (!this.settings?.get_boolean('hover-expand'))
            return;
        // Track leave only when opened by hover or while the pointer is on the island.
        if (!this._hoverOpened && !this._pointerInside())
            return;
        this._lastInsideTime = GLib.get_monotonic_time();
        this._collapseTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_CHECK_INTERVAL_MS, () => {
            if (!this.button?.menu?.isOpen || !this.settings?.get_boolean('hover-expand')) {
                this._collapseTimer = 0;
                return GLib.SOURCE_REMOVE;
            }
            const now = GLib.get_monotonic_time();
            if (this._pointerInside() || this.panel?.isDragging) {
                this._lastInsideTime = now;
                return GLib.SOURCE_CONTINUE;
            }
            if (now - this._lastInsideTime >= HOVER_CLOSE_DELAY_US) {
                this._collapseTimer = 0;
                this.button.menu.close(PopupAnimation.FULL);
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        this._clearHoverTimers();
        if (this._pillRefreshId) {
            GLib.source_remove(this._pillRefreshId);
            this._pillRefreshId = 0;
        }

        // First, so that nothing below calls back into a half-destroyed extension.
        global.display.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        St.Settings.get().disconnectObject(this);
        this.settings.disconnectObject(this);
        this.players.disconnectObject(this);
        this.artwork.disconnectObject(this);
        this.pomodoro.disconnectObject(this);
        this.aggregator.disconnectObject(this);
        this.shelf.disconnectObject(this);
        this.polydrop.disconnectObject(this);
        this.button.menu.disconnectObject(this);
        this.button.disconnectObject(this);
        this.gap.disconnectObject(this);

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
        this.notch.destroy();
        this.notch = null;
        this.weatherIndicator.destroy();
        this.weatherIndicator = null;
        this.visualizer.stop();
        this.visualizer = null;

        this.aiIcon.destroy();
        this.aiIcon = null;
        this.statusIcon.destroy();
        this.statusIcon = null;
        this.lead.destroy();
        this.lead = null;
        this.gap.destroy();
        this.gap = null;
        this.pillLabel.destroy();
        this.pillLabel = null;
        this.dots.destroy();
        this.dots = null;
        this.tail.destroy();
        this.tail = null;
        // Takes the panel with its menu. The views in there disconnect from the services, so
        // those go after it.
        this.button.destroy();
        this.button = null;
        this.panel = null;
        this.cover = null;
        this.title = null;
        this.hint.destroy();
        this.hint = null;

        this.artwork.destroy();
        this.artwork = null;
        this.spectrum.destroy();
        this.spectrum = null;
        this.players.destroy();
        this.players = null;
        this.pomodoro.destroy();
        this.pomodoro = null;
        this.weather.destroy();
        this.weather = null;
        this.clipboard.destroy();
        this.clipboard = null;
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
