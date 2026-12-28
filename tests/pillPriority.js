import System from 'system';
import {DOT_COLORS, REMEMBER_TAB_MS, rankPriority, openingTab, formatElapsedMinutes, getDotBadges} from '../extension/services/pillPriority.js';

// Tests for the pure pill helpers in extension/services/pillPriority.js:
// which task wins the collapsed notch pill, the elapsed-minutes label, and
// the colored dot badges for secondary active tasks.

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

// rankPriority — all 16 combinations of the four inputs.
// Priority: AI waiting > AI working > media playing > pomodoro running > idle.
const priorityCases = [
    [{aiWaiting: false, aiWorking: false, mediaPlaying: false, pomodoroRunning: false}, 'idle'],
    [{aiWaiting: false, aiWorking: false, mediaPlaying: false, pomodoroRunning: true}, 'pomodoro'],
    [{aiWaiting: false, aiWorking: false, mediaPlaying: true, pomodoroRunning: false}, 'media'],
    [{aiWaiting: false, aiWorking: false, mediaPlaying: true, pomodoroRunning: true}, 'media'],
    [{aiWaiting: false, aiWorking: true, mediaPlaying: false, pomodoroRunning: false}, 'ai-working'],
    [{aiWaiting: false, aiWorking: true, mediaPlaying: false, pomodoroRunning: true}, 'ai-working'],
    [{aiWaiting: false, aiWorking: true, mediaPlaying: true, pomodoroRunning: false}, 'ai-working'],
    [{aiWaiting: false, aiWorking: true, mediaPlaying: true, pomodoroRunning: true}, 'ai-working'],
    [{aiWaiting: true, aiWorking: false, mediaPlaying: false, pomodoroRunning: false}, 'ai-waiting'],
    [{aiWaiting: true, aiWorking: false, mediaPlaying: false, pomodoroRunning: true}, 'ai-waiting'],
    [{aiWaiting: true, aiWorking: false, mediaPlaying: true, pomodoroRunning: false}, 'ai-waiting'],
    [{aiWaiting: true, aiWorking: false, mediaPlaying: true, pomodoroRunning: true}, 'ai-waiting'],
    [{aiWaiting: true, aiWorking: true, mediaPlaying: false, pomodoroRunning: false}, 'ai-waiting'],
    [{aiWaiting: true, aiWorking: true, mediaPlaying: false, pomodoroRunning: true}, 'ai-waiting'],
    [{aiWaiting: true, aiWorking: true, mediaPlaying: true, pomodoroRunning: false}, 'ai-waiting'],
    [{aiWaiting: true, aiWorking: true, mediaPlaying: true, pomodoroRunning: true}, 'ai-waiting'],
];

for (const [state, expected] of priorityCases)
    test(`rankPriority ${JSON.stringify(state)} -> ${expected}`,
        () => equal(rankPriority(state), expected));

// Mode-specific priority: 'waiting' lets playing music beat working AI, while
// 'music' lets playing music beat both waiting and working AI.
const modeCases = [
    [{aiWaiting: true, aiWorking: true, mediaPlaying: true, pomodoroRunning: true, mode: 'waiting'}, 'ai-waiting'],
    [{aiWaiting: false, aiWorking: true, mediaPlaying: true, pomodoroRunning: true, mode: 'waiting'}, 'media'],
    [{aiWaiting: false, aiWorking: true, mediaPlaying: false, pomodoroRunning: true, mode: 'waiting'}, 'ai-working'],
    [{aiWaiting: true, aiWorking: true, mediaPlaying: true, pomodoroRunning: true, mode: 'music'}, 'media'],
    [{aiWaiting: true, aiWorking: false, mediaPlaying: false, pomodoroRunning: true, mode: 'music'}, 'ai-waiting'],
    [{aiWaiting: false, aiWorking: true, mediaPlaying: false, pomodoroRunning: true, mode: 'music'}, 'ai-working'],
];

for (const [state, expected] of modeCases)
    test(`rankPriority mode=${state.mode} ${JSON.stringify(state)} -> ${expected}`,
        () => equal(rankPriority(state), expected));

