import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {BarLevel} from 'resource:///org/gnome/shell/ui/barLevel.js';

import {SECONDARY_OPACITY, button, placeholder} from '../ui/controls.js';
import {formatElapsedMinutes} from '../services/pillPriority.js';
import {formatReset, formatTokens} from '../services/t3code.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

const STATE_LABELS = {
    working: 'Working',
    waiting: 'Needs your input',
    done: 'Done',
    failed: 'Failed',
};

const PROVIDER_NAMES = {
    t3code: 'T3 Code',
    claude: 'Claude',
    codex: 'Codex',
    openai: 'OpenAI',
    mistral: 'Mistral',
    antigravity: 'Antigravity',
    gemini: 'Gemini',
    opencode: 'OpenCode',
    cursor: 'Cursor',
    copilot: 'Copilot',
    kiro: 'Kiro',
    muse: 'Muse',
};

// From here on the bar of a limit is drawn as a warning.
const NEARLY_USED_PERCENT = 90;
const ELAPSED_REFRESH_SECONDS = 30;

// The theme lets a button get lower than the two lines in it. A full list would then squeeze its
// rows before it scrolls, so this one never gets lower than it asks for.
const AgentRow = GObject.registerClass(
class NotchbarAgentRow extends St.BoxLayout {
    vfunc_get_preferred_height(width) {
        const [, natural] = super.vfunc_get_preferred_height(width);
        return [natural, natural];
    }
});

/** The tokens, sessions and cost of one period. */
function usageTile(name, {tokens, sessions, cost}) {
    const tile = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-usage', x_expand: true});
    tile.add_child(new St.Label({text: name, style_class: 'np-caption'}));
    const amount = new St.BoxLayout({style_class: 'np-card-row'});
    amount.add_child(new St.Label({text: formatTokens(tokens), style_class: 'np-big'}));
    amount.add_child(new St.Label({
        text: 'tokens',
        opacity: SECONDARY_OPACITY,
        style_class: 'np-secondary np-usage-unit',
        y_align: Clutter.ActorAlign.END,
    }));
    tile.add_child(amount);
    const detail = new St.BoxLayout();
    detail.add_child(new St.Label({
        text: `${sessions} session${sessions === 1 ? '' : 's'}`,
        opacity: SECONDARY_OPACITY,
        style_class: 'np-secondary np-numeric',
        x_expand: true,
    }));
    if (cost)
        detail.add_child(new St.Label({text: `≈ $${cost.toFixed(2)}`, style_class: 'np-secondary np-numeric'}));
    tile.add_child(detail);
    return tile;
}

/** One bar for each day, with today in full colour at the end. */
function usageChart(days) {
    const box = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-usage', x_expand: true});
    const chart = new St.DrawingArea({
        style_class: 'np-usage-chart',
        x_expand: true,
        accessible_name: `Tokens per day, at most ${formatTokens(Math.max(...days))}`,
    });
    chart.connect('repaint', () => {
        const cr = chart.get_context();
        const [width, height] = chart.get_surface_size();
        const {scale_factor: scale} = St.ThemeContext.get_for_stage(global.stage);
        const {red, green, blue} = chart.get_theme_node().get_foreground_color();
        const max = Math.max(...days, 1);
        const gap = 4 * scale;
        const bar = (width - gap * (days.length - 1)) / days.length;
        days.forEach((tokens, i) => {
            // A day without any is a faint line, so that the row stays whole.
            const tall = tokens ? Math.max(4 * scale, height * tokens / max) : 2 * scale;
            const alpha = !tokens ? 0.25 : i === days.length - 1 ? 1 : 0.55;
            const radius = Math.min(3 * scale, bar / 2, tall / 2);
            const x = i * (bar + gap);
            const y = height - tall;
            cr.setSourceRGBA(red / 255, green / 255, blue / 255, alpha);
            cr.newSubPath();
            cr.arc(x + bar - radius, y + radius, radius, -Math.PI / 2, 0);
            cr.arc(x + bar - radius, height - radius, radius, 0, Math.PI / 2);
            cr.arc(x + radius, height - radius, radius, Math.PI / 2, Math.PI);
            cr.arc(x + radius, y + radius, radius, Math.PI, Math.PI * 1.5);
            cr.closePath();
            cr.fill();
        });
        cr.$dispose();
    });
    box.add_child(chart);
    const legend = new St.BoxLayout();
    for (const [text, expand] of [['30 days ago', true], ['Today', false]])
        legend.add_child(new St.Label({text, opacity: SECONDARY_OPACITY, style_class: 'np-tile-label', x_expand: expand}));
    box.add_child(legend);
    return box;
}

