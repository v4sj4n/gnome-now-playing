import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const TOPBAR = 'aurora-topbar@aurorasilicon.org';

// Puts its child at a place in the top bar, wherever the centre box puts this.
const Island = GObject.registerClass(
class NotchbarIsland extends St.Widget {
    place(x, reserve) {
        this._x = x;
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
        child.allocate(new Clutter.ActorBox({x1, y1: 0, x2: x1 + width, y2: box.y2 - box.y1}));
    }
});

// Wraps the button around the notch while Aurora Top Bar has one in the bar. That extension knows
// the notch and lays out the date and time beside it, so both come from its private methods.
export class Notch {
    constructor(settings, button, row, gap, lead, tail, onDateMoved) {
        Object.assign(this, {_settings: settings, _button: button, _row: row, _gap: gap, _lead: lead, _tail: tail, _onDateMoved: onDateMoved});
        this._island = new Island({y_expand: true});
        this._injections = new InjectionManager();
        Main.extensionManager.connectObject('extension-state-changed', (_manager, extension) => {
            if (extension.uuid === TOPBAR)
                this._attach(extension);
        }, this);
        settings.connectObject(
            'changed::wrap-notch', () => this._attach(Main.extensionManager.lookup(TOPBAR)),
            'changed::date-on-left', () => this._onDateSettingChanged(),
            'changed::hide-activities', () => this._syncActivities(),
            this);
        Main.sessionMode.connectObject('updated', () => this._syncActivities(), this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this.sync(), this);
        this._attach(Main.extensionManager.lookup(TOPBAR));
        this._syncDatePosition();
        this._syncActivities();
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
        this._topbar?._syncLayout();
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
        const wantLeft = !forceRestore && this._settings.get_boolean('date-on-left');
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
        const wrap = this._settings.get_boolean('wrap-notch');
        const dateLeft = this._settings.get_boolean('date-on-left');
        const topbar = (wrap || dateLeft) && extension?.state === ExtensionState.ACTIVE ? extension.stateObj : null;
        if (topbar === this._topbar)
            return;
        this._detach();
        if (!topbar?._syncLayout || !topbar._findActiveCutout)
            return;
        this._topbar = topbar;
        const notch = this;
        if (topbar._getCenterDateMenu) {
            this._injections.overrideMethod(topbar, '_getCenterDateMenu', original => function () {
                if (notch._settings.get_boolean('date-on-left'))
                    return null;
                return original.call(this);
            });
        }
        this._injections.overrideMethod(topbar, '_syncLayout', original => function () {
            original.call(this);
            notch._read();
        });
        topbar._syncLayout();
    }

    _detach() {
        const topbar = this._topbar;
        this._topbar = this._cutout = null;
        this._syncDatePosition(true);
        this._injections.clear();
        this.sync();
        // Gives the date and time their own places back.
        topbar?._syncLayout();
    }

    _read() {
        this._syncDatePosition();
        const wrap = this._settings.get_boolean('wrap-notch');
        const cutout = wrap ? this._topbar._findActiveCutout() : null;
        // Without a notch this is the privacy dot alone, which has no height for the bar to match.
        this._cutout = cutout?.geometry.minPanelHeight > 0 ? cutout : null;
        this.sync();
    }

    _move(box, wrap) {
        const {container} = this._button;
        if (container.get_parent() === box)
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
            this._move(Main.panel._rightBox, false);
            this._button.menu.setSourceAlignment(0.5);
            return;
        }

        const {geometry, panelWidth, workAreaOffset} = this._cutout;
        const clock = this._topbar._splitBox;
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
        this._island.place(start, clock ? 0 : 2 * Math.ceil(Math.max(middle - start, end - middle)));
        clock?.setGeometry(
            {...geometry, leftGap: geometry.left - start, rightGap: end - geometry.right},
            panelWidth, workAreaOffset);
        this._button.menu.setSourceAlignment((geometry.center - start) / width);
    }

    destroy() {
        Main.extensionManager.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        this._settings.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        this._syncActivities(true);
        this._detach();
        this._island.destroy();
    }
}