test('openingTab stays on the tab that was open less than a minute ago', () => {
    equal(openingTab('idle', true, 5000), null);
    equal(openingTab('media', false, REMEMBER_TAB_MS - 1), null);
});

test('openingTab forgets the tab after a minute', () => {
    equal(openingTab('media', true, REMEMBER_TAB_MS), 'home');
    equal(openingTab('media', false, REMEMBER_TAB_MS), 'media');
    equal(openingTab('idle', false, REMEMBER_TAB_MS), 'home');
    equal(openingTab('idle', true), 'home');
});

test('openingTab forgets the tab when the clock went back', () => {
    equal(openingTab('idle', true, -5000), 'home');
});

test('formatElapsedMinutes floors to whole minutes', () => {
    equal(formatElapsedMinutes(0, 0), '0m');
    equal(formatElapsedMinutes(0, 59_999), '0m');
    equal(formatElapsedMinutes(0, 60_000), '1m');
    equal(formatElapsedMinutes(0, 269_999), '4m');
    equal(formatElapsedMinutes(0, 7_500_000), '125m');
    equal(formatElapsedMinutes(1_700_000_000_000, 1_700_003_600_000), '60m');
});

test('formatElapsedMinutes clamps a future start to 0m', () => {
    equal(formatElapsedMinutes(5000, 1000), '0m');
});

// getDotBadges — colors of the secondary active tasks; the primary task never
// gets a dot of its own. Order follows priority: media before pomodoro.
const dotCases = [
    [{mediaPlaying: false, pomodoroRunning: false, primaryPriority: 'idle'}, []],
    [{mediaPlaying: false, pomodoroRunning: true, primaryPriority: 'pomodoro'}, []],
    [{mediaPlaying: true, pomodoroRunning: false, primaryPriority: 'media'}, []],
    [{mediaPlaying: true, pomodoroRunning: true, primaryPriority: 'media'}, [DOT_COLORS.pomodoro]],
    [{mediaPlaying: false, pomodoroRunning: true, primaryPriority: 'ai-working'}, [DOT_COLORS.pomodoro]],
    [{mediaPlaying: true, pomodoroRunning: false, primaryPriority: 'ai-working'}, [DOT_COLORS.media]],
    [{mediaPlaying: true, pomodoroRunning: true, primaryPriority: 'ai-working'}, [DOT_COLORS.media, DOT_COLORS.pomodoro]],
    [{mediaPlaying: true, pomodoroRunning: true, primaryPriority: 'ai-waiting'}, [DOT_COLORS.media, DOT_COLORS.pomodoro]],
    [{mediaPlaying: false, pomodoroRunning: false, primaryPriority: 'ai-waiting'}, []],
    [{mediaPlaying: false, pomodoroRunning: false, shelfFilled: true, primaryPriority: 'idle'}, [DOT_COLORS.shelf]],
    [{mediaPlaying: true, pomodoroRunning: false, shelfFilled: true, primaryPriority: 'ai-working'}, [DOT_COLORS.media, DOT_COLORS.shelf]],
    [{mediaPlaying: false, pomodoroRunning: false, awake: true, primaryPriority: 'idle'}, [DOT_COLORS.awake]],
    [{aiActive: true, mediaPlaying: true, pomodoroRunning: false, shelfFilled: false, primaryPriority: 'media'}, [DOT_COLORS.ai]],
    [{aiActive: true, mediaPlaying: true, pomodoroRunning: true, shelfFilled: true, primaryPriority: 'media'}, [DOT_COLORS.ai, DOT_COLORS.pomodoro, DOT_COLORS.shelf]],
    [{aiActive: true, mediaPlaying: true, pomodoroRunning: false, shelfFilled: false, primaryPriority: 'ai-waiting'}, [DOT_COLORS.media]],
];

for (const [state, expected] of dotCases)
    test(`getDotBadges ${JSON.stringify(state)} -> ${JSON.stringify(expected)}`,
        () => deepEqual(getDotBadges(state), expected));

test('dot colors are distinct', () => {
    const colors = Object.values(DOT_COLORS);
    if (new Set(colors).size !== colors.length)
        throw new Error('dot colors must all differ');
});

if (failures) {
    print(`pillPriority: ${failures} failure(s)`);
    System.exit(1);
}
print('pillPriority: ok');
