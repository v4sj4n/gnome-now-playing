import GLib from 'gi://GLib';

// Pure AgentSession helpers, extracted from AgentAggregator so they can be
// unit-tested outside GNOME Shell (the aggregator module imports resource:///
// shell modules that plain gjs cannot load). Only gi://GLib, which plain gjs
// provides.

const PROVIDERS = [
    't3code', 'claude', 'codex', 'openai', 'mistral',
    'antigravity', 'gemini', 'opencode', 'cursor', 'copilot', 'kiro', 'muse', 'custom',
];
const STATES = ['working', 'waiting', 'done', 'failed'];
const MAX_TITLE = 200;

/**
 * True only when the URL parses and its host is loopback: 'localhost' (or a
 * subdomain of it), '::1', or a 127.0.0.0/8 IP literal. A hostname that merely
 * starts with "127." (such as 127.0.0.1.evil.com) is NOT loopback and is
 * rejected, as is every non-loopback host (0.0.0.0, LAN IPs, external hosts).
 */
export function isLoopbackUrl(url) {
    let uri;
    try {
        uri = GLib.Uri.parse(url, GLib.UriFlags.NONE);
    } catch {
        return false;
    }
    const host = (uri.get_host() ?? '').toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host === '::1')
        return true;
    return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * Normalizes one raw status object into the AgentSession contract, or null
 * when unusable. `source` tags the adapter the session came from ('file' or
 * 'http:<url>'). `nowMs` defaults to Date.now() and is injectable for tests.
 *
 * The session shape: {id, source, provider, instance, model, title, state, startedAtMs,
 * completedAtMs, wmClassHint, nudgeEndpoint}, where state is 'working',
 * 'waiting', 'done' or 'failed' (unknown states default to 'working'),
 * provider defaults to 'custom', and nudgeEndpoint is null unless it is an
 * http endpoint on a loopback URL.
 */
export function normalizeSession(raw, source, nowMs = Date.now()) {
    if (!raw || typeof raw !== 'object')
        return null;
    const id = String(raw.id ?? '');
    if (!id)
        return null;
    let nudgeEndpoint = null;
    const nudge = raw.nudgeEndpoint ?? raw.nudge_endpoint;
    if (nudge?.type !== 'command' && typeof nudge?.target === 'string' && isLoopbackUrl(nudge.target))
        nudgeEndpoint = {type: 'http', target: nudge.target};
    return {
        id,
        source,
        provider: PROVIDERS.includes(raw.provider) ? raw.provider : 'custom',
        instance: raw.instance ? String(raw.instance) : null,
        model: raw.model ? String(raw.model) : null,
        title: String(raw.title ?? 'Agent session').slice(0, MAX_TITLE),
        state: STATES.includes(raw.state) ? raw.state : 'working',
        startedAtMs: Number(raw.startedAtMs ?? raw.started_at_ms ?? 0) || nowMs,
        completedAtMs: Number(raw.completedAtMs ?? raw.completed_at_ms ?? 0) || null,
        wmClassHint: raw.wmClassHint ? String(raw.wmClassHint) : null,
        nudgeEndpoint,
    };
}

/**
 * Drops done/failed sessions whose completion (completedAtMs, falling back to
 * startedAtMs) is older than ttlMs. Working and waiting sessions are never
 * pruned. Returns the kept sessions; does not mutate the input.
 */
export function pruneExpired(sessions, nowMs, ttlMs) {
    return sessions.filter(session =>
        (session.state !== 'done' && session.state !== 'failed') ||
        nowMs - (session.completedAtMs ?? session.startedAtMs) <= ttlMs);
}
