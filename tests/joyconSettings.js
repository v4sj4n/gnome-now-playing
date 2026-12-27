import System from 'system';
import {newlyConnected, newlyDisconnected, parseControllers} from '../extension/services/joyconSettings.js';

// Tests for reading the settings of the joy2con driver in extension/services/joyconSettings.js.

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

const settings = (left, right) => JSON.stringify({mode: 'pro', controllers: {
    'AA': {side: 'left', last_seen: left},
    'BB': {side: 'right', last_seen: right},
    'CC': {side: 'grip'},
}});

test('settings of the driver', () => {
    const known = parseControllers(settings(10, 20));
    ok(known.size === 2, 'only Joy-Cons');
    ok(known.get('AA').side === 'left' && known.get('AA').lastSeen === 10, 'left');
    for (const text of ['', 'null', '[]', '{}', '{"controllers":null}', '{"mode"'])
        ok(parseControllers(text).size === 0, text);
});

test('only a Joy-Con that connects is new', () => {
    const before = parseControllers(settings(10, 20));
    const sides = after => newlyConnected(before, parseControllers(after)).join();
    ok(sides(settings(10, 20)) === '', 'another setting changed');
    ok(sides(settings(10, 21)) === 'right', 'a known one');
    ok(newlyConnected(new Map(), before).length === 2, 'the first ones ever');
});

test('reports which Joy-Cons disconnected', () => {
    ok(newlyDisconnected(['left', 'right'], ['left', 'right']).join() === '', 'none left');
    ok(newlyDisconnected(['left', 'right'], ['right']).join() === 'left', 'left left');
    ok(newlyDisconnected(['left', 'right'], ['left']).join() === 'right', 'right left');
    ok(newlyDisconnected(['left', 'right'], []).join() === 'left,right', 'both left');
    ok(newlyDisconnected(['left'], ['left', 'right']).join() === '', 'right joined');
    ok(newlyDisconnected([], []).join() === '', 'still empty');
});

if (failures)
    System.exit(1);
