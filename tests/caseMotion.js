import System from 'system';
import {CaseMotion} from '../extension/services/caseMotion.js';
import {CARD} from '../extension/services/greetingMotion.js';

// Tests for the pure motion of earbuds in extension/services/caseMotion.js.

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

const pose = (x, y, angle = 0, scale = 1) => ({x, y, angle, scale});
const POSES = {
    case: {seat: pose(0, 2), out: pose(0, 42, 0, 0.9)},
    left: {seat: pose(-26, 4, -32, 0.8), out: pose(-42, -54, -8)},
    right: {seat: pose(26, 4, 32, 0.8), out: pose(42, -54, 8)},
};
const PARTS = ['case', 'left', 'right', 'front'];

function play(events = {}, still = false, method = 'show') {
    const motion = new CaseMotion(POSES, still);
    motion[method](PARTS);
    const due = Object.entries(events).map(([time, act]) => [Number(time), act]);
    const frames = [];
    for (let time = 0; time < 12; time += 1 / 240) {
        while (due.length && due[0][0] <= time)
            due.shift()[1](motion);
        motion.advance(1 / 240);
        frames.push({time, card: motion.card, gleam: motion.gleam,
            ...Object.fromEntries(PARTS.map(name => [name, motion.pose(name)]))});
        if (motion.finished)
            return frames;
    }
    throw new Error('never ends');
}

const near = (a, b, by = 0.6) => ['x', 'y', 'angle'].every(key => Math.abs(a[key] - b[key]) < by) &&
    Math.abs(a.scale - b.scale) < 0.01;

test('the buds arrive in the case, and move with it', () => {
    for (const frame of play().filter(({time}) => time < 0.49)) {
        ok(Math.abs(frame.left.x + 26) < 0.01 && Math.abs(frame.left.y - frame.case.y - 4) < 0.01,
            `at ${frame.time}: ${JSON.stringify(frame.left)}`);
    }
});

test('they sink a little, then come out to their places', () => {
    const frames = play();
    const depth = Math.max(...frames.map(({left, case: box}) => left.y - box.y));
    ok(depth > 5 && depth < 14, `sinks to ${depth}`);
    const lit = frames.findLast(({gleam}) => gleam !== null);
    for (const name of ['case', 'left', 'right'])
        ok(near(lit[name], POSES[name].out), `${name} is at ${JSON.stringify(lit[name])}`);
});

test('they are back in the case before it is gone', () => {
    const frames = play();
    const gone = frames.find(({time, card}) => time > 1 && card.y < -CARD.height / 2);
    ok(near(gone.case, POSES.case.seat, 3), `case at ${JSON.stringify(gone.case)}`);
    for (const [name, x] of [['left', -26], ['right', 26]])
        ok(Math.abs(gone[name].x - x) < 3 && Math.abs(gone[name].y - gone.case.y - 4) < 4, `${name} at ${JSON.stringify(gone[name])}`);
});

test('no speed changes at once', () => {
    const frames = play().filter(({time}) => time > 0.02);
    for (const name of ['case', 'left', 'right']) {
        const speeds = frames.slice(1).map((b, i) => (b[name].y - frames[i][name].y) * 240);
        speeds.slice(1).forEach((speed, i) => ok(Math.abs(speed - speeds[i]) < 45, `${name}: ${speeds[i]} to ${speed} at ${frames[i].time}`));
    }
});

test('the front of the case never leaves it', () => {
    ok(play().every(frame => near(frame.front, frame.case, 1e-9)), 'apart');
});

test('nothing jumps, even when it is sent away while the buds rise', () => {
    for (const events of [{}, {0.2: m => m.dismiss()}, {0.7: m => m.dismiss()}, {1: m => m.show()}, {2.4: m => m.show()}]) {
        const frames = play(events);
        frames.slice(1).forEach((b, i) => {
            const a = frames[i];
            ok(Math.abs(a.card.y - b.card.y) < 12, `card at ${b.time}`);
            for (const name of PARTS)
                ok(near(a[name], b[name], 5), `${name} at ${b.time}`);
        });
    }
});

test('the light comes when they are out, and it does not take long', () => {
    const frames = play();
    const lit = frames.filter(({gleam}) => gleam !== null);
    ok(lit[0].time > 0.9 && lit[0].left.y < -40, `lit at ${lit[0].time}, ${lit[0].left.y}`);
    ok(frames.at(-1).time < 3.4, `takes ${frames.at(-1).time}`);
    ok(frames.at(-1).card.y < -CARD.height, 'still there');
});

test('without motion it only fades, with the buds out', () => {
    ok(play({}, true).every(frame => frame.card.y === 0 && near(frame.left, POSES.left.out)), 'moves');
});

test('disconnecting earbuds starts out, tucks them back in and fades without gleaming', () => {
    const frames = play({}, false, 'leave');
    ok(frames.every(frame => frame.gleam === null), 'gleams on disconnect');
    ok(near(frames[0].left, {...POSES.left.out, y: POSES.left.out.y - 46}, 2), `did not start out: ${JSON.stringify(frames[0].left)}`);
    const last = frames.at(-1);
    ok(near(last.case, POSES.case.seat, 4), `case at ${JSON.stringify(last.case)}`);
    ok(Math.abs(last.left.x + 26) < 4 && Math.abs(last.right.x - 26) < 4, `buds did not tuck: ${last.left.x}, ${last.right.x}`);
    ok(last.card.opacity < 0.25, `card did not fade: ${last.card.opacity}`);
    ok(last.case.desaturate > 0.85, `did not desaturate: ${last.case.desaturate}`);
    ok(last.time < 2.2, `takes ${last.time}`);
    frames.slice(1).forEach((b, i) => {
        const a = frames[i];
        ok(Math.abs(a.card.y - b.card.y) < 12, `card jumped at ${b.time}`);
        for (const name of PARTS)
            ok(near(a[name], b[name], 5), `${name} jumped at ${b.time}`);
    });
});

test('disconnecting while buds rise tucks them smoothly without jumps', () => {
    const frames = play({0.65: m => m.leave()});
    ok(frames.at(-1).card.opacity < 0.2, 'did not fade');
    frames.slice(1).forEach((b, i) => {
        const a = frames[i];
        ok(Math.abs(a.card.y - b.card.y) < 12, `card jumped at ${b.time}`);
        for (const name of PARTS)
            ok(near(a[name], b[name], 5), `${name} jumped at ${b.time}`);
    });
});

test('without motion, disconnecting only fades with buds seated', () => {
    const frames = play({}, true, 'leave');
    ok(frames.every(frame => frame.card.y === 0 && near(frame.case, POSES.case.seat)), 'moved');
    ok(frames.at(-1).card.opacity === 0, 'did not fade');
});

if (failures)
    System.exit(1);