/**
 * The AI hub tab: a card with the limits and usage of a provider, above one row per
 * AgentSession (title, provider, state and elapsed time), newest first. Clicking a row raises its window; a waiting
 * session with a nudge endpoint gets a one-line entry and a send button.
 *
 * Syncs itself on the aggregator's 'changed' signal.
 */
export class AiHubView {
    constructor({aggregator, providers, panel, providerIcon}) {
        this._providers = providers;
        // Null follows the provider that is at work.
        this._chosen = null;
        this._panel = panel;
        this._providerIcon = providerIcon;
        this._aggregator = aggregator;
        this._rows = new Map();

        this.actor = new St.BoxLayout({orientation: VERTICAL, y_expand: true, style_class: 'np-ai-view'});
        this._card = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card', visible: false});
        this.actor.add_child(this._card);
        this._providersId = providers.connect('updated', () => this._syncProvider());
        this._empty = placeholder('starred-symbolic', 'No Active Agents');
        this.actor.add_child(this._empty);
        this._list = new St.BoxLayout({orientation: VERTICAL});
        this._scroll = new St.ScrollView({
            style_class: 'np-list',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
        });
        this._scroll.set_child(this._list);
        this.actor.add_child(this._scroll);

        this._changedId = aggregator.connect('changed', () => this.sync());
        this._timerId = 0;
        this.sync();
    }

