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
    const names = new Set();
    const show = motion.show.bind(motion);
    const leave = motion.leave.bind(motion);
    motion.show = list => {
        list.forEach(name => names.add(name));
        show(list);
    };
    motion.leave = (list, kept) => {
        list.forEach(name => names.add(name));
        leave(list, kept);
    };
    for (let time = 0; time < 12; time += frame) {
        while (due.length && due[0][0] <= time)
            due.shift()[1](motion);
        motion.advance(frame);
        frames.push({time, card: motion.card, size: motion.size, gleam: motion.gleam,
            poses: Object.fromEntries([...names].map(name => [name, motion.pose(name)]))});
        if (motion.finished && !due.length)
            return frames;
    }
    throw new Error('never ends');
}

const solo = m => m.show(['left']);
const both = m => m.show(['left', 'right']);
const leaveSolo = m => m.leave(['device']);
const leaveBoth = m => m.leave(['left', 'right']);
const keepRight = m => m.leave(['left', 'right'], ['right']);
const keepLeft = m => m.leave(['left', 'right'], ['left']);
const PLAYS = {
    'one part': {0: solo},
    'a pair': {0: both},
    'a second part early': {0: solo, 0.2: both},
    'a second part late': {0: solo, 1.4: both},
    'a second part while it leaves': {0: solo, 2.15: both},
    'dismissed while it comes': {0: both, 0.15: m => m.dismiss()},
    'dismissed while it docks': {0: both, 0.75: m => m.dismiss()},
    'one part removed': {0: leaveSolo},
    'both removed': {0: leaveBoth},
    'left removed, right kept': {0: keepRight},
    'right removed, left kept': {0: keepLeft},
    'second removed while first leaves': {0: keepRight, 0.7: m => m.leave(['right'], [])},
    'removed while docking': {0: both, 0.7: keepRight},
    'reconnected while leaving': {0: leaveBoth, 0.65: both},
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

test('removing one part keeps the other centered and gleams it', () => {
    for (const [name, kept, gone] of [
        ['left removed, right kept', 'right', 'left'],
        ['right removed, left kept', 'left', 'right'],
    ]) {
        const frames = play(PLAYS[name]);
        const lit = frames.filter(f => f.gleam !== null);
        ok(lit.length > 20, `${name}: no gleam`);
        const end = lit.at(-1);
        ok(Math.abs(end.poses[kept].x) < 1 && Math.abs(end.poses[kept].angle) < 0.5, `${name}: kept at ${JSON.stringify(end.poses[kept])}`);
        ok(end.poses[kept].opacity === 1 && end.poses[kept].desaturate === 0 && end.poses[kept].scale > 0.98, `${name}: kept dimmed`);
        ok(end.poses[gone].opacity < 0.15 && end.poses[gone].desaturate > 0.9 && Math.abs(end.poses[gone].angle) < 0.1 && Math.abs(end.poses[gone].x) > 55,
            `${name}: gone at ${JSON.stringify(end.poses[gone])}`);
        ok(frames.every(({poses: {left, right}}) => right.x - left.x >= WIDTH - 1), `${name}: overlaps`);
        ok(frames.at(-1).time < 3.0, `${name}: too long (${frames.at(-1).time})`);
    }
});

test('removing both uncouples upright, desaturates and fades without a gleam', () => {
    const frames = play(PLAYS['both removed']);
    ok(frames.every(f => f.gleam === null), 'gleams on disconnect');
    const last = frames.at(-1);
    ok(last.poses.left.x < -38 && last.poses.right.x > 38, `did not uncouple: ${last.poses.left.x}, ${last.poses.right.x}`);
    ok(Math.abs(last.poses.left.angle) < 0.1 && Math.abs(last.poses.right.angle) < 0.1, 'tilted on disconnect');
    ok(last.poses.left.y < 1 && last.poses.right.y < 1, 'dropped on disconnect');
    ok(last.poses.left.desaturate > 0.9 && last.poses.right.desaturate > 0.9, 'did not desaturate');
    ok(last.poses.left.opacity < 0.25 && last.poses.right.opacity < 0.25, `did not fade: ${last.poses.left.opacity}, ${last.poses.right.opacity}`);
    ok(last.poses.left.scale < 0.98 && last.poses.left.scale > 0.9, `unexpected scale: ${last.poses.left.scale}`);
    ok(last.time < 2.1, `too long: ${last.time}`);
});

test('removing a single device stays upright, desaturates and fades without a gleam', () => {
    const frames = play(PLAYS['one part removed']);
    ok(frames.every(f => f.gleam === null), 'gleams on disconnect');
    const last = frames.at(-1);
    ok(Math.abs(last.poses.device.angle) < 0.1 && Math.abs(last.poses.device.y) < 1, `moved off center: ${JSON.stringify(last.poses.device)}`);
    ok(last.poses.device.desaturate > 0.9 && last.poses.device.opacity < 0.25 && last.poses.device.scale > 0.9,
        `unexpected end: ${JSON.stringify(last.poses.device)}`);
    ok(last.time < 2.1, `too long: ${last.time}`);
});

test('without motion, keeping one shows only the kept part at center', () => {
    const frames = play(PLAYS['left removed, right kept'], true);
    ok(frames.every(({card, gleam, poses}) => card.y === 0 && gleam === null &&
        poses.right.x === 0 && poses.right.opacity === 1 && poses.left.opacity === 0), 'moved or wrong visibility');
});

test('removing both after keeping one fades the second smoothly', () => {
    const frames = play(PLAYS['second removed while first leaves']);
    const last = frames.at(-1);
    ok(last.poses.left.opacity < 0.1 && last.poses.right.opacity < 0.25,
        `did not fade both: ${last.poses.left.opacity}, ${last.poses.right.opacity}`);
});

test('reconnecting while leaving brings both back docked and gleaming', () => {
    const frames = play(PLAYS['reconnected while leaving']);
    const lit = frames.findLast(({gleam}) => gleam !== null);
    ok(lit, 'never gleamed after reconnect');
    ok(Math.abs(lit.poses.right.x - lit.poses.left.x - WIDTH - 1) < 0.5, 'did not redock');
    ok(lit.poses.left.opacity > 0.99 && lit.poses.right.opacity > 0.99, 'stayed faded');
});

if (failures)
    System.exit(1);
