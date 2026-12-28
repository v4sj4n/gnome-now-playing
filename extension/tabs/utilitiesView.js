import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {QrCode} from 'resource:///org/gnome/shell/ui/qrCode.js';

import {SECONDARY_OPACITY, briefly, button, sensitive} from '../ui/controls.js';
import {KeepAwakeCard} from '../ui/keepAwakeCard.js';
import {TimerCard} from '../ui/timerCard.js';
import {CalculatorError, calculate} from '../services/calculator.js';
import {KINDS} from '../services/unitConverter.js';
import {entryCategory} from '../services/clipboardRules.js';

const CENTER = Clutter.ActorAlign.CENTER;
const START = Clutter.ActorAlign.START;
const VERTICAL = Clutter.Orientation.VERTICAL;
const NOTE_HEIGHT = 116;
const QR_SIZE = 170;
// With more, the dots get too small for a phone.
const MAX_QR_BYTES = 270;

const TOOLS = [
    {name: 'note', label: 'Notes', icon: 'accessories-text-editor-symbolic'},
    {name: 'calculator', label: 'Calculator', icon: 'accessories-calculator-symbolic'},
    {name: 'units', label: 'Units', file: 'units-symbolic.svg'},
    {name: 'qr', label: 'QR code', file: 'qr-symbolic.svg'},
];

function entry(name, hint) {
    return new St.Entry({
        style_class: 'np-entry',
        hint_text: hint,
        accessible_name: name,
        can_focus: true,
        x_expand: true,
    });
}

function chip(text, name, action) {
    const actor = button(name, action, 'button np-chip', new St.Label({text, x_align: CENTER, y_align: CENTER}));
    actor.toggle_mode = true;
    actor.x_expand = true;
    return actor;
}

function secondary(text = '') {
    const label = new St.Label({text, opacity: SECONDARY_OPACITY, style_class: 'np-secondary'});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return label;
}

/**
 * The utilities tab: a timer and keep awake, and below them one of the tools. They share their
 * state with the other displays through the services; sync() reads it again.
 */
export class UtilitiesView {
    constructor({pomodoro, settings, keepAwake, note, tools, clipboard, icon}) {
        this._note = note;
        this._tools = tools;
        this._clipboard = clipboard;

        this.actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-utilities-view'});
        const top = new St.BoxLayout({style_class: 'np-cards', x_expand: true});
        top.layout_manager.homogeneous = true;
        top.add_child(new TimerCard({pomodoro, settings}, true).actor);
        top.add_child(new KeepAwakeCard({keepAwake}).actor);
        this.actor.add_child(top);

        const tiles = new St.BoxLayout({style_class: 'np-cards', x_expand: true});
        tiles.layout_manager.homogeneous = true;
        this.actor.add_child(tiles);
        const panes = {note: this._buildNote(), calculator: this._buildCalculator(), units: this._buildUnits(), qr: this._buildQr()};
        this._panes = TOOLS.map(({name, label, icon: iconName, file}) => {
            const box = new St.BoxLayout({style_class: 'np-tab-box', x_align: CENTER, x_expand: true});
            const picture = new St.Icon({y_align: CENTER});
            if (file)
                picture.gicon = icon(file);
            else
                picture.icon_name = iconName;
            box.add_child(picture);
            box.add_child(new St.Label({text: label, style_class: 'np-heading', y_align: CENTER}));
            const tile = button(label, () => {
                tools.tool = name;
                this.sync();
                panes[name].focus.grab_key_focus();
            }, 'np-card np-link np-tile', box);
            tile.toggle_mode = true;
            tile.x_expand = true;
            tiles.add_child(tile);
            this.actor.add_child(panes[name].actor);
            return {name, tile, pane: panes[name].actor};
        });

        note.connectObject('changed', () => this._syncNote(), this);
        clipboard.connectObject('changed', () => this._syncQr(), this);
        this.sync();
    }

