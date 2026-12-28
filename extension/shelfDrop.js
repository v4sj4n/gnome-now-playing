import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {parseUriList} from './services/shelfRules.js';

Gio._promisify(Meta.Selection.prototype, 'transfer_async', 'transfer_finish');

const DND = Meta.SelectionType.SELECTION_DND;
const MIMETYPE = 'text/uri-list';
const MAX_BYTES = 256 * 1024;
const FADE_MS = 150;

/**
 * Takes files that are dragged from an app onto the button, or onto the zone that opens under
 * it. The shell is no drop target for apps: it only sees where the drag is and when it ends.
 * So the list is read while the files are over the zone, and they count as dropped when the
 * drag ends there with the button of the pointer up; Escape ends it with the button down.
 */
export class ShelfDrop {
    constructor(button, onDropped, {
        getPanelBox = () => Main.layoutManager.panelBox,
        getMonitor = () => Main.layoutManager.primaryMonitor,
    } = {}) {
        this._button = button;
        this._getPanelBox = getPanelBox;
        this._getMonitor = getMonitor;
        this._onDropped = onDropped;
        this._cancellable = new Gio.Cancellable();
        this._selection = global.display.get_selection();
        this._hasFiles = false;
        this._uris = null;

        // Reactive, so that the window below it does not take the drop as well.
        this.actor = new St.BoxLayout({
            style_class: 'dash-label np-drop',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            visible: false,
            opacity: 0,
        });
        this.actor.add_child(new St.Icon({
            icon_name: 'folder-download-symbolic',
            x_align: Clutter.ActorAlign.CENTER,
        }));
        this.actor.add_child(new St.Label({text: 'Drop to keep on the shelf', x_align: Clutter.ActorAlign.CENTER}));
        Main.uiGroup.add_child(this.actor);

        global.backend.get_dnd().connectObject(
            'dnd-enter', () => this._onEnter(),
            'dnd-position-change', (_dnd, x, y) => this._onMove(x, y),
            'dnd-leave', () => this._onLeave(),
            this);
    }

    destroy() {
        global.backend.get_dnd().disconnectObject(this);
        this._cancellable.cancel();
        this._button.remove_style_class_name('np-drop-ready');
        this.actor.destroy();
    }

    _onEnter() {
        this._hasFiles = (this._selection.get_mimetypes(DND) ?? []).includes(MIMETYPE);
        this._uris = null;
        if (this._hasFiles)
            this._button.add_style_class_name('np-drop-ready');
    }

    _onMove(x, y) {
        const panelBox = this._getPanelBox();
        const monitor = this._getMonitor();
        if (!this._hasFiles || !this._button.mapped || !panelBox || !monitor)
            return;
        // From the top edge of the screen, so that it cannot be overshot.
        const within = (actor, height) => {
            const [left] = actor.get_transformed_position();
            const [width] = actor.get_transformed_size();
            return x >= left && x < left + width && y >= monitor.y && y < height;
        };
        const over = within(this._button, panelBox.y + panelBox.height) ||
            this._over && within(this.actor, this.actor.y + this.actor.height);
        if (over !== !!this._over)
            this._setOver(over);
    }

    _onLeave() {
        const [, , modifiers] = global.get_pointer();
        const dropped = this._over && !(modifiers & Clutter.ModifierType.BUTTON1_MASK);
        const uris = this._uris;
        this._hasFiles = false;
        this._uris = null;
        this._button.remove_style_class_name('np-drop-ready');
        this._setOver(false);
        if (dropped)
            uris?.then(list => list.length && !this._cancellable.is_cancelled() && this._onDropped(list));
    }

    _setOver(over) {
        this._over = over;
        if (over) {
            this._uris ??= this._read();
            this._place();
            this.actor.show();
        }
        this.actor.ease({
            opacity: over ? 255 : 0,
            duration: FADE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => (this.actor.visible = !!this._over),
        });
    }

    _place() {
        const panelBox = this._getPanelBox();
        const monitor = this._getMonitor();
        const [left] = this._button.get_transformed_position();
        const [buttonWidth] = this._button.get_transformed_size();
        const [, width] = this.actor.get_preferred_width(-1);
        const x = Math.round(left + (buttonWidth - width) / 2);
        this.actor.set_position(
            Math.clamp(x, monitor.x, monitor.x + monitor.width - width), panelBox.y + panelBox.height);
    }

    async _read() {
        const stream = Gio.MemoryOutputStream.new_resizable();
        try {
            await this._selection.transfer_async(DND, MIMETYPE, MAX_BYTES, stream, this._cancellable);
            stream.close(null);
            return parseUriList(new TextDecoder().decode(stream.steal_as_bytes().toArray()));
        } catch (error) {
            if (!this._cancellable.is_cancelled())
                console.warn(`Notchbar: cannot read the dragged files: ${error.message}`);
            return [];
        }
    }
}
