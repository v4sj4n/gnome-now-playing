import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {isLoopbackUrl, normalizeSession} from './agentSession.js';
import {parseT3Rows, t3Query} from './t3code.js';

// Re-exported for callers that used to import it from here.
export {isLoopbackUrl} from './agentSession.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.File.prototype, 'make_directory_async', 'make_directory_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

const POLL_INTERVAL_SECONDS = 3;
const PRUNE_INTERVAL_SECONDS = 30;
const T3_RETRY_MS = 60 * 1000;
const RELOAD_DEBOUNCE_MS = 200;
const DECODER = new TextDecoder();

/**
 * Collects AI agent sessions into one contract: {id, provider, title, state, startedAtMs,
 * wmClassHint, nudgeEndpoint}, where state is 'working', 'waiting', 'done' or 'failed'.
 * Three adapters feed it: T3 Code's own database, read with the sqlite3 tool, a
 * Gio.FileMonitor on ~/.local/state/notchbar/agents/*.json for CLI hook scripts,
 * and a Soup poller of the ai-agent-http-endpoints setting, which
 * accepts loopback URLs only. Done and failed sessions are pruned after
 * ai-completed-ttl-seconds. Emits 'changed' whenever the session list may differ.
 */
export class AgentAggregator extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._sessions = new Map();
        this._cancellable = new Gio.Cancellable();
        this._monitor = null;
        this._reloadId = 0;
        this._pollId = 0;
        this._pruneId = 0;
        this._lastSnapshot = '';
        this._soup = new Soup.Session();
        this._t3Database = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_home_dir(), '.t3', 'userdata', 'statev2.sqlite',
        ]));
        this._sqlite = GLib.find_program_in_path('sqlite3');
        this._t3Stamp = null;
        this._t3Polling = false;
        this._t3RetryAtMs = 0;
        this._t3Error = '';
        this._dir = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_state_dir(), 'notchbar', 'agents',
        ]));
        settings.connectObject(
            'changed::ai-agent-http-endpoints', () => this._syncPolling(),
            'changed::ai-t3code', () => this._syncPolling(),
            this);
        this._start().catch(logError);
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._cancellable.cancel();
        for (const id of [this._reloadId, this._pollId, this._pruneId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._reloadId = this._pollId = this._pruneId = 0;
        this._monitor?.cancel();
        this._monitor = null;
        this._soup.abort();
        this._sessions.clear();
        this.disconnectAll();
    }

    /** Newest first, without the internal adapter bookkeeping fields. */
    getSessions() {
        return [...this._sessions.values()]
            .sort((a, b) => b.startedAtMs - a.startedAtMs)
            .map(({source, ...session}) => session);
    }

    /** Raises the window of a session, by wmClassHint. Returns false when none matches. */
    focusSession(id) {
        const session = this._sessions.get(id);
        const hint = session?.wmClassHint;
        if (!hint)
            return false;
        const window = global.display.list_all_windows().find(w =>
            (w.get_wm_class() ?? '').toLowerCase().includes(hint.toLowerCase()));
        if (window) {
            Main.activateWindow(window);
            return true;
        }
        const app = Shell.AppSystem.get_default().lookup_startup_wmclass(hint);
        if (app) {
            app.activate();
            return true;
        }
        return false;
    }

    /**
     * Sends a one-line nudge to the loopback URL of a waiting session. Returns whether
     * it was sent.
     */
    async sendNudge(id, text) {
        const url = this._sessions.get(id)?.nudgeEndpoint?.target;
        if (!url || !text.trim() || this._cancellable.is_cancelled())
            return false;
        const message = Soup.Message.new('POST', url);
        message.set_request_body_from_bytes('application/json', new GLib.Bytes(
            new TextEncoder().encode(JSON.stringify({text}))));
        await this._soup.send_and_read_async(message, GLib.PRIORITY_DEFAULT, this._cancellable);
        return true;
    }

    async _start() {
        await this._makeDirectories(this._dir);
        if (this._cancellable.is_cancelled())
            return;
        this._monitor = this._dir.monitor_directory(Gio.FileMonitorFlags.NONE, this._cancellable);
        this._monitor.connect('changed', () => this._scheduleReload());
        this._syncPolling();
        // Sessions from files expire too, so this does not depend on polling.
        this._pruneId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, PRUNE_INTERVAL_SECONDS, () => {
            this._prune();
            this._emitIfChanged();
            return GLib.SOURCE_CONTINUE;
        });
        await Promise.all([this._loadFromDisk(), this._pollHttp(), this._pollT3()]);
    }

    get _needsPolling() {
        return this._settings.get_strv('ai-agent-http-endpoints').length > 0 ||
            (this._settings.get_boolean('ai-t3code') && !!this._sqlite);
    }

    /** Starts polling when a source needs it. It ends by itself, once what it had found is gone. */
    _syncPolling() {
        if (this._pollId || !this._needsPolling)
            return;
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, POLL_INTERVAL_SECONDS, () => {
            const left = this._t3Polling || [...this._sessions.values()].some(({source}) => source !== 'file');
            if (!left && !this._needsPolling) {
                this._pollId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._pollHttp().catch(logError);
            this._pollT3().catch(logError);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _scheduleReload() {
        if (this._reloadId)
            GLib.source_remove(this._reloadId);
        this._reloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DEBOUNCE_MS, () => {
            this._reloadId = 0;
            this._loadFromDisk().catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }

    async _loadFromDisk() {
        const seen = new Set();
        for (const name of await this._listNames(this._dir)) {
            if (!name.endsWith('.json'))
                continue;
            const session = await this._readSessionFile(this._dir.get_child(name));
            if (session) {
                seen.add(session.id);
                this._merge(session);
            }
        }
        // A session whose file disappeared is gone.
        for (const [id, session] of this._sessions) {
            if (session.source === 'file' && !seen.has(id))
                this._sessions.delete(id);
        }
        this._prune();
        this._emitIfChanged();
    }

    async _readSessionFile(file) {
        try {
            const [contents] = await file.load_contents_async(this._cancellable);
            return normalizeSession(JSON.parse(DECODER.decode(contents)), 'file');
        } catch (error) {
            if (!this._cancellable.is_cancelled() &&
                !error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                console.warn(`Notchbar: unreadable agent file ${file.get_basename()}: ${error.message}`);
            return null;
        }
    }

    async _pollHttp() {
        const endpoints = this._settings.get_strv('ai-agent-http-endpoints').filter(isLoopbackUrl);
        const seen = new Set();
        await Promise.all(endpoints.map(async url => {
            let sessions;
            try {
                sessions = await this._fetchEndpoint(url);
            } catch (error) {
                if (!this._cancellable.is_cancelled())
                    console.warn(`Notchbar: agent endpoint ${url} failed: ${error.message}`);
                return;
            }
            // It can have been removed from the settings before it answered.
            if (!this._settings.get_strv('ai-agent-http-endpoints').includes(url))
                return;
            for (const session of sessions) {
                seen.add(session.id);
                this._merge(session);
            }
        }));
        // HTTP sessions are whatever the endpoints reported on this round.
        for (const [id, session] of this._sessions) {
            if (session.source.startsWith('http:') && !seen.has(id))
                this._sessions.delete(id);
        }
        this._prune();
        this._emitIfChanged();
    }

    /** Reads T3 Code's threads, only when its database was written to since the last time. */
    async _pollT3() {
        if (this._t3Polling || !this._sqlite)
            return;
        this._t3Polling = true;
        try {
            const enabled = this._settings.get_boolean('ai-t3code');
            if (enabled && Date.now() < this._t3RetryAtMs)
                return;
            const stamp = enabled ? await this._t3DatabaseStamp() : '';
            if (stamp === this._t3Stamp || this._cancellable.is_cancelled())
                return;
            const sessions = stamp ? await this._readT3() : [];
            if (this._cancellable.is_cancelled())
                return;
            this._t3Stamp = stamp;
            this._t3Error = '';
            const seen = new Set();
            for (const raw of sessions) {
                const session = normalizeSession(raw, 't3code');
                seen.add(session.id);
                this._merge(session);
            }
            for (const [id, session] of this._sessions) {
                if (session.source === 't3code' && !seen.has(id))
                    this._sessions.delete(id);
            }
            this._prune();
            this._emitIfChanged();
        } catch (error) {
            if (this._cancellable.is_cancelled())
                return;
            if (error.message !== this._t3Error)
                console.warn(`Notchbar: cannot read T3 Code sessions: ${error.message}`);
            this._t3Error = error.message;
            if (/locked|busy/.test(error.message))
                return;
            // An update of T3 Code can break this for a while, or for good with another schema.
            // Try again later, without sessions that would never end until then.
            this._t3RetryAtMs = Date.now() + T3_RETRY_MS;
            this._t3Stamp = null;
            for (const [id, session] of this._sessions) {
                if (session.source === 't3code')
                    this._sessions.delete(id);
            }
            this._emitIfChanged();
        } finally {
            this._t3Polling = false;
        }
    }

    // SQLite appends to the -wal file first. Empty without a database.
    async _t3DatabaseStamp() {
        const path = this._t3Database.get_path();
        const stamps = await Promise.all([path, `${path}-wal`].map(async name => {
            try {
                const info = await Gio.File.new_for_path(name).query_info_async(
                    'time::modified,time::modified-usec,standard::size', Gio.FileQueryInfoFlags.NONE,
                    GLib.PRIORITY_DEFAULT, this._cancellable);
                return ['time::modified', 'time::modified-usec', 'standard::size']
                    .map(key => info.get_attribute_as_string(key)).join('.');
            } catch {
                return '';
            }
        }));
        return stamps[0] ? stamps.join(' ') : '';
    }

    async _readT3() {
        const ttl = this._settings.get_uint('ai-completed-ttl-seconds');
        const subprocess = Gio.Subprocess.new(
            [this._sqlite, '-readonly', '-json', '-cmd', '.timeout 1000',
                this._t3Database.get_path(), t3Query(ttl)],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        const [stdout, stderr] = await subprocess.communicate_utf8_async(null, this._cancellable);
        if (!subprocess.get_successful())
            throw new Error(stderr.trim());
        return parseT3Rows(stdout);
    }

    async _fetchEndpoint(url) {
        const message = Soup.Message.new('GET', url);
        const bytes = await this._soup.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, this._cancellable);
        const data = JSON.parse(DECODER.decode(bytes.toArray()));
        const list = Array.isArray(data) ? data : Array.isArray(data?.sessions) ? data.sessions : [data];
        return list.map(raw => normalizeSession(raw, `http:${url}`)).filter(Boolean);
    }

    _merge(session) {
        const previous = this._sessions.get(session.id);
        if (previous) {
            const finished = session.state === 'done' || session.state === 'failed';
            const wasFinished = previous.state === 'done' || previous.state === 'failed';
            // The TTL runs from when the session finished, not from when it started.
            if (finished && !wasFinished)
                session.completedAtMs ??= Date.now();
            else
                session.completedAtMs ??= previous.completedAtMs;
        }
        this._sessions.set(session.id, session);
    }

    _prune() {
        const ttlMs = this._settings.get_uint('ai-completed-ttl-seconds') * 1000;
        const now = Date.now();
        for (const [id, session] of this._sessions) {
            if ((session.state === 'done' || session.state === 'failed') &&
                now - (session.completedAtMs ?? session.startedAtMs) > ttlMs) {
                this._sessions.delete(id);
            }
        }
    }

    _emitIfChanged() {
        const snapshot = JSON.stringify(this.getSessions());
        if (snapshot === this._lastSnapshot)
            return;
        this._lastSnapshot = snapshot;
        this.emit('changed');
    }

    async _listNames(dir) {
        let enumerator;
        try {
            enumerator = await dir.enumerate_children_async(
                'standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, this._cancellable);
        } catch (error) {
            if (!this._cancellable.is_cancelled())
                console.warn(`Notchbar: cannot watch agent directory: ${error.message}`);
            return [];
        }
        const names = [];
        for (;;) {
            // next_files_async resolves to the array of infos itself, empty when done.
            const files = await enumerator.next_files_async(32, GLib.PRIORITY_DEFAULT, this._cancellable);
            if (!files?.length)
                return names;
            for (const info of files)
                names.push(info.get_name());
        }
    }

    async _makeDirectories(file) {
        try {
            await file.make_directory_async(GLib.PRIORITY_DEFAULT, this._cancellable);
        } catch (error) {
            if (error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                return;
            if (error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                await this._makeDirectories(file.get_parent());
                return this._makeDirectories(file);
            }
            throw error;
        }
    }
}
