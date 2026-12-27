import System from 'system';
import {
    clampFanRpm,
    findControllableFanIndices,
    formatFanPercent,
    formatFanTarget,
    fractionToRpm,
    parseFanLeaseKeepaliveMs,
    parseFanRpm,
    rpmToFraction,
} from '../extension/services/fanControlParser.js';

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

function approxEqual(actual, expected) {
    if (Math.abs(actual - expected) > 1e-9)
        throw new Error(`expected ~${expected}, got ${actual}`);
}

function deepEqual(actual, expected, path = 'value') {
    if (Object.is(actual, expected))
        return;
    if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object')
        throw new Error(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)]))
        deepEqual(actual[key], expected[key], `${path}.${key}`);
}

test('parseFanRpm parses non-negative integers', () => {
    equal(parseFanRpm('3359\n'), 3359);
    equal(parseFanRpm('0'), 0);
    equal(parseFanRpm(' 6550 \n'), 6550);
});

test('parseFanRpm rejects invalid values', () => {
    equal(parseFanRpm(''), null);
    equal(parseFanRpm('-100'), null);
    equal(parseFanRpm('3359.5'), null);
    equal(parseFanRpm('abc'), null);
    equal(parseFanRpm('999999'), null);
});

test('clampFanRpm clamps and rounds within bounds', () => {
    equal(clampFanRpm(1000, 2317, 6550), 2317);
    equal(clampFanRpm(9000, 2317, 6550), 6550);
    equal(clampFanRpm(4000.6, 2317, 6550), 4001);
    equal(clampFanRpm(NaN, 2317, 6550), 2317);
});

test('rpmToFraction and fractionToRpm round-trip within bounds', () => {
    approxEqual(rpmToFraction(2317, 2317, 6550), 0);
    approxEqual(rpmToFraction(6550, 2317, 6550), 1);
    approxEqual(rpmToFraction(4433.5, 2317, 6550), 0.5);
    equal(fractionToRpm(0, 2317, 6550), 2317);
    equal(fractionToRpm(1, 2317, 6550), 6550);
    equal(fractionToRpm(0.5, 2317, 6550), 4434);
    equal(fractionToRpm(-1, 2317, 6550), 2317);
    equal(fractionToRpm(2, 2317, 6550), 6550);
});

test('formatFanTarget writes 0 for auto and clamped RPM for manual', () => {
    equal(formatFanTarget('auto', 5000, 2317, 6550), '0');
    equal(formatFanTarget('manual', 5000, 2317, 6550), '5000');
    equal(formatFanTarget('manual', 1000, 2317, 6550), '2317');
    equal(formatFanTarget('manual', 8000, 2317, 6550), '6550');
});

test('parseFanLeaseKeepaliveMs uses half the lease clamped to 5s..60s', () => {
    equal(parseFanLeaseKeepaliveMs('120\n'), 60000);
    equal(parseFanLeaseKeepaliveMs('60'), 30000);
    equal(parseFanLeaseKeepaliveMs('10'), 5000);
    equal(parseFanLeaseKeepaliveMs('2'), 5000);
    equal(parseFanLeaseKeepaliveMs('3600'), 60000);
    equal(parseFanLeaseKeepaliveMs('invalid', 45000), 45000);
});

test('findControllableFanIndices returns sorted indices with input and target', () => {
    deepEqual(findControllableFanIndices([
        'fan2_input', 'fan2_target', 'fan1_input', 'fan3_input', 'fan1_target', 'temp1_input',
    ]), [1, 2]);
    deepEqual(findControllableFanIndices(['fan1_input', 'fan1_max']), []);
});

test('formatFanPercent formats relative RPM percentage', () => {
    equal(formatFanPercent(2317, 2317, 6550), '0%');
    equal(formatFanPercent(6550, 2317, 6550), '100%');
    equal(formatFanPercent(4434, 2317, 6550), '50%');
});

if (failures) {
    print(`fanControlParser: ${failures} failure(s)`);
    System.exit(1);
}
print('fanControlParser: ok');
