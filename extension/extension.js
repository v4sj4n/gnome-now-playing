import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Artwork} from './artwork.js';
import {Hint} from './hint.js';
import {Notch} from './notch.js';
import {Cover, Panel} from './panel.js';
import {Players} from './players.js';
import {Spectrum} from './spectrum.js';
import {Title} from './title.js';
import {Visualizer} from './visualizer.js';
import {WeatherIndicator} from './weatherIndicator.js';
import {AgentAggregator} from './services/agentAggregator.js';
import {ClipboardStore} from './services/clipboardStore.js';
import {ProviderStats} from './services/providerStats.js';
import {PomodoroTimer} from './services/pomodoroTimer.js';
import {SysStatsService} from './services/sysStatsService.js';
import {WeatherService} from './services/weatherService.js';
import {formatElapsedMinutes, getDotBadges, rankPriority} from './services/pillPriority.js';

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
        this.aggregator = new AgentAggregator(this.settings);
        this.providers = new ProviderStats();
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
            gicon: new Gio.FileIcon({file: this.dir.get_child('icons').get_child('agent-symbolic.svg')}),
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
            aggregator: this.aggregator,
            providers: this.providers,
            agentIcon: this.aiIcon.gicon,
        });

        const origToggle = this.button.menu.toggle.bind(this.button.menu);
        this.button.menu.toggle = () => {
            if (this.button.menu.isOpen && this._hoverOpened &&
                GLib.get_monotonic_time() - this._hoverOpenedAt < CLICK_GUARD_US)
                return;
            origToggle();
        };

        this.players.connect('changed', () => this._update());
        this.players.connect('sources', () => this.panel.syncSources());
        this.players.connect('position', () => this.panel.updateTime());
        this.artwork.connect('changed', () => this._updateCover());
        this.pomodoro.connect('tick', () => this._updatePill());
        this.pomodoro.connect('state-changed', () => this._updatePill());
        this.aggregator.connect('changed', () => this._updatePill());
        this.button.menu.connect('open-state-changed', (_menu, open) => {
            if (open && PRIORITY_TABS[this._priority])
                this.panel.setTab(PRIORITY_TABS[this._priority]);
            this._syncHoverWatch(open);
            this._syncMotion();
            this.panel.sync();
            this.panel.syncSources();
        });
        this.button.connect('notify::hover', () => this._onButtonHover());
        this.button.connect('notify::mapped', () => this._syncMotion());
        this.button.connect('destroy', () => this._dispose());
        this.gap.connect('notify::visible', () => this._syncTitle());
        this.settings.connectObject(
            'changed::show-title', () => this._syncTitle(),
            'changed::hover-expand', () => this._onHoverSettingChanged(),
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
        if (ai)

        // Right wing: the visualizer for media, a text label otherwise.
        this.visualizer.actor.visible = media;
        this.pillLabel.visible = ai || pomodoro;
        if (ai)
            this.pillLabel.text = formatElapsedMinutes(aiSession.startedAtMs);
        else if (pomodoro)
            this.pillLabel.text = clock(this.pomodoro.remainingSeconds);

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
        this._syncDots(getDotBadges({mediaPlaying, pomodoroRunning, primaryPriority: priority}));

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

    _updateCover() {
        this.cover.sync(this.artwork);
        this.visualizer.actor.style = `-np-accent: ${this.artwork.accent};`;
        this.panel.updateCover(this.artwork);
    }

    // Only a button around the notch has the gap, and there the hint shows the title.
    _syncTitle() {
        // Around the notch an idle button is only a black bar that continues it.
        const idle = this._priority === 'idle';
        if (idle)
            this.statusIcon.visible = !this.gap.visible;
        if (idle && this.gap.visible)
            this.button.add_style_class_name('np-idle');
        else
            this.button.remove_style_class_name('np-idle');
        this.title.visible = !this.gap.visible && this.settings.get_boolean('show-title');
        this._syncMotion();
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
        this.notch?.destroy();
        this.notch = null;
        this.weatherIndicator?.destroy();
        this.weatherIndicator = null;
        this.button?.destroy();
    }

    _dispose() {
        this._clearHoverTimers();
        if (this._pillRefreshId) {
            GLib.source_remove(this._pillRefreshId);
            this._pillRefreshId = 0;
        }
        global.display.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        St.Settings.get().disconnectObject(this);
        this.settings.disconnectObject(this);
        this.hint.destroy();
        this.visualizer.stop();
        this.artwork.destroy();
        this.spectrum.destroy();
        this.players.destroy();
        this.pomodoro.destroy();
        this.weather.destroy();
        this.clipboard.destroy();
        this.sysStats.destroy();
        this.aggregator.destroy();
        this.providers.destroy();
        this.button = this.title = this.cover = this.gap = this.hint = this.panel = this.visualizer = null;
        this.aiIcon = this.statusIcon = this.lead = this.tail = this.pillLabel = this.dots = null;
        this.artwork = this.spectrum = this.players = this.settings = null;
        this.pomodoro = this.weather = this.clipboard = this.sysStats = this.aggregator = this.providers = null;
    }
}
