import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {
    clampFanRpm,
    findControllableFanIndices,
    formatFanTarget,
    parseFanLeaseKeepaliveMs,
    parseFanRpm,
} from './fanControlParser.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');

const POLL_INTERVAL_MS = 2000;
const WRITE_DEBOUNCE_MS = 80;
const LEASE_PATH = '/sys/module/macsmc_hwmon/parameters/fan_lease_s';
const DECODER = new TextDecoder();
const ENCODER = new TextEncoder();

async function readText(path, cancellable) {
    const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
    return DECODER.decode(contents);
}

function writeTextSync(path, value) {
    // Sysfs attributes cannot be atomically replaced via a temp file + rename,
    // so open the existing file directly and write from offset 0.
    const file = Gio.File.new_for_path(path);
    const ioStream = file.open_readwrite(null);
    try {
        const out = ioStream.get_output_stream();
        out.write_all(ENCODER.encode(`${value}\n`), null);
        out.flush(null);
    } finally {
        ioStream.close(null);
    }
}

function isWritable(path) {
    try {
        const info = Gio.File.new_for_path(path).query_info(
            'access::can-write', Gio.FileQueryInfoFlags.NONE, null);
        return info.get_attribute_boolean('access::can-write');
    } catch {
        return false;
    }
}

/**
 * Discovers and controls hwmon fan targets (primarily Apple Silicon's
 * macsmc_hwmon, where writing 0 to fan*_target restores automatic SMC control
 * and writing an RPM within [fan*_min, fan*_max] sets a manual target).
 *
 * Polls measured RPM only while started (when the Monitor tab is open). While
 * in manual mode, keeps a lightweight keepalive timer active so the kernel's
 * fan_lease_s watchdog does not drop the fan back to auto while the popup is
 * closed. Restores automatic control on destroy() so disabling the extension
 * never leaves a fan pinned.
 */
export class FanControlService extends EventEmitter {
    constructor() {
        super();
        this._fans = [];
        this._discovered = false;
        this._pollId = 0;
        this._keepaliveId = 0;
        this._writeDebounceId = 0;
        this._keepaliveMs = 45000;
        this._cancellable = null;
        this._sampling = false;

        this._mode = 'auto';
        this._rpm = null;
        this._minRpm = 0;
        this._maxRpm = 0;
        this._targetRpm = 0;
        this._writable = false;
        this._error = null;
    }

    get state() {
        return {
            available: this._fans.length > 0,
            fanCount: this._fans.length,
            mode: this._mode,
            rpm: this._rpm,
            minRpm: this._minRpm,
            maxRpm: this._maxRpm,
            targetRpm: this._targetRpm,
            writable: this._writable,
            error: this._error,
        };
    }

    get active() {
        return this._pollId !== 0;
    }

