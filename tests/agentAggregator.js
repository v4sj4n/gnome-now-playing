import System from 'system';
import {normalizeSession, isLoopbackUrl, pruneExpired} from '../extension/services/agentSession.js';

// Tests for the pure AgentSession helpers in
// extension/services/agentSession.js (extracted from AgentAggregator, which
// cannot be imported by plain gjs): session normalization from JSON status
// files, loopback-only URL validation, and TTL pruning of finished sessions.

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

function deepEqual(actual, expected, path = 'value') {
    if (Object.is(actual, expected))
        return;
    if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object')
        throw new Error(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)]))
        deepEqual(actual[key], expected[key], `${path}.${key}`);
}

const FULL_RAW = {
    id: 't3-1',
    provider: 't3code',
    instance: 'claudeAgent',
    model: 'claude-opus-5-6',
    title: 'Fix the bug',
    state: 'waiting',
    startedAtMs: 1000,
    wmClassHint: 't3code',
    nudgeEndpoint: {type: 'http', target: 'http://127.0.0.1:8080/nudge'},
};

test('normalizeSession normalizes a complete session', () => {
    deepEqual(normalizeSession(FULL_RAW, 'file', 5000), {
        id: 't3-1',
        source: 'file',
        provider: 't3code',
        instance: 'claudeAgent',
        model: 'claude-opus-5-6',
        title: 'Fix the bug',
        state: 'waiting',
        startedAtMs: 1000,
        completedAtMs: null,
        wmClassHint: 't3code',
        nudgeEndpoint: {type: 'http', target: 'http://127.0.0.1:8080/nudge'},
    });
});

test('normalizeSession normalizes a session parsed from a JSON status file', () => {
    const json = JSON.stringify(FULL_RAW);
    deepEqual(normalizeSession(JSON.parse(json), 'file', 5000).id, 't3-1');
});

test('normalizeSession rejects unusable input', () => {
    equal(normalizeSession(null, 'file', 5000), null);
    equal(normalizeSession(42, 'file', 5000), null);
    equal(normalizeSession('a string', 'file', 5000), null);
    equal(normalizeSession({state: 'working'}, 'file', 5000), null); // no id
    equal(normalizeSession({id: '', state: 'working'}, 'file', 5000), null);
});

test('normalizeSession applies defaults', () => {
    deepEqual(normalizeSession({id: 'a', state: 'working'}, 'file', 5000), {
        id: 'a',
        source: 'file',
        provider: 'custom',
        instance: null,
        model: null,
        title: 'Agent session',
        state: 'working',
        startedAtMs: 5000,
        completedAtMs: null,
        wmClassHint: null,
        nudgeEndpoint: null,
    });
});

test('normalizeSession maps an unknown provider to custom', () => {
    equal(normalizeSession({id: 'a', state: 'working', provider: 'nope'}, 'file', 5000).provider, 'custom');
});

test('normalizeSession defaults an unknown state to working', () => {
    equal(normalizeSession({id: 'a', state: 'bogus'}, 'file', 5000).state, 'working');
    equal(normalizeSession({id: 'a'}, 'file', 5000).state, 'working');
});

test('normalizeSession resolves startedAtMs with snake_case and nowMs fallbacks', () => {
    equal(normalizeSession({id: 'a', state: 'working', startedAtMs: 1000}, 'file', 5000).startedAtMs, 1000);
    equal(normalizeSession({id: 'a', state: 'working', started_at_ms: 2000}, 'file', 5000).startedAtMs, 2000);
    equal(normalizeSession({id: 'a', state: 'working'}, 'file', 5000).startedAtMs, 5000);
});

test('normalizeSession passes completedAtMs through for TTL pruning', () => {
    equal(normalizeSession({id: 'a', state: 'done', completedAtMs: 3000}, 'file', 5000).completedAtMs, 3000);
    equal(normalizeSession({id: 'a', state: 'done'}, 'file', 5000).completedAtMs, null);
});

test('normalizeSession truncates long titles', () => {
    const session = normalizeSession({id: 'a', state: 'working', title: 'x'.repeat(300)}, 'file', 5000);
    equal(session.title.length, 200);
});

test('normalizeSession drops command nudge endpoints', () => {
    const session = normalizeSession({
        id: 'a',
        state: 'waiting',
        nudgeEndpoint: {type: 'command', target: 't3 approve'},
    }, 'file', 5000);
    equal(session.nudgeEndpoint, null);
});

test('normalizeSession drops http nudge endpoints that are not loopback', () => {
    for (const target of ['http://192.168.1.5:8080/nudge', 'https://example.com/hook', 'http://0.0.0.0:9000'])
        equal(normalizeSession({id: 'a', state: 'waiting', nudgeEndpoint: {type: 'http', target}}, 'file', 5000)
            .nudgeEndpoint, null);
});

test('normalizeSession accepts snake_case nudge_endpoint', () => {
    const session = normalizeSession({
        id: 'a',
        state: 'waiting',
        nudge_endpoint: {type: 'http', target: 'http://localhost:3000/nudge'},
    }, 'file', 5000);
    deepEqual(session.nudgeEndpoint, {type: 'http', target: 'http://localhost:3000/nudge'});
});

test('isLoopbackUrl accepts loopback hosts', () => {
    for (const url of [
        'http://127.0.0.1:8080/status',
        'http://127.0.0.1',
        'https://127.0.0.1:8443/x',
        'http://127.0.0.2:9000',
        'http://localhost:3000',
        'http://localhost',
        'http://foo.localhost:3000',
        'http://[::1]:8080',
    ])
        equal(isLoopbackUrl(url), true, url);
});

test('isLoopbackUrl rejects non-loopback and lookalike hosts', () => {
    for (const url of [
        'http://0.0.0.0:8080',
        'http://192.168.1.20:8080',
        'http://10.0.0.5:9000',
        'https://example.com/hook',
        'http://127.0.0.1.evil.com', // hostname that merely starts with "127."
        'http://127.evil.com',
        'http://localhost.evil.com',
        'not a url',
    ])
        equal(isLoopbackUrl(url), false, url);
});

test('pruneExpired drops only stale done/failed sessions', () => {
    const now = 1_000_000;
    const ttl = 600_000;
    const sessions = [
        {id: 'working-old', state: 'working', startedAtMs: 0},
        {id: 'waiting-old', state: 'waiting', startedAtMs: 0},
        {id: 'done-recent', state: 'done', startedAtMs: 0, completedAtMs: 999_000},
        {id: 'done-old', state: 'done', startedAtMs: 0, completedAtMs: 100_000},
        {id: 'failed-old', state: 'failed', startedAtMs: 0, completedAtMs: 100_000},
        {id: 'done-no-end-recent', state: 'done', startedAtMs: 500_000},
        {id: 'done-no-end-old', state: 'done', startedAtMs: 0},
        {id: 'done-boundary', state: 'done', startedAtMs: 0, completedAtMs: 400_000}, // age == ttl
    ];
    const kept = pruneExpired(sessions, now, ttl);
    deepEqual(kept.map(session => session.id), [
        'working-old',
        'waiting-old',
        'done-recent',
        'done-no-end-recent',
        'done-boundary',
    ]);
    equal(sessions.length, 8); // input not mutated
});

test('pruneExpired handles an empty list', () => {
    deepEqual(pruneExpired([], 1_000_000, 600_000), []);
});

if (failures) {
    print(`agentAggregator: ${failures} failure(s)`);
    System.exit(1);
}
print('agentAggregator: ok');