    start() {
        if (!this._timerId) {
            this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ELAPSED_REFRESH_SECONDS, () => {
                this._refreshElapsed();
                this._providers.refresh();
                return GLib.SOURCE_CONTINUE;
            });
        }
        this._chosen = null;
        this._providers.refresh();
        this.sync();
    }

    stop() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
    }

    sync() {
        const sessions = this._aggregator.getSessions();
        const seen = new Set();
        sessions.forEach((session, index) => {
            seen.add(session.id);
            let row = this._rows.get(session.id);
            if (!row) {
                row = this._add(session);
                this._rows.set(session.id, row);
            }
            this._updateRow(row, session);
            this._list.set_child_at_index(row.container, index);
        });
        for (const [id, row] of this._rows) {
            if (seen.has(id))
                continue;
            this._rows.delete(id);
            row.container.destroy();
        }
        this._scroll.visible = sessions.length > 0;
        this._empty.visible = !sessions.length;
        this._syncProvider();
    }

    // The provider chosen in the card, or the one of the newest session that is still going.
    _currentProvider() {
        const {list} = this._providers;
        const sessions = this._aggregator.getSessions();
        const session = sessions.find(({state}) => state === 'waiting') ??
            sessions.find(({state}) => state === 'working') ?? sessions[0];
        const active = session?.instance ?? null;
        const provider = list.find(({id}) => id === (this._chosen ?? active)) ??
            list.find(({limits}) => limits.length) ?? list[0];
        const running = session?.state === 'working' || session?.state === 'waiting';
        return {provider, active: running ? active : null, model: provider?.id === active ? session.model : null};
    }

    _syncProvider() {
        const focus = global.stage.key_focus;
        const focused = !!focus && this._card.contains(focus);
        this._card.destroy_all_children();
        const {provider, active, model} = this._currentProvider();
        this._card.visible = !!provider;
        if (!provider)
            return;

        const header = new St.BoxLayout({style_class: 'np-ai-line'});
        this._card.add_child(header);
        header.add_child(new St.Icon({
            gicon: this._providerIcon(provider.provider),
            style_class: 'np-ai-logo',
            y_align: CENTER,
        }));
        const names = new St.BoxLayout({orientation: VERTICAL, y_align: CENTER, x_expand: true});
        header.add_child(names);
        names.add_child(new St.Label({text: provider.name, style_class: 'np-heading'}));
        const detail = [provider.id === active ? 'Active' : '', model?.split('/').pop()].filter(Boolean).join(' · ');
        if (detail)
            names.add_child(new St.Label({text: detail, opacity: SECONDARY_OPACITY, style_class: 'np-secondary'}));
        if (this._providers.list.length > 1) {
            const chips = new St.BoxLayout({style_class: 'np-card-row', y_align: CENTER});
            header.add_child(chips);
            for (const {id, name, provider: logo} of this._providers.list) {
                const chip = button(name, () => {
                    this._chosen = id;
                    this._syncProvider();
                }, 'button np-chip np-provider-chip', new St.Icon({
                    gicon: this._providerIcon(logo),
                    style_class: 'np-provider-chip-icon',
                }));
                chip.checked = id === provider.id;
                chips.add_child(chip);
                if (focused && chip.checked)
                    chip.grab_key_focus();
            }
        }

        for (const {label, usedPercent, resetsAtMs} of provider.limits) {
            const limit = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-monitor-row'});
            const line = new St.BoxLayout();
            line.add_child(new St.Label({text: label, x_expand: true}));
            line.add_child(new St.Label({
                text: [`${Math.round(usedPercent)}% used`, resetsAtMs ? formatReset(resetsAtMs) : '']
                    .filter(Boolean).join(' · '),
                opacity: SECONDARY_OPACITY,
                style_class: 'np-secondary np-numeric',
            }));
            limit.add_child(line);
            limit.add_child(new BarLevel({
                style_class: `slider np-level${usedPercent >= NEARLY_USED_PERCENT ? ' np-nearly-used' : ''}`,
                value: usedPercent / 100,
                x_expand: true,
                accessible_name: `${label} limit`,
            }));
            this._card.add_child(limit);
        }
        if (!provider.limits.length) {
            this._card.add_child(new St.Label({
                text: 'This provider does not report its limits',
                opacity: SECONDARY_OPACITY,
                style_class: 'np-secondary',
            }));
        }

        const {today, month, days} = provider.usage;
        if (month.tokens) {
            const stats = new St.BoxLayout({style_class: 'np-cards', x_expand: true});
            stats.layout_manager.homogeneous = true;
            stats.add_child(usageTile('Today', today));
            stats.add_child(usageTile('Last 30 days', month));
            this._card.add_child(stats);
            this._card.add_child(usageChart(days));
        }
    }

    _add(session) {
        const container = new AgentRow({orientation: VERTICAL});

        const line = new St.BoxLayout({x_expand: true, style_class: 'np-ai-line'});
        const row = button(session.title, () => {
            if (this._aggregator.focusSession(session.id))
                this._panel.closeMenu();
        }, 'button flat np-row', line);

        const icon = new St.Icon({
            gicon: this._providerIcon(session.provider),
            style_class: 'np-ai-icon',
            y_align: CENTER,
        });
        line.add_child(icon);

        const labels = new St.BoxLayout({orientation: VERTICAL, y_align: CENTER, x_expand: true});
        line.add_child(labels);
        const title = new St.Label({style_class: 'np-heading'});
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        labels.add_child(title);
        const state = new St.Label({opacity: SECONDARY_OPACITY});
        labels.add_child(state);

        container.add_child(row);

        // The nudge line only exists for waiting sessions that accept one.
        const nudge = new St.BoxLayout({style_class: 'np-ai-nudge', visible: false});
        const entry = new St.Entry({
            hint_text: 'Reply…',
            x_expand: true,
            y_align: CENTER,
            can_focus: true,
            track_hover: true,
        });
        const send = button('Send nudge', () => this._sendNudge(session.id, entry), 'icon-button flat',
            new St.Icon({icon_name: 'mail-send-symbolic'}));
        entry.clutter_text.connect('activate', () => this._sendNudge(session.id, entry));
        nudge.add_child(entry);
        nudge.add_child(send);
        container.add_child(nudge);

        row.connect('key-focus-in', () => ensureActorVisibleInScrollView(this._scroll, container));
        this._list.add_child(container);
        return {container, row, icon, title, state, nudge, entry, session};
    }

    _updateRow(row, session) {
        row.session = session;
        row.icon.gicon = this._providerIcon(session.provider);
        row.title.text = session.title;
        row.state.style_class = `np-secondary np-ai-${session.state}`;
        row.state.opacity = session.state === 'waiting' ? 255 : SECONDARY_OPACITY;
        this._syncState(row);
        row.nudge.visible = session.state === 'waiting' && !!session.nudgeEndpoint;
    }

    _syncState({row, state, session}) {
        const running = session.state === 'working' || session.state === 'waiting';
        state.text = [
            PROVIDER_NAMES[session.provider],
            STATE_LABELS[session.state],
            running ? formatElapsedMinutes(session.startedAtMs) : '',
            session.model?.split('/').pop(),
        ].filter(Boolean).join(' · ');
        row.accessible_name = `${session.title}, ${state.text}`;
    }

    _refreshElapsed() {
        for (const row of this._rows.values())
            this._syncState(row);
    }

    async _sendNudge(id, entry) {
        const text = entry.get_text().trim();
        if (!text)
            return;
        try {
            if (await this._aggregator.sendNudge(id, text))
                entry.set_text('');
        } catch (error) {
            console.warn(`Notchbar: nudge failed: ${error.message}`);
        }
    }

    destroy() {
        this.stop();
        if (this._changedId) {
            this._aggregator.disconnect(this._changedId);
            this._changedId = 0;
        }
        this._providers.disconnect(this._providersId);
        this._rows.clear();
        this.actor.destroy();
    }
}
