import System from 'system';
import {HILLS, hillHeight, palette} from '../extension/services/wave.js';

// Tests for the pure maths of the seek bar in extension/services/wave.js.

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

function ok(condition, message) {
    if (!condition)
        throw new Error(message);
}

const TIMES = Array.from({length: 400}, (_, i) => i * 0.37);

test('hills only rise, and stay below their limit', () => {
    for (const hill of HILLS) {
        for (const time of TIMES) {
            for (let x = 0; x <= 300; x += 5) {
                const y = hillHeight(hill, x, 300, time);
                ok(y >= 0 && y <= 1, `${y} at ${x}, ${time}`);
            }
        }
    }
});

test('hills are flat at both ends', () => {
    for (const hill of HILLS) {
        for (const time of TIMES) {
            ok(hillHeight(hill, 0, 300, time) === 0 && hillHeight(hill, 300, 300, time) === 0, 'not 0 at an end');
            ok(hillHeight(hill, 1, 300, time) < 0.01 && hillHeight(hill, 299, 300, time) < 0.01, 'a step at an end');
        }
    }
});

test('there is always a hill to see', () => {
    for (const time of TIMES) {
        let top = 0;
        for (let x = 0; x <= 300; x += 3)
            top = Math.max(top, ...HILLS.map(hill => hillHeight(hill, x, 300, time)));
        ok(top > 0.3, `${top} at ${time}`);
    }
});

test('nothing is drawn before the song has moved', () => {
    ok(hillHeight(HILLS[0], 0, 0, 1) === 0, 'not 0');
    ok(hillHeight(HILLS[0], 5, 10, 1) < 0.1, 'too high for a short line');
});

test('colours follow the cover', () => {
    const [main] = palette([0.9, 0.1, 0.1], [0, 0, 1]);
    ok(main[0] > 0.8 && main[1] < 0.4 && main[2] < 0.4, `${main}`);
    for (const colour of palette([0.9, 0.1, 0.1], [0, 0, 1]))
        ok(colour.every(channel => channel >= 0 && channel <= 1), `${colour}`);
});

test('blue leans to violet, never to green', () => {
    const [, second, third] = palette([0.2, 0.6, 0.9], [0, 0, 1]);
    for (const [r, g, b] of [second, third])
        ok(b > g && r > g, `${[r, g, b]}`);
});

test('a grey cover takes the fallback', () => {
    const [main] = palette([1, 1, 1], [0.2, 0.5, 0.9]);
    ok(main[2] > main[0], `${main}`);
});

if (failures)
    System.exit(1);