    start() {
        if (this.active)
            return;
        this._cancellable = new Gio.Cancellable();
        this._sample().catch(logError);
        this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_INTERVAL_MS, () => {
            this._sample().catch(logError);
            return GLib.SOURCE_CONTINUE;
        });
    }

    stop() {
        if (this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = 0;
        }
        this._cancellable?.cancel();
        this._cancellable = null;
    }

    setMode(mode) {
        const next = mode === 'manual' ? 'manual' : 'auto';
        if (!this._fans.length)
            return;

        if (next === 'auto') {
            this._clearWriteDebounce();
            this._stopKeepalive();
            this._mode = 'auto';
            this._error = null;
            this._applyTarget('auto');
            this._emitUpdated();
            return;
        }

        this._writable = this._checkWritable();
        if (!this._writable) {
            this._error = 'Permission required for manual control';
            this._mode = 'auto';
            this._emitUpdated();
            return;
        }

        const initial = this._targetRpm > 0
            ? this._targetRpm
            : (this._rpm ?? Math.round((this._minRpm + this._maxRpm) / 2));
        this._targetRpm = clampFanRpm(initial, this._minRpm, this._maxRpm);
        this._mode = 'manual';
        this._error = null;
        if (this._applyTarget('manual'))
            this._startKeepalive();
        this._emitUpdated();
    }

    setTargetRpm(rpm, immediate = false) {
        if (!this._fans.length)
            return;
        const clamped = clampFanRpm(rpm, this._minRpm, this._maxRpm);
        this._targetRpm = clamped;
        this._error = null;
        this._emitUpdated();

        if (this._mode !== 'manual')
            return;

        if (immediate) {
            this._clearWriteDebounce();
            this._applyTarget('manual');
            this._startKeepalive();
            return;
        }

        this._clearWriteDebounce();
        this._writeDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WRITE_DEBOUNCE_MS, () => {
            this._writeDebounceId = 0;
            if (this._mode === 'manual') {
                this._applyTarget('manual');
                this._startKeepalive();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this.stop();
        this._clearWriteDebounce();
        this._stopKeepalive();
        if (this._mode === 'manual' && this._fans.length && this._writable) {
            for (const fan of this._fans) {
                try {
                    writeTextSync(fan.targetPath, '0');
                } catch {
                    // Best-effort restore to automatic control on disable.
                }
            }
        }
        this._mode = 'auto';
        this.disconnectAll();
    }

    _emitUpdated() {
        this.emit('updated', this.state);
    }

    _checkWritable() {
        return this._fans.length > 0 && this._fans.every(fan => isWritable(fan.targetPath));
    }

    _clearWriteDebounce() {
        if (this._writeDebounceId) {
            GLib.source_remove(this._writeDebounceId);
            this._writeDebounceId = 0;
        }
    }

    _stopKeepalive() {
        if (this._keepaliveId) {
            GLib.source_remove(this._keepaliveId);
            this._keepaliveId = 0;
        }
    }

    _startKeepalive() {
        this._stopKeepalive();
        if (this._mode !== 'manual' || !this._fans.length)
            return;
        this._keepaliveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._keepaliveMs, () => {
            if (this._mode !== 'manual') {
                this._keepaliveId = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (!this._applyTarget('manual')) {
                this._keepaliveId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _applyTarget(mode) {
        const value = formatFanTarget(mode, this._targetRpm, this._minRpm, this._maxRpm);
        try {
            for (const fan of this._fans)
                writeTextSync(fan.targetPath, value);
            this._writable = true;
            this._error = null;
            return true;
        } catch (error) {
            this._writable = this._checkWritable();
            this._mode = 'auto';
            this._stopKeepalive();
            this._error = this._writable
                ? `Failed to set fan speed: ${error.message}`
                : 'Permission required for manual control';
            logError(error, 'Notchbar fan control write failed');
            return false;
        }
    }

    async _sample() {
        if (this._sampling || !this._cancellable)
            return;
        this._sampling = true;
        const cancellable = this._cancellable;
        try {
            if (!this._discovered || !this._fans.length) {
                this._fans = await this._discoverFans(cancellable);
                this._discovered = true;
                this._keepaliveMs = parseFanLeaseKeepaliveMs(
                    await readText(LEASE_PATH, cancellable).catch(() => ''));
            }
            if (cancellable.is_cancelled())
                return;
            if (!this._fans.length) {
                this._emitUpdated();
                return;
            }

            const readings = await Promise.all(this._fans.map(async fan => {
                const [input, minText, maxText] = await Promise.all([
                    readText(fan.inputPath, cancellable).catch(() => ''),
                    readText(fan.minPath, cancellable).catch(() => ''),
                    readText(fan.maxPath, cancellable).catch(() => ''),
                ]);
                return {
                    rpm: parseFanRpm(input),
                    minRpm: parseFanRpm(minText),
                    maxRpm: parseFanRpm(maxText),
                };
            }));
            if (cancellable.is_cancelled())
                return;

            const rpms = readings.map(r => r.rpm).filter(v => v !== null);
            const mins = readings.map(r => r.minRpm).filter(v => v !== null);
            const maxs = readings.map(r => r.maxRpm).filter(v => v !== null);

            this._rpm = rpms.length ? Math.max(...rpms) : null;
            if (mins.length)
                this._minRpm = Math.min(...mins);
            if (maxs.length)
                this._maxRpm = Math.max(...maxs);
            if (this._maxRpm > this._minRpm) {
                if (!this._targetRpm) {
                    const seed = this._rpm ?? Math.round((this._minRpm + this._maxRpm) / 2);
                    this._targetRpm = clampFanRpm(seed, this._minRpm, this._maxRpm);
                } else {
                    this._targetRpm = clampFanRpm(this._targetRpm, this._minRpm, this._maxRpm);
                }
            }

            this._writable = this._checkWritable();
            if (this._writable && this._error === 'Permission required for manual control')
                this._error = null;
            this._emitUpdated();
        } finally {
            this._sampling = false;
        }
    }

    async _discoverFans(cancellable) {
        const root = Gio.File.new_for_path('/sys/class/hwmon');
        const names = await this._listNames(root, cancellable);
        const preferred = [];
        const fallback = [];

        for (const name of names) {
            if (!name.startsWith('hwmon'))
                continue;
            const dir = root.get_child(name);
            const entries = await this._listNames(dir, cancellable);
            const indices = findControllableFanIndices(entries);
            if (!indices.length)
                continue;
            const hwmonName = (await readText(dir.get_child('name').get_path(), cancellable).catch(() => '')).trim();
            const fans = indices.map(index => ({
                index,
                inputPath: dir.get_child(`fan${index}_input`).get_path(),
                targetPath: dir.get_child(`fan${index}_target`).get_path(),
                minPath: dir.get_child(`fan${index}_min`).get_path(),
                maxPath: dir.get_child(`fan${index}_max`).get_path(),
            }));
            if (hwmonName === 'macsmc_hwmon')
                preferred.push(...fans);
            else
                fallback.push(...fans);
        }
        return preferred.length ? preferred : fallback;
    }

    async _listNames(dir, cancellable) {
        let enumerator;
        try {
            enumerator = await dir.enumerate_children_async(
                'standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
        } catch {
            return [];
        }
        const names = [];
        for (;;) {
            const files = await enumerator.next_files_async(64, GLib.PRIORITY_DEFAULT, cancellable);
            if (!files?.length)
                return names;
            for (const info of files)
                names.push(info.get_name());
        }
    }
}
