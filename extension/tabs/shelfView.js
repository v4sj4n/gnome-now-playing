import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {SECONDARY_OPACITY, button, placeholder} from '../ui/controls.js';
import {pickFiles} from '../services/filePicker.js';
import {countLabel, transferStatus} from '../services/shelfRules.js';

const CENTER = Clutter.ActorAlign.CENTER;
const END = Clutter.ActorAlign.END;
const FILL = Clutter.ActorAlign.FILL;
const START = Clutter.ActorAlign.START;
const VERTICAL = Clutter.Orientation.VERTICAL;
const DEVICE_ICONS = {phone: 'phone-symbolic', tablet: 'tablet-symbolic', laptop: 'computer-symbolic'};

// The view may be gone by then, along with its chooser.
function noPicker(error) {
    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
        Main.notifyError('Cannot open the file chooser', error.message);
}

function ellipsized(params) {
    const label = new St.Label(params);
    label.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
    return label;
}

/**
 * The shelf tab: the files that were dropped on the button, and what to do with them. The
 * actions are for the selected files, or for all of them when none is selected.
 */
export class ShelfView {
    constructor({shelf, polydrop, clipboard, panel}) {
        this._shelf = shelf;
        this._polydrop = polydrop;
        this._clipboard = clipboard;
        this._panel = panel;
        this._selected = new Set();
        this._sharing = false;
        this._problem = '';
        this._cancellable = new Gio.Cancellable();
        this._pickers = 0;

        this.actor = new St.BoxLayout({orientation: VERTICAL, y_expand: true, style_class: 'np-shelf-view'});

        this._empty = placeholder('folder-download-symbolic', 'Drag files onto the top bar button');
        this._empty.y_align = END;
        this.actor.add_child(this._empty);

        this._scroll = new St.ScrollView({
            style_class: 'np-list',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._rows = new St.BoxLayout({orientation: VERTICAL});
        this._scroll.set_child(this._rows);
        this.actor.add_child(this._scroll);

        const actions = new St.BoxLayout({style_class: 'np-card-row'});
        this._actions = actions;
        this.actor.add_child(actions);
        this._count = new St.Label({
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary',
            x_expand: true,
            y_align: CENTER,
        });
        actions.add_child(this._count);
        const action = (text, name, callback) => {
            const chip = button(name, callback, 'button np-chip',
                new St.Label({text, x_align: CENTER, y_align: CENTER}));
            actions.add_child(chip);
            return chip;
        };
        action('Add…', 'Add files to the shelf', () => this._add().catch(noPicker));
        this._copy = action('Copy', 'Copy the files, to paste them elsewhere', () => {
            this._clipboard.copyFiles(this._targets());
            this._panel.closeMenu();
        });
        this._move = action('Move…', 'Move the files to a folder', () => this._moveTo().catch(noPicker));
        this._share = action('Share', 'Share the files with a nearby device', () => this._toggleSharing());
        this._share.toggle_mode = true;
        this._clear = action('Clear', 'Take everything off the shelf; the files stay where they are',
            () => shelf.remove(shelf.items.map(item => item.uri)));

        this._devices = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card'});
        this.actor.add_child(this._devices);

        shelf.connectObject('changed', () => this.sync(), this);
        polydrop.connectObject('changed', () => this._syncSharing(), this);
        this.sync();
    }

    start() {
        if (this._running)
            return;
        this._running = true;
        this._shelf.refresh().catch(logError);
        this._polydrop.refresh().catch(error => {
            if (!this._cancellable.is_cancelled())
                console.warn(`Notchbar: cannot look for PolyDrop: ${error.message}`);
        });
    }

    stop() {
        this._running = false;
        if (this._sharing)
            this._toggleSharing();
    }

    _targets() {
        const uris = this._shelf.items.map(item => item.uri);
        return this._selected.size ? uris.filter(uri => this._selected.has(uri)) : uris;
    }

    /** Whether a file chooser is open, which destroying the view would close. */
    get busy() {
        return this._pickers > 0;
    }

    async _pick(title, options) {
        this._pickers++;
        try {
            return await pickFiles(title, options, this._cancellable);
        } finally {
            this._pickers--;
        }
    }

    async _add() {
        this._panel.closeMenu();
        const uris = await this._pick('Add files to the shelf', {});
        if (uris.length)
            await this._shelf.add(uris);
    }

    async _moveTo() {
        const uris = this._targets();
        this._panel.closeMenu();
        const [folder] = await this._pick(`Move ${countLabel(uris.length)} to`, {folder: true});
        if (!folder)
            return;
        const target = Gio.File.new_for_uri(folder);
        const {moved, errors} = await this._shelf.moveTo(uris, target);
        if (errors.length)
            Main.notifyError(`${countLabel(errors.length)} not moved`, errors.join('\n'));
        else
            Main.notify(`Moved ${countLabel(moved.length)}`, `To ${target.get_parse_name()}`);
    }

    _toggleSharing() {
        this._sharing = !this._sharing;
        this._problem = '';
        if (this._sharing)
            this._polydrop.start().catch(error => this._showProblem(error));
        else
            this._polydrop.stop();
        this._syncSharing();
    }

    _showProblem(error) {
        if (this._cancellable.is_cancelled())
            return;
        this._problem = error.message;
        this._syncSharing();
    }

    _send(device) {
        this._problem = '';
        const paths = this._targets().map(uri => GLib.filename_from_uri(uri)[0]);
        this._polydrop.send(device, paths).catch(error => this._showProblem(error));
    }

    sync() {
        const {items} = this._shelf;
        const present = new Set(items.map(item => item.uri));
        for (const uri of this._selected) {
            if (!present.has(uri))
                this._selected.delete(uri);
        }

        this._rows.destroy_all_children();
        for (const item of items)
            this._rows.add_child(this._row(item));
        const empty = !items.length;
        this._empty.visible = empty;
        this._scroll.visible = !empty;
        // An empty shelf is one group in the middle of the tab, with its button below the text.
        this._count.visible = !empty;
        this._actions.x_align = empty ? CENTER : FILL;
        // The placeholder and the button share the spare height, above the one and below the other.
        this._actions.y_expand = empty;
        this._actions.y_align = empty ? START : FILL;
        if (empty)
            this.actor.add_style_class_name('np-shelf-empty');
        else
            this.actor.remove_style_class_name('np-shelf-empty');
        for (const action of [this._copy, this._move, this._clear])
            action.visible = !empty;
        if (empty && this._sharing)
            this._toggleSharing();
        this._syncCount();
        this._syncSharing();
    }

    _row({uri, name, size, folder, icon, thumbnail}) {
        const line = new St.BoxLayout({style_class: 'np-row-line', x_expand: true});
        line.add_child(new St.Icon({
            gicon: thumbnail ? Gio.FileIcon.new(Gio.File.new_for_path(thumbnail)) : icon,
            style_class: thumbnail ? 'np-row-thumbnail' : 'np-row-icon',
            y_align: CENTER,
        }));
        line.add_child(ellipsized({text: name, y_align: CENTER, x_expand: true, x_align: START}));
        line.add_child(new St.Label({
            text: folder ? 'Folder' : GLib.format_size(size),
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary',
            y_align: CENTER,
        }));
        const select = button(`Select ${name}`, () => {
            if (select.checked)
                this._selected.add(uri);
            else
                this._selected.delete(uri);
            this._syncCount();
        }, 'button flat np-row', line);
        select.toggle_mode = true;
        select.x_expand = true;
        select.checked = this._selected.has(uri);

        const remove = button(`Take ${name} off the shelf`, () => this._shelf.remove([uri]),
            'icon-button flat np-small');
        remove.child.icon_name = 'window-close-symbolic';

        const row = new St.BoxLayout({style_class: 'np-card-row'});
        row.add_child(select);
        row.add_child(remove);
        return row;
    }

    _syncCount() {
        const total = this._shelf.items.length;
        const {size} = this._selected;
        this._count.text = size ? `${size} of ${total} selected` : total ? countLabel(total) : '';
    }

    _syncSharing() {
        this._share.visible = this._polydrop.available && this._shelf.items.length > 0;
        this._share.checked = this._sharing;
        this._devices.visible = this._sharing;
        const focused = this._devices.get_children().findIndex(row => row.has_key_focus());
        this._devices.destroy_all_children();
        if (!this._sharing)
            return;
        const {devices} = this._polydrop;
        for (const device of devices)
            this._devices.add_child(this._deviceRow(device));
        const text = this._problem || (devices.length ? '' : 'Looking for nearby devices…');
        if (text) {
            const label = new St.Label({text, style_class: 'np-secondary', x_align: CENTER});
            label.clutter_text.line_wrap = true;
            this._devices.add_child(label);
        }
        if (focused >= 0)
            this._devices.get_child_at_index(focused)?.grab_key_focus();
    }

    _deviceRow(device) {
        const line = new St.BoxLayout({style_class: 'np-row-line', x_expand: true});
        line.add_child(new St.Icon({
            icon_name: DEVICE_ICONS[device.type] ?? 'phone-symbolic',
            style_class: 'np-row-icon',
            y_align: CENTER,
        }));
        line.add_child(ellipsized({text: device.name, y_align: CENTER, x_expand: true, x_align: START}));
        const transfer = this._polydrop.transferTo(device.id);
        const status = device.problem ?? (transfer ? transferStatus(transfer) : '');
        line.add_child(ellipsized({
            text: status,
            opacity: SECONDARY_OPACITY,
            style_class: 'np-secondary np-device-status',
            y_align: CENTER,
        }));
        // Not dimmed when it cannot be used: the status that says why has to be readable.
        const busy = ['waiting', 'transferring'].includes(transfer?.state);
        return button([`Send to ${device.name}`, status].filter(Boolean).join(', '), () => {
            if (!device.problem && !busy)
                this._send(device);
        }, 'button flat np-row', line);
    }

    destroy() {
        this._cancellable.cancel();
        this._shelf.disconnectObject(this);
        this._polydrop.disconnectObject(this);
        this.actor.destroy();
    }
}
