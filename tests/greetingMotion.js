import System from 'system';
import {CARD, GreetingMotion, Spring} from '../extension/services/greetingMotion.js';

// Tests for the pure motion of the device card in extension/services/greetingMotion.js.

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

const WIDTH = 55;
const FRAME = 1 / 60;

// Plays until the card is gone. `events` are {time: motion => ...}. Returns all frames.
function play(events, still = false, frame = FRAME) {
    const motion = new GreetingMotion(WIDTH, still);
    const due = Object.entries(events).map(([time, act]) => [Number(time), act]).sort((a, b) => a[0] - b[0]);
    const frames = [];
    let names = [];
    const show = motion.show.bind(motion);
    motion.show = list => {
        names = list;
        show(list);
    };
    for (let time = 0; time < 12; time += frame) {
        while (due.length && due[0][0] <= time)
            due.shift()[1](motion);
        motion.advance(frame);
        frames.push({time, card: motion.card, size: motion.size, gleam: motion.gleam,
            poses: Object.fromEntries(names.map(name => [name, motion.pose(name)]))});
        if (motion.finished && !due.length)
            return frames;
    }
    throw new Error('never ends');
}

const solo = m => m.show(['left']);
const both = m => m.show(['left', 'right']);
const PLAYS = {
    'one part': {0: solo},
    'a pair': {0: both},
    'a second part early': {0: solo, 0.2: both},
    'a second part late': {0: solo, 1.4: both},
    'a second part while it leaves': {0: solo, 2.15: both},
    'dismissed while it comes': {0: both, 0.15: m => m.dismiss()},
    'dismissed while it docks': {0: both, 0.75: m => m.dismiss()},
};

test('a spring reaches its target, and does not overshoot when damped', () => {
    const spring = new Spring(0, 100, 0.4);
    let highest = 0;
    for (let i = 0; i < 240; i++) {
        spring.step(1 / 240);
        highest = Math.max(highest, spring.value);
    }
    ok(spring.atRest, `at ${spring.value}`);
    ok(highest < 100.01, `overshoots to ${highest}`);
});

test('the card begins and ends behind the bar', () => {
    for (const [name, events] of Object.entries(PLAYS)) {
        const frames = play(events);
        ok(frames[0].card.y < -CARD.height, `${name} begins at ${frames[0].card.y}`);
        ok(frames.at(-1).card.y < -CARD.height, `${name} ends at ${frames.at(-1).card.y}`);
        ok(frames.every(f => f.card.y <= 6), `${name} goes too far`);
    }
});

test('nothing jumps, whenever something changes', () => {
    for (const [name, events] of Object.entries(PLAYS)) {
        const frames = play(events, false, 1 / 240);
        for (let i = 1; i < frames.length; i++) {
            const [a, b] = [frames[i - 1], frames[i]];
            const at = `${name} at ${b.time.toFixed(2)}`;
            ok(Math.abs(b.card.y - a.card.y) < 12, `${at}: card ${b.card.y - a.card.y}`);
            for (const part of Object.keys(a.poses)) {
                const [p, q] = [a.poses[part], b.poses[part]];
                ok(Math.abs(p.x - q.x) < 2.5 && Math.abs(p.y - q.y) < 10 && Math.abs(p.angle - q.angle) < 1,
                    `${at}: ${part} from ${JSON.stringify(p)} to ${JSON.stringify(q)}`);
            }
        }
    }
});

test('a pair ends docked, upright and at its size', () => {
    for (const name of ['a pair', 'a second part early', 'a second part late', 'a second part while it leaves']) {
        const {poses: {left, right}, size} = play(PLAYS[name]).findLast(({gleam}) => gleam !== null);
        ok(Math.abs(right.x - left.x - WIDTH - 1) < 0.2 && Math.abs(right.x + left.x) < 0.1, `${name}: ${left.x}, ${right.x}`);
        ok(Math.abs(left.angle) + Math.abs(right.angle) < 0.1, `${name} leans`);
        ok(Math.abs(size - 1) < 0.01, `${name}: size ${size}`);
    }
});

test('the parts of a pair never overlap', () => {
    for (const name of ['a pair', 'a second part late']) {
        for (const {poses: {left, right}, time} of play(PLAYS[name], false, 1 / 240)) {
            // One that arrives late falls past the first, which has made room by then.
            if (right && Math.abs(right.y - left.y) < 60)
                ok(right.x - left.x >= WIDTH - 12, `${name} at ${time}: ${right.x - left.x}`);
        }
    }
});

test('the light sweeps once', () => {
    for (const name of ['one part', 'a pair']) {
        const lit = play(PLAYS[name]).filter(f => f.gleam !== null);
        ok(lit.length > 30, `${name}: ${lit.length} frames`);
        ok(lit.every((f, i) => !i || f.gleam > lit[i - 1].gleam), `${name} goes back`);
    }
});

test('it takes no longer than it has to', () => {
    ok(play(PLAYS['one part']).at(-1).time < 2.8, 'one part');
    ok(play(PLAYS['a pair']).at(-1).time < 3.2, 'a pair');
});

test('without motion it only fades', () => {
    const frames = play(PLAYS['a pair'], true);
    ok(frames.every(({card, poses, gleam}) => card.y === 0 && gleam === null && poses.left.x === -28), 'moves');
    ok(frames[0].card.opacity < 0.2 && frames.some(f => f.card.opacity === 1) && frames.at(-1).card.opacity === 0, 'fades');
});

if (failures)
    System.exit(1);
