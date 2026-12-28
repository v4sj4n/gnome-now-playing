import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;
// Of labels that are less important than the ones beside them.
export const SECONDARY_OPACITY = 180;

const BRIEFLY_MS = 1500;
const brief = new WeakMap();

/** Calls `begin`, and `end` a moment later unless the actor is gone by then. */
export function briefly(actor, begin, end) {
    if (!brief.has(actor)) {
        actor.connect('destroy', () => {
            if (brief.get(actor))
                GLib.source_remove(brief.get(actor));
            brief.set(actor, 0);
        });
    } else if (brief.get(actor)) {
        GLib.source_remove(brief.get(actor));
    }
    begin();
    brief.set(actor, GLib.timeout_add(GLib.PRIORITY_DEFAULT, BRIEFLY_MS, () => {
        brief.set(actor, 0);
        end();
        return GLib.SOURCE_REMOVE;
    }));
}

export function clock(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const pad = n => String(n).padStart(2, '0');
    return `${hours ? hours + ':' + pad(minutes) : minutes}:${pad(Math.floor(seconds) % 60)}`;
}

/** Shows the hand over what can be clicked. */
export function clickable(actor) {
    actor.set_cursor_type(Clutter.CursorType.POINTER);
    return actor;
}

/** A button styled by the shell theme; `style` is a list of its classes. */
export function button(name, action, style = 'icon-button flat', child = new St.Icon()) {
    const actor = new St.Button({
        can_focus: true,
        track_hover: true,
        style_class: style,
        accessible_name: name,
        y_align: CENTER,
        child,
    });
    actor.connect('clicked', () => action());
    return clickable(actor);
}

export function sensitive(actor, enabled) {
    actor.reactive = actor.can_focus = enabled;
    actor.opacity = enabled ? 255 : 128;
}

export function mode(actor, state, name, icon) {
    actor.visible = state !== null;
    actor.checked = !!state;
    actor.accessible_name = name;
    actor.child.icon_name = icon;
}

/** What a tab shows in place of its content while there is none. */
export function placeholder(icon, text) {
    const box = new St.BoxLayout({
        orientation: VERTICAL,
        style_class: 'np-placeholder',
        x_expand: true,
        y_expand: true,
        y_align: CENTER,
    });
    // A box packs its children at the top: the two share the spare height, to meet in the middle.
    box.add_child(new St.Icon({
        icon_name: icon,
        x_align: CENTER,
        y_expand: true,
        y_align: Clutter.ActorAlign.END,
    }));
    box.add_child(new St.Label({text, x_align: CENTER, y_expand: true, y_align: Clutter.ActorAlign.START}));
    return box;
}
