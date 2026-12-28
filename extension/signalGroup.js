// Groups signal connections so they can be disconnected as a unit.
// Prevents the "forgot to disconnect one signal" class of memory leaks.

export class SignalGroup {
    constructor() {
        this._objects = new Set();
        this._destroyed = false;
    }

    /** Connect signals on `obj` with `this` as the owner. Returns this for chaining. */
    connect(obj, ...args) {
        if (this._destroyed)
            return this;
        obj.connectObject(...args, this);
        this._objects.add(obj);
        return this;
    }

    /** Disconnect all signals owned by this group. */
    disconnectAll() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        for (const obj of this._objects) {
            try {
                obj.disconnectObject(this);
            } catch {
                // Object may already be destroyed.
            }
        }
        this._objects.clear();
    }
}
