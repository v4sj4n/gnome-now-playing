import System from 'system';
import {HILLS, hillHeight, rippleOffset, tones} from '../extension/services/wave.js';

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

test('the wavy line stays within the handle and rolls towards it', () => {
    for (const time of TIMES) {
        for (let x = 0; x <= 300; x++)
            ok(Math.abs(rippleOffset(x, time)) <= 3, `${x}, ${time}`);
    }
    ok(rippleOffset(6, 0) > 2.9 && Math.abs(rippleOffset(6 + 24 * 0.8 * 0.1, 0.1) - rippleOffset(6, 0)) < 0.01, 'not to the right');
});

const VEME = [0x85 / 255, 0xce / 255, 0xd1 / 255];
const near = (a, b) => a.every((channel, i) => Math.abs(channel - b[i]) < 0.01);
const linear = channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
const luminance = rgb => rgb.reduce((sum, channel, i) => sum + [0.2126, 0.7152, 0.0722][i] * linear(channel), 0);
const contrast = (a, b) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
};

test('the accent of Veme stays as it is on a dark surface', () => {
    const [main] = tones(VEME, VEME, false);
    ok(near(main, VEME), `${main}`);
});

test('every tone keeps the hue of its colour', () => {
    for (const light of [false, true]) {
        for (const [r, g, b] of tones([0.9, 0.1, 0.1], VEME, light))
            ok(r > g && Math.abs(g - b) < 0.01, `${[r, g, b]}`);
    }
});

test('the main tone stands out from the surface', () => {
    for (const colour of [[0.9, 0.1, 0.1], [0.05, 0.05, 0.4], [0.9, 0.9, 0.2], VEME]) {
        ok(contrast(tones(colour, VEME, false)[0], [0.15, 0.2, 0.2]) > 3, `${colour} on dark`);
        ok(contrast(tones(colour, VEME, true)[0], [1, 1, 1]) > 3, `${colour} on light`);
    }
});

test('a grey cover takes the fallback', () => {
    ok(near(tones([1, 1, 1], VEME, false)[0], VEME), 'not the accent');
});

test('a grey without a coloured fallback stays grey', () => {
    for (const light of [false, true]) {
        for (const [r, g, b] of tones([1, 1, 1], [1, 1, 1], light))
            ok(r === g && g === b, `${[r, g, b]}`);
    }
});

if (failures)
    System.exit(1);
