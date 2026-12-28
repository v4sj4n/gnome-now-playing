// Pure helpers for reading T3 Code's sessions, without GI imports so that they stay
// unit-testable outside the shell. T3 Code keeps its threads in a SQLite database and has
// no unauthenticated status endpoint, so its state is read from there. The schema is
// internal to T3 Code: when it changes, the query fails and the tab has no T3 rows.

const WM_CLASS = 'com.t3tools.T3Code';
const ACTIVE = ['preparing', 'starting', 'running', 'waiting'];
const FINISHED = {completed: 'done', failed: 'failed'};

// The usage summary has its own name for this one.
const USAGE_NAMES = {claudeAgent: 'claude'};
const LOGOS = [
    [/claude/i, 'claude'], [/codex|openai/i, 'codex'], [/mistral/i, 'mistral'],
    [/antigravity|gemini/i, 'antigravity'], [/opencode/i, 'opencode'], [/cursor/i, 'cursor'],
    [/copilot/i, 'copilot'], [/kiro/i, 'kiro'], [/muse/i, 'muse'],
];
const PROVIDER_ICONS = {
    antigravity: 'antigravity.svg',
    gemini: 'gemini.svg',
    claude: 'claude.svg',
    codex: 'codex.svg',
    openai: 'codex.svg',
    mistral: 'mistral.svg',
    opencode: 'opencode.svg',
    cursor: 'cursor.svg',
    copilot: 'copilot.svg',
    kiro: 'kiro.svg',
    muse: 'muse.svg',
    t3code: 't3code.svg',
};

/** The session provider of a T3 Code provider instance. */
export function providerLogo(instance) {
    return LOGOS.find(([pattern]) => pattern.test(instance ?? ''))?.[1] ?? 't3code';
}

/** Icon filename inside extension/icons/ for an AI provider. */
export function providerIconName(provider) {
    return PROVIDER_ICONS[provider] ?? 'agent-symbolic.svg';
}

/** What the AI tab shows of a provider status file, or null for one that is not in use. */
export function parseProvider(json) {
    const {instanceId, driver, displayName, enabled, installed, usageLimits} = JSON.parse(json);
    if (!instanceId || !enabled || !installed)
        return null;
    const provider = [instanceId, driver, displayName].map(providerLogo).find(name => name !== 't3code') ?? 't3code';
    return {
        id: instanceId,
        name: displayName || instanceId,
        provider,
        usageName: USAGE_NAMES[driver] ?? driver,
        limits: (usageLimits?.windows ?? []).map(({label, usedPercent, resetsAt}) => ({
            label,
            usedPercent: Math.min(100, Math.max(0, Number(usedPercent) || 0)),
            resetsAtMs: Date.parse(resetsAt) || null,
        })),
    };
}

const USAGE_DAYS = 30;

/**
 * Tokens, cost and sessions of one provider: of `today` (YYYY-MM-DD) and of the whole summary.
 * `days` has the tokens of each of the last 30 days, today last.
 */
export function sumUsage(json, usageName, today) {
    const total = () => ({tokens: 0, cost: 0, sessions: 0});
    const usage = {today: total(), month: total(), days: new Array(USAGE_DAYS).fill(0)};
    const todayMs = Date.parse(today);
    // Entries are ranges that overlap; the longest one holds the others.
    const [summary] = (JSON.parse(json).entries ?? []).map(entry => entry.summary)
        .filter(Boolean).sort((a, b) => (a.sinceDay < b.sinceDay ? -1 : 1));
    for (const bucket of summary?.buckets ?? []) {
        if (bucket.provider !== usageName)
            continue;
        const {uncachedInputTokens = 0, cachedInputTokens = 0, cacheCreationTokens = 0, outputTokens = 0} =
            bucket.totals ?? {};
        const tokens = uncachedInputTokens + cachedInputTokens + cacheCreationTokens + outputTokens;
        const index = USAGE_DAYS - 1 - Math.round((todayMs - Date.parse(bucket.day)) / 86_400_000);
        if (index >= 0 && index < USAGE_DAYS)
            usage.days[index] += tokens;
        for (const sum of bucket.day === today ? [usage.today, usage.month] : [usage.month]) {
            sum.tokens += tokens;
            sum.cost += bucket.costUsd ?? 0;
            sum.sessions += bucket.sessions ?? 0;
        }
    }
    return usage;
}

export function formatTokens(count) {
    if (count >= 1e9)
        return `${(count / 1e9).toFixed(1)}B`;
    if (count >= 1e6)
        return `${(count / 1e6).toFixed(1)}M`;
    return count >= 1e3 ? `${Math.round(count / 1e3)}K` : `${count}`;
}

/** The time until a limit resets, in its two largest units. */
export function formatReset(resetsAtMs, nowMs = Date.now()) {
    const minutes = Math.ceil((resetsAtMs - nowMs) / 60000);
    if (minutes <= 0)
        return 'resets now';
    const [days, hours] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24];
    if (days)
        return `resets in ${days}d ${hours}h`;
    return `resets in ${hours ? `${hours}h ` : ''}${minutes % 60}m`;
}

/**
 * Selects the latest run of every thread that is active or ended within ttlSeconds.
 * Queued runs have not started, and subagents belong to the thread that started them.
 */
export function t3Query(ttlSeconds) {
    const ttl = Math.max(0, Math.floor(Number(ttlSeconds) || 0));
    const active = ACTIVE.map(status => `'${status}'`).join(', ');
    return `
        SELECT t.thread_id AS id, t.title AS title, r.status AS status,
               r.provider_instance_id AS instance,
               json_extract(r.payload_json, '$.modelSelection.model') AS model,
               r.requested_at AS startedAt, r.completed_at AS completedAt,
               EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests q
                       WHERE q.thread_id = t.thread_id AND q.status = 'pending') AS pending
        FROM orchestration_v2_projection_threads t
        JOIN orchestration_v2_projection_runs r ON r.thread_id = t.thread_id
        WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
          AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
          AND r.ordinal = (SELECT max(l.ordinal) FROM orchestration_v2_projection_runs l
                           WHERE l.thread_id = t.thread_id AND l.status <> 'queued')
          AND (r.status IN (${active})
               OR julianday(r.completed_at) > julianday('now', '-${ttl} seconds'));`;
}

/** Turns the JSON that sqlite3 prints into raw sessions for normalizeSession(). */
export function parseT3Rows(json) {
    // sqlite3 prints nothing at all for an empty result.
    const rows = json.trim() ? JSON.parse(json) : [];
    return rows.flatMap(row => {
        const state = ACTIVE.includes(row.status)
            ? row.pending ? 'waiting' : 'working'
            : FINISHED[row.status];
        // Cancelled and interrupted runs were ended by the user, who needs no reminder.
        if (!state)
            return [];
        return [{
            id: `t3code:${row.id}`,
            provider: providerLogo(row.instance),
            instance: row.instance,
            model: row.model,
            title: row.title || 'T3 Code',
            state,
            startedAtMs: Date.parse(row.startedAt),
            completedAtMs: row.completedAt ? Date.parse(row.completedAt) : null,
            wmClassHint: WM_CLASS,
        }];
    });
}