    _buildNote() {
        const actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card'});
        this._noteEntry = entry('Note', 'Write something down. It saves itself.');
        this._noteEntry.add_style_class_name('np-note');
        const text = this._noteEntry.clutter_text;
        text.set({
            single_line_mode: false,
            activatable: false,
            ellipsize: Pango.EllipsizeMode.NONE,
            line_wrap: true,
            line_wrap_mode: Pango.WrapMode.WORD_CHAR,
            y_align: START,
        });
        text.connect('text-changed', () => {
            this._fitNote();
            if (!this._syncing)
                this._note.set(text.text);
        });
        // The shell keeps Enter for itself, even when the text cannot be activated.
        text.connect('key-press-event', (_text, event) => {
            if (![Clutter.KEY_Return, Clutter.KEY_KP_Enter].includes(event.get_key_symbol()) || !text.editable)
                return Clutter.EVENT_PROPAGATE;
            text.delete_selection();
            text.insert_unichar('\n');
            return Clutter.EVENT_STOP;
        });
        text.connect('cursor-changed', () => this._revealCursor());
        // Not while it is being laid out.
        text.connect('notify::width', () => {
            this._fitId ||= GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._fitId = 0;
                this._fitNote();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._noteScroll = new St.ScrollView({
            style_class: 'np-list',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._noteScroll.vadjustment.connect('changed', () => this._revealCursor());
        const box = new St.BoxLayout({orientation: VERTICAL});
        box.add_child(this._noteEntry);
        this._noteScroll.set_child(box);
        actor.add_child(this._noteScroll);
        this._noteProblem = secondary();
        actor.add_child(this._noteProblem);
        return {actor, focus: this._noteEntry};
    }

    // An entry asks for the height of one line, and then there would be nothing to scroll.
    _fitNote() {
        const text = this._noteEntry.clutter_text;
        if (text.width <= 0 || !this._noteEntry.get_stage())
            return;
        const [, height] = text.get_preferred_height(text.width);
        const node = this._noteEntry.get_theme_node();
        const {scale_factor: scale} = St.ThemeContext.get_for_stage(global.stage);
        // Sets the natural height too: one below the minimum makes Clutter abort the whole session.
        this._noteEntry.height = Math.max(NOTE_HEIGHT * scale, height + node.get_vertical_padding());
    }

    _revealCursor() {
        const text = this._noteEntry.clutter_text;
        if (!text.has_key_focus())
            return;
        const {vadjustment} = this._noteScroll;
        const {origin, size} = text.get_cursor_rect();
        const top = text.get_allocation_box().y1 + origin.y;
        const {value, page_size: page} = vadjustment;
        if (top < value)
            vadjustment.value = top;
        else if (top + size.height > value + page)
            vadjustment.value = top + size.height - page;
    }

    _buildCalculator() {
        const actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card'});
        this._calcEntry = entry('Calculation', 'Type a calculation, such as 45 * 1.2');
        const text = this._calcEntry.clutter_text;
        text.connect('text-changed', () => {
            this._tools.expression = text.text;
            this._syncResult();
        });
        text.connect('activate', () => this._copyResult());
        actor.add_child(this._calcEntry);
        const row = new St.BoxLayout({style_class: 'np-card-row'});
        this._result = new St.Label({style_class: 'np-big', y_align: CENTER, x_expand: true});
        this._result.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        row.add_child(this._result);
        this._copyLabel = new St.Label({text: 'Copy', x_align: CENTER, y_align: CENTER});
        this._copy = button('Copy the result', () => this._copyResult(), 'button np-chip', this._copyLabel);
        row.add_child(this._copy);
        actor.add_child(row);
        this._calcDetail = secondary();
        actor.add_child(this._calcDetail);
        return {actor, focus: this._calcEntry};
    }

    _syncResult() {
        const {expression, earlier} = this._tools;
        this._value = '';
        let problem = '';
        try {
            this._value = calculate(expression);
        } catch (error) {
            if (!(error instanceof CalculatorError))
                throw error;
            problem = error.message;
        }
        this._result.text = this._value || '—';
        this._calcDetail.text = problem || (earlier && earlier !== this._equation ? `Earlier: ${earlier}` : 'Press Enter to copy the result');
        sensitive(this._copy, !!this._value);
    }

    get _equation() {
        return `${this._tools.expression.trim()} = ${this._value}`;
    }

    _copyResult() {
        if (!this._value)
            return;
        this._tools.earlier = this._equation;
        this._syncResult();
        this._copyText(this._value, this._copyLabel);
    }

    _buildUnits() {
        const {converter} = this._tools;
        const actor = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-card'});
        const act = change => () => {
            change();
            this._syncUnits();
        };
        const kinds = new St.BoxLayout({style_class: 'np-card-row np-units'});
        this._kindChips = new Map(KINDS.map(({name, label}) => {
            const kind = chip(label, label, act(() => converter.setKind(name)));
            kinds.add_child(kind);
            return [name, kind];
        }));
        actor.add_child(kinds);

        this._unitsEntry = entry('Amount to convert', 'Type an amount, or 10 km to mi');
        const text = this._unitsEntry.clutter_text;
        text.connect('text-changed', () => {
            if (this._syncing)
                return;
            converter.type(text.text);
            this._syncUnits();
        });
        text.connect('activate', () => this._copyUnits());
        actor.add_child(this._unitsEntry);

        const unitRow = (label, set) => {
            const row = new St.BoxLayout({style_class: 'np-card-row np-units'});
            row.add_child(new St.Label({
                text: label, style_class: 'np-secondary np-units-side', opacity: SECONDARY_OPACITY, y_align: CENTER,
            }));
            const box = new St.BoxLayout({style_class: 'np-card-row', x_expand: true});
            row.add_child(box);
            actor.add_child(row);
            return {box, chips: new Map(), label, set};
        };
        this._unitRows = [
            unitRow('From', unit => converter.setFrom(unit)),
            unitRow('To', unit => converter.setTo(unit)),
        ];

        const row = new St.BoxLayout({style_class: 'np-card-row'});
        this._unitsResult = new St.Label({style_class: 'np-big', y_align: CENTER, x_expand: true});
        this._unitsResult.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        row.add_child(this._unitsResult);
        row.add_child(button('Swap the units', act(() => converter.swap()), 'button np-chip',
            new St.Label({text: 'Swap', x_align: CENTER, y_align: CENTER})));
        this._unitsCopyLabel = new St.Label({text: 'Copy', x_align: CENTER, y_align: CENTER});
        this._unitsCopy = button('Copy the converted amount', () => this._copyUnits(), 'button np-chip', this._unitsCopyLabel);
        row.add_child(this._unitsCopy);
        actor.add_child(row);
        this._unitsDetail = secondary();
        actor.add_child(this._unitsDetail);
        return {actor, focus: this._unitsEntry};
    }

    _syncUnits() {
        const {converter} = this._tools;
        this._setText(this._unitsEntry, converter.text);
        for (const [name, kind] of this._kindChips)
            kind.checked = name === converter.kind;
        if (this._shownKind !== converter.kind) {
            this._shownKind = converter.kind;
            const {units} = KINDS.find(({name}) => name === converter.kind);
            for (const {box, chips, label, set} of this._unitRows) {
                box.destroy_all_children();
                chips.clear();
                for (const [unit] of units) {
                    const actor = chip(unit, `${label} ${unit}`, () => {
                        set(unit);
                        this._syncUnits();
                    });
                    box.add_child(actor);
                    chips.set(unit, actor);
                }
            }
        }
        const [from, to] = this._unitRows;
        for (const [unit, actor] of from.chips)
            actor.checked = unit === converter.from;
        for (const [unit, actor] of to.chips)
            actor.checked = unit === converter.to;

        this._converted = '';
        let problem = '';
        try {
            this._converted = converter.result;
        } catch (error) {
            if (!(error instanceof CalculatorError))
                throw error;
            problem = error.message;
        }
        this._unitsResult.text = this._converted ? `${this._converted} ${converter.to}` : '—';
        this._unitsDetail.text = problem || 'Press Enter to copy the result';
        sensitive(this._unitsCopy, !!this._converted);
    }

    _copyUnits() {
        if (this._converted)
            this._copyText(this._converted, this._unitsCopyLabel);
    }

    _copyText(text, label) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
        briefly(label, () => {
            label.text = 'Copied';
        }, () => {
            label.text = 'Copy';
        });
    }

    _buildQr() {
        const actor = new St.BoxLayout({style_class: 'np-card np-qr-card'});
        // The shell draws it dark on white, with the margin that scanners need.
        const {scale_factor: scale} = St.ThemeContext.get_for_stage(global.stage);
        this._qr = new QrCode({width: QR_SIZE * scale, height: QR_SIZE * scale, y_align: CENTER});
        actor.add_child(this._qr);
        const side = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-qr-side', x_expand: true, y_align: CENTER});
        this._qrEntry = entry('Text of the QR code', 'Type a link or a text');
        const text = this._qrEntry.clutter_text;
        text.connect('text-changed', () => {
            if (this._syncing)
                return;
            // Emptied, it follows the last link again, but not while still being typed in.
            this._tools.qrText = text.text;
            this._syncQr();
        });
        text.connect('key-focus-out', () => {
            if (this._tools.qrText === '') {
                this._tools.qrText = null;
                this._syncQr();
            }
        });
        side.add_child(this._qrEntry);
        this._qrDetail = secondary();
        side.add_child(this._qrDetail);
        actor.add_child(side);
        return {actor, focus: this._qrEntry};
    }

    _setText(widget, text) {
        if (widget.text === text)
            return;
        this._syncing = true;
        widget.text = text;
        this._syncing = false;
    }

    _syncNote() {
        this._setText(this._noteEntry, this._note.text);
        sensitive(this._noteEntry.clutter_text, this._note.ready);
        this._noteEntry.clutter_text.editable = this._note.ready;
        this._noteProblem.text = this._note.problem;
        this._noteProblem.visible = !!this._note.problem;
    }

    _syncQr() {
        const link = this._clipboard.getEntries()
            .filter(item => entryCategory(item) === 'link')
            .reduce((last, item) => !last || item.createdAtMs > last.createdAtMs ? item : last, null)?.text ?? '';
        const {qrText} = this._tools;
        const text = qrText ?? link;
        this._setText(this._qrEntry, text);
        const tooLong = new TextEncoder().encode(text).length > MAX_QR_BYTES;
        this._qr.visible = !!text.trim() && !tooLong;
        if (this._qr.visible && this._qr.text !== text)
            this._qr.text = text;
        this._qrDetail.text = tooLong ? 'Too long for a code that a phone can read'
            : !text ? 'Copy a link, and its code appears here'
                : qrText === null ? 'The last link you copied' : 'Scan it with the camera of your phone';
    }

    sync() {
        for (const {name, tile, pane} of this._panes) {
            tile.checked = pane.visible = name === this._tools.tool;
        }
        this._setText(this._calcEntry, this._tools.expression);
        this._syncResult();
        this._syncUnits();
        this._syncNote();
        this._syncQr();
    }

    destroy() {
        this._note.disconnectObject(this);
        this._clipboard.disconnectObject(this);
        if (this._fitId)
            GLib.source_remove(this._fitId);
        this._fitId = 0;
        this.actor.destroy();
    }
}
