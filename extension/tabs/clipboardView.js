import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {SECONDARY_OPACITY, button, sensitive} from '../ui/controls.js';
import {entryCategory, matchesQuery} from '../services/clipboardRules.js';

const CENTER = Clutter.ActorAlign.CENTER;
const START = Clutter.ActorAlign.START;
const VERTICAL = Clutter.Orientation.VERTICAL;
// More does not fit in a row, and a copied text can be long.
const MAX_LABEL = 200;

const CATEGORIES = [
    {name: 'all', label: 'All', empty: 'Copied text, links and images appear here'},
    {name: 'text', label: 'Text', empty: 'No copied text', icon: 'text-x-generic-symbolic'},
    {name: 'link', label: 'Links', empty: 'No copied links', icon: 'insert-link-symbolic'},
    {name: 'image', label: 'Images', empty: 'No copied images'},
];

/** The clipboard tab: what was copied, with a search, and the pinned entries first. */
export class ClipboardView {
    constructor({clipboard, settings, tools, panel, icon}) {
        this._clipboard = clipboard;
        this._settings = settings;
        this._tools = tools;
        this._panel = panel;
        this._icon = icon;

        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-clipboard-view np-card'});
        const header = new St.BoxLayout({style_class: 'np-card-row'});
        this.actor.add_child(header);
        header.add_child(new St.Label({
            text: 'Clipboard',
            style_class: 'np-heading',
            y_align: CENTER,
            x_expand: true,
        }));
        this._category = CATEGORIES[0];
        this._filters = CATEGORIES.map(category => {
            const filter = button(`Show ${category.label.toLowerCase()}`, () => {
                this._category = category;
                this._syncEntries();
            }, 'button np-chip', new St.Label({text: category.label, x_align: CENTER, y_align: CENTER}));
            filter.toggle_mode = true;
            header.add_child(filter);
            return filter;
        });
        this._pause = button('Pause clipboard', () => {
            if (clipboard.paused)
                clipboard.resume();
            else
                clipboard.pause();
            this._syncPause();
        }, 'icon-button flat np-small');
        header.add_child(this._pause);
        this._clear = button('Clear clipboard, except pinned entries',
            () => clipboard.clear().catch(logError), 'icon-button flat np-small');
        this._clear.child.icon_name = 'user-trash-symbolic';
        header.add_child(this._clear);

        this._search = new St.Entry({
            style_class: 'np-entry',
            hint_text: 'Search copied text',
            accessible_name: 'Search copied text',
            can_focus: true,
            x_expand: true,
        });
        this._search.clutter_text.connect('text-changed', () => this._syncEntries());
        this.actor.add_child(this._search);

        this._emptyLabel = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary np-empty',
            x_expand: true,
            x_align: CENTER,
        });
        this.actor.add_child(this._emptyLabel);
        this._scroll = new St.ScrollView({
            style_class: 'np-list',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._rows = new St.BoxLayout({orientation: VERTICAL});
        this._scroll.set_child(this._rows);
        this.actor.add_child(this._scroll);

        clipboard.connectObject('changed', () => this._syncEntries(), this);
        settings.connectObject('changed::clipboard-paused', () => this._syncPause(), this);
        this._syncPause();
        this._syncEntries();
    }

    _syncPause() {
        const {paused} = this._clipboard;
        this._pause.child.icon_name = paused ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic';
        this._pause.accessible_name = paused ? 'Resume clipboard capture' : 'Pause clipboard capture';
    }

    _syncEntries() {
        this._filters.forEach((filter, i) => {
            filter.checked = CATEGORIES[i] === this._category;
        });
        const entries = this._clipboard.getEntries();
        const query = this._search.text.trim();
        const shown = entries.filter(entry => matchesQuery(entry, query) &&
            (this._category.name === 'all' || this._category.name === entryCategory(entry)));
        const pinned = shown.filter(entry => entry.pinned);
        const recent = shown.filter(entry => !entry.pinned);

        // The rows are new ones, so the focus has to be put back on the same thing.
        const focus = global.stage.key_focus;
        const focused = focus && this._rows.contains(focus) ? focus._notchbarKey : null;
        this._rows.destroy_all_children();
        for (const [title, group] of [['Pinned', pinned], ['Recent', recent]]) {
            if (!group.length)
                continue;
            if (pinned.length)
                this._rows.add_child(new St.Label({text: title, style_class: 'np-caption np-list-caption'}));
            for (const entry of group)
                this._rows.add_child(this._row(entry));
        }
        if (focused) {
            const same = this._rows.get_children().flatMap(row => row.get_children())
                .find(actor => actor._notchbarKey === focused);
            (same ?? this._search).grab_key_focus();
        }
        this._scroll.visible = shown.length > 0;
        this._emptyLabel.visible = !shown.length;
        this._emptyLabel.text = query ? 'Nothing found' : this._category.empty;
        sensitive(this._clear, entries.some(entry => !entry.pinned));
    }

    _row(entry) {
        const category = entryCategory(entry);
        const text = entry.type === 'text'
            ? entry.text.slice(0, MAX_LABEL).replace(/\s+/g, ' ').trim()
            : `Image ${entry.width}×${entry.height}`;
        const line = new St.BoxLayout({style_class: 'np-row-line', x_expand: true});
        const icon = new St.Icon({
            style_class: category === 'image' ? 'np-row-thumbnail' : 'np-row-icon',
            y_align: CENTER,
        });
        if (category === 'image')
            icon.gicon = this._clipboard.getThumbnail(entry);
        else
            icon.icon_name = CATEGORIES.find(({name}) => name === category).icon;
        line.add_child(icon);
        const label = new St.Label({text, y_align: CENTER, x_expand: true, x_align: START});
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        line.add_child(label);

        const row = new St.BoxLayout({style_class: 'np-card-row'});
        const add = (key, actor) => {
            actor._notchbarKey = `${key}:${entry.id}`;
            row.add_child(actor);
            return actor;
        };
        add('restore', button(`Copy ${text}`, () => {
            this._clipboard.restoreEntry(entry.id).catch(logError);
        }, 'button flat np-row', line)).x_expand = true;
        if (category === 'link') {
            add('qr', button(`Show ${text} as a QR code`, () => this._tools.showQr(entry.text, this._panel),
                'icon-button flat np-small', new St.Icon({gicon: this._icon('qr-symbolic.svg')})));
        }
        const pin = add('pin', button(entry.pinned ? `Unpin ${text}` : `Pin ${text}`,
            () => this._clipboard.togglePin(entry.id), 'icon-button flat np-small np-pin'));
        pin.child.icon_name = 'view-pin-symbolic';
        if (entry.pinned)
            pin.add_style_class_name('np-pinned');
        return row;
    }

    destroy() {
        this._clipboard.disconnectObject(this);
        this._settings.disconnectObject(this);
        this.actor.destroy();
    }
}
