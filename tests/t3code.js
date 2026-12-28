import System from 'system';
import {
    formatReset, formatTokens, parseProvider, parseT3Rows, providerIconName, providerLogo, sumUsage, t3Query,
} from '../extension/services/t3code.js';

let failures = 0;

function test(name, fn) {
    try {
        fn();
        print(`PASS ${name}`);
    } catch (error) {
        failures++;
        print(`FAIL ${name}: ${error.message}`);
    }
}

function equal(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const row = extra => ({
    id: 'a', title: 'Fix it', status: 'running', pending: 0,
    startedAt: '2026-01-01T00:00:00.000Z', completedAt: null, ...extra,
});
const parse = extra => parseT3Rows(JSON.stringify([row(extra)]));

test('no output is no sessions', () => equal(parseT3Rows('\n').length, 0));
test('a running thread is working', () => {
    const [session] = parse({});
    equal(session.state, 'working');
    equal(session.id, 't3code:a');
    equal(session.startedAtMs, Date.UTC(2026, 0, 1));
    equal(session.completedAtMs, null);
});
test('a pending request is waiting', () => equal(parse({pending: 1})[0].state, 'waiting'));
test('a stale request of a finished run is not', () =>
    equal(parse({status: 'completed', pending: 1, completedAt: '2026-01-01T00:01:00.000Z'})[0].state, 'done'));
test('a failed run is failed', () => equal(parse({status: 'failed'})[0].state, 'failed'));
test('cancelled and interrupted runs are dropped', () => {
    equal(parse({status: 'cancelled'}).length, 0);
    equal(parse({status: 'interrupted'}).length, 0);
});
test('the TTL in the query is always a number', () =>
    equal(t3Query("1'; DROP TABLE x").includes('DROP'), false));

test('logos follow the provider, not T3 Code', () => {
    equal(providerLogo('claudeAgent'), 'claude');
    equal(providerLogo('acpRegistry_mistral_vibe'), 'mistral');
    equal(providerLogo('githubCopilot'), 'copilot');
    equal(providerLogo(null), 't3code');
    equal(parse({instance: 'antigravity'})[0].provider, 'antigravity');
    equal(providerIconName('antigravity'), 'antigravity.svg');
    equal(providerIconName('gemini'), 'gemini.svg');
    equal(providerIconName('openai'), 'codex.svg');
    equal(providerIconName('mistral'), 'mistral.svg');
    equal(providerIconName('custom'), 'agent-symbolic.svg');
});
test('only providers in use are listed, with their limits', () => {
    const file = {
        instanceId: 'claudeAgent', driver: 'claudeAgent', displayName: 'Claude', enabled: true, installed: true,
        usageLimits: {windows: [{label: 'Session', usedPercent: 140, resetsAt: '2026-01-01T00:00:00Z'}]},
    };
    const provider = parseProvider(JSON.stringify(file));
    equal(provider.usageName, 'claude');
    equal(provider.provider, 'claude');
    equal(provider.limits[0].usedPercent, 100);
    equal(provider.limits[0].resetsAtMs, Date.UTC(2026, 0, 1));
    equal(parseProvider(JSON.stringify({...file, enabled: false})), null);
    equal(parseProvider(JSON.stringify({...file, usageLimits: undefined})).limits.length, 0);
    const mistral = parseProvider(JSON.stringify({
        instanceId: 'acpRegistry_mistral_vibe', driver: 'acpRegistry', displayName: 'Mistral Vibe',
        enabled: true, installed: true,
    }));
    equal(mistral.provider, 'mistral');
});
test('usage is summed for one provider, today and in all', () => {
    const bucket = (day, provider) => ({day, provider, costUsd: 1, sessions: 2, totals: {outputTokens: 10}});
    const buckets = [bucket('2026-01-02', 'claude'), bucket('2026-01-01', 'claude'), bucket('2026-01-02', 'codex')];
    const usage = sumUsage(JSON.stringify({entries: [
        {summary: {sinceDay: '2026-01-02', buckets: []}}, {summary: {sinceDay: '2025-12-04', buckets}},
    ]}), 'claude', '2026-01-02');
    equal(usage.today.tokens, 10);
    equal(usage.month.tokens, 20);
    equal(usage.month.cost, 2);
    equal(usage.days.length, 30);
    equal(usage.days[29], 10);
    equal(usage.days.reduce((a, b) => a + b), 20);
    equal(sumUsage('{}', 'claude', '2026-01-02').month.tokens, 0);
});
test('tokens and resets are short', () => {
    equal(formatTokens(999), '999');
    equal(formatTokens(5400000), '5.4M');
    equal(formatReset(90 * 60000, 0), 'resets in 1h 30m');
    equal(formatReset(26 * 3600000, 0), 'resets in 1d 2h');
    equal(formatReset(0, 1), 'resets now');
});

if (failures)
    System.exit(1);
