import GLib from 'gi://GLib';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';

const HOVER_OPEN_DELAY_MS = 80;
const HOVER_CHECK_INTERVAL_MS = 100;
const HOVER_CLOSE_DELAY_US = 260_000;
const CLICK_GUARD_US = 500_000;

/** One hover controller per button. Keep the menu open across the gap, during slider drags and while typing. */
export class PopupHover {
    constructor(button, panel, settings) {
        this.button = button;
        this.panel = panel;
        this.settings = settings;
        this._originalToggle = button.menu.toggle;
        this.button.menu.toggle = () => {
            if (this.button.menu.isOpen && this._hoverOpened &&
                GLib.get_monotonic_time() - this._hoverOpenedAt < CLICK_GUARD_US)
                return;
            this._originalToggle.call(button.menu);
        };

        button.connectObject('notify::hover', () => this._onButtonHover(), this);
        button.menu.connectObject('open-state-changed', (_menu, open) => this._syncHoverWatch(open), this);
        settings.connectObject('changed::hover-expand', () => this._onHoverSettingChanged(), this);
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
            if (this._pointerInside() || this.panel?.isDragging || this.panel?.isTyping) {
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

    destroy() {
        this._clearHoverTimers();
        this.button.menu.toggle = this._originalToggle;
        this.button.menu.disconnectObject(this);
        this.button.disconnectObject(this);
        this.settings.disconnectObject(this);
    }
}
