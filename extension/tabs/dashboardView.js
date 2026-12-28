import AccountsService from 'gi://AccountsService';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {greeting} from '../services/greeting.js';
import {countLabel} from '../services/shelfRules.js';
import {button, SECONDARY_OPACITY} from '../ui/controls.js';
import {SystemMeters} from '../ui/systemMeters.js';
import {TimerCard} from '../ui/timerCard.js';
import {dashboardWeather} from '../ui/weather.js';
import {MediaView} from './mediaView.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

function pair(parent, left, right) {
    const row = new St.BoxLayout({style_class: 'np-cards'});
    row.layout_manager.homogeneous = true;
    row.add_child(left);
    row.add_child(right);
    parent.add_child(row);
}

function shortcut(title, icon, action) {
    const line = new St.BoxLayout({style_class: 'np-row-line', x_expand: true});
    line.add_child(new St.Icon({icon_name: icon, style_class: 'np-row-icon np-accent', y_align: CENTER}));
    line.add_child(new St.Label({text: title, style_class: 'np-heading', y_align: CENTER, x_expand: true}));
    const detail = new St.Label({opacity: SECONDARY_OPACITY, style_class: 'np-secondary', y_align: CENTER});
    line.add_child(detail);
    line.add_child(new St.Icon({icon_name: 'go-next-symbolic', style_class: 'np-chevron', y_align: CENTER}));
    const actor = button(title, action, 'np-card np-link np-shortcut', line);
    actor.x_expand = true;
    return {actor, detail};
}

function agentCard({aggregator, panel, providerIcon}) {
    const box = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-agent-summary', x_expand: true, y_expand: true});
    const line = new St.BoxLayout({style_class: 'np-row-line', x_expand: true});
    const icon = new St.Icon({style_class: 'np-row-icon', y_align: CENTER});
    const status = new St.Label({style_class: 'np-caption', x_expand: true});
    line.add_child(icon);
    line.add_child(status);
    line.add_child(new St.Icon({icon_name: 'go-next-symbolic', style_class: 'np-chevron', y_align: CENTER}));
    box.add_child(line);
    const title = new St.Label({style_class: 'np-heading', y_align: CENTER, y_expand: true});
    title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    box.add_child(title);
    const actor = button('AI agents', () => panel.setTab('ai'), 'np-card np-link', box);
    actor.set({x_expand: true, y_align: Clutter.ActorAlign.FILL});
    const sync = () => {
        const sessions = aggregator.getSessions();
        const waiting = sessions.filter(s => s.state === 'waiting');
        const working = sessions.filter(s => s.state === 'working');
        const first = waiting[0] ?? working[0];
        if (first)
            icon.gicon = providerIcon(first.provider);
        else
            icon.icon_name = 'starred-symbolic';
        status.text = waiting.length ? `${waiting.length} waiting for input` :
            working.length ? `${working.length} agent${working.length === 1 ? '' : 's'} working` : 'AI agents';
        title.text = first?.title ?? 'No active agents';
        actor.accessible_name = `AI agents, ${status.text}, ${title.text}`;
    };
    aggregator.connectObject('changed', sync, actor);
    sync();
    return actor;
}

/** Home composes existing controls. No clipboard contents or filenames are shown here. */
export class DashboardView {
    constructor(context) {
        const {panel, clipboard, shelf, settings, openPreferences, sysStats} = context;
        this._sysStats = sysStats;
        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-dashboard'});
        const header = new St.BoxLayout({style_class: 'np-dashboard-header'});
        this._user = AccountsService.UserManager.get_default().get_user(GLib.get_user_name());
        this._greeting = new St.Label({style_class: 'np-dashboard-title', y_align: CENTER, x_expand: true});
        this._greeting.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        header.add_child(this._greeting);
        header.add_child(dashboardWeather(context));
        header.add_child(button('Notchbar settings', () => {
            panel.closeMenu();
            openPreferences();
        }, 'icon-button flat np-small', new St.Icon({icon_name: 'emblem-system-symbolic'})));
        this.actor.add_child(header);

        this._media = new MediaView({...context, edge: true});
        this._media.actor.add_style_class_name('np-card');
        this.actor.add_child(this._media.actor);
        pair(this.actor, new TimerCard(context).actor, agentCard(context));
        this.actor.add_child(new SystemMeters(context).actor);

        const history = shortcut('Clipboard', 'edit-paste-symbolic', () => panel.setTab('clipboard'));
        const files = shortcut('Shelf', 'folder-download-symbolic', () => panel.setTab('shelf'));
        pair(this.actor, history.actor, files.actor);
        const syncHistory = () => {
            history.detail.text = clipboard.paused ? 'Paused' : countLabel(clipboard.getEntries().length);
        };
        const syncShelf = () => {
            files.detail.text = countLabel(shelf.items.length);
        };
        clipboard.connectObject('changed', syncHistory, this.actor);
        settings.connectObject('changed::clipboard-paused', syncHistory, this.actor);
        shelf.connectObject('changed', syncShelf, this.actor);
        syncHistory();
        syncShelf();
    }

    _syncGreeting() {
        const name = this._user?.get_real_name() || GLib.get_real_name();
        const text = greeting(GLib.DateTime.new_now_local().get_hour(), name, GLib.get_user_name());
        if (this._greeting.text !== text)
            this._greeting.text = text;
    }

    start() {
        this._syncGreeting();
        // Reuse the visible dashboard's update cycle across noon and evening.
        this._sysStats.connectObject('updated', () => this._syncGreeting(), this);
        this._sysStats.start(this);
    }

    stop() {
        this._media.stop();
        this._sysStats.disconnectObject(this);
        this._sysStats.stop(this);
    }

    sync() {
        this._media.sync();
        this._media.actor.visible = this._media.hasTrack;
    }

    syncSources() {
        this._media.syncSources();
    }

    updateCover(artwork) {
        this._media.updateCover(artwork);
    }

    updateTime() {
        this._media.updateTime();
    }

    get isDragging() {
        return this._media.isDragging;
    }

    landings(tab) {
        return this._media.landings(tab);
    }

    destroy() {
        this._media.destroy();
        this.actor.destroy();
    }
}
