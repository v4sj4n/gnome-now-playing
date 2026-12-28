import {DOT_SIZE, FrameTime, LiquidMorph, placePassenger, Spring} from '../extension/services/liquidMorph.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

function test(name, fn) {
    fn();
    console.log(`PASS ${name}`);
}

const TARGET = {x: 440, y: 43, width: 560, height: 220, radius: 24};
const ANCHOR = {x: 720, y: 37, pill: 157, gap: 97};

function run(morph, seconds, fps = 60) {
    const frames = [];
    for (let i = 0; i <= seconds * fps; i++) {
        frames.push(morph.sample(TARGET, ANCHOR));
        morph.advance(1 / fps);
    }
    return frames;
}

function near(actual, expected, tolerance, what) {
    assert(Math.abs(actual - expected) <= tolerance, `${what}: expected ${expected}, got ${actual}`);
}

/** Every number in a shape changes by little from one frame to the next. */
function assertSmooth(frames) {
    const limits = {cy: 22, top: 18, width: 82, height: 38, radius: 14, tension: 26, sag: 7, tint: 0.35,
        contentOpacity: 0.36, contentScale: 0.16};
    for (let i = 1; i < frames.length; i++) {
        for (const [key, limit] of Object.entries(limits)) {
            assert(Number.isFinite(frames[i][key]), `${key} is not finite at frame ${i}`);
            const change = Math.abs(frames[i][key] - frames[i - 1][key]);
            assert(change <= limit, `${key} jumps by ${change} at frame ${i}`);
        }
    }
}

test('a spring sets off gently and comes to rest', () => {
    const s = new Spring(0, 0.3, 1);
    s.target = 1;
    s.step(1 / 240);
    assert(s.value < 0.001, `expected a gentle start, got ${s.value}`);
    for (let i = 0; i < 240; i++)
        s.step(1 / 240);
    assert(s.atRest(0.001, 0.01), 'should be at rest');
});

test('opening ends on exactly the dropdown', () => {
    const morph = new LiquidMorph();
    morph.setGoal(true);
    const frames = run(morph, 1);
    assert(morph.finished, 'should be finished within a second');
    const last = frames.at(-1);
    near(last.left, TARGET.x, 1, 'left');
    near(last.top, TARGET.y, 1, 'top');
    near(last.width, TARGET.width, 2, 'width');
    near(last.height, TARGET.height, 2, 'height');
    near(last.radius, TARGET.radius, 0.5, 'radius');
    near(last.sag, 0, 0.5, 'sag');
    near(last.contentScale, 1, 0.01, 'content scale');
    assert(last.contentOpacity === 1 && last.tint === 1, 'should have the look of the dropdown');
    assert(last.tension === 0, 'should have let go of the notch');
});

test('at rest, closed, there is only the notch with its wings', () => {
    const shape = new LiquidMorph().sample(TARGET, ANCHOR);
    assert(shape.bottom < ANCHOR.y, 'the drop should be inside of the notch');
    assert(shape.tension === 0, 'nothing should bulge out');
    assert(shape.contentOpacity === 0, 'the content should be hidden');
    near(shape.root.halfWidth, ANCHOR.pill, 0.01, 'half width');
    near(shape.root.bottom, ANCHOR.y, 0.01, 'bottom');
});

test('a drop hangs on the notch before it fills up', () => {
    const morph = new LiquidMorph();
    morph.setGoal(true);
    const drop = run(morph, 1).find(f => f.top > ANCHOR.y - 6 && f.bottom > ANCHOR.y + 30);
    assert(drop.width < 1.5 * DOT_SIZE, `should still be small, got ${drop.width}`);
    assert(drop.height > drop.width, 'should be stretched by falling');
    near(drop.radius, Math.min(drop.width, drop.height) / 2, 0.5, 'radius');
    // Of a gap, the smooth union bridges a third of the tension.
    assert(drop.tension / 3 > drop.top - ANCHOR.y, 'should be attached to the notch');
    assert(drop.contentOpacity === 0, 'should not have content yet');
});

test('the top stays near the bar while the rest fills up downward', () => {
    const morph = new LiquidMorph();
    morph.setGoal(true);
    for (const f of run(morph, 1))
        assert(f.top < TARGET.y + 20, `the top is at ${f.top}`);
});

test('opening and closing are smooth', () => {
    const morph = new LiquidMorph();
    morph.setGoal(true);
    assertSmooth(run(morph, 1));
    morph.setGoal(false);
    assertSmooth(run(morph, 1));
});

test('closing ends in the notch, and does finish', () => {
    const morph = new LiquidMorph();
    morph.reset(true);
    morph.setGoal(false);
    const last = run(morph, 1).at(-1);
    assert(morph.finished, 'should be finished within a second');
    assert(last.bottom < ANCHOR.y, `the drop is still out at ${last.bottom}`);
    near(last.root.halfWidth, ANCHOR.pill, 1, 'half width');
});

test('it can turn around at any time', () => {
    for (let at = 0.02; at < 0.8; at += 0.04) {
        for (const open of [true, false]) {
            const morph = new LiquidMorph();
            morph.reset(!open);
            morph.setGoal(open);
            const frames = run(morph, at);
            morph.setGoal(!open);
            assertSmooth([...frames, ...run(morph, 1.1)]);
            assert(morph.finished, `should finish after turning around at ${at}`);
        }
    }
});

test('it moves as evenly as the frames come', () => {
    // At 120 Hz, a timeline tells 8, 8 and 9 milliseconds.
    const time = new FrameTime();
    let [told, given] = [0, 0];
    for (let i = 0; i < 90; i++) {
        const seconds = [8, 8, 9][i % 3] / 1000;
        const even = time.next(seconds);
        told += seconds;
        given += even;
        if (i > 20)
            near(even, 1 / 120, 0.0002, `frame ${i}`);
    }
    near(given, told, 0.001, 'all of the time');

    const steady = new LiquidMorph();
    const halves = new LiquidMorph();
    for (const morph of [steady, halves])
        morph.setGoal(true);
    for (let i = 0; i < 60; i++) {
        steady.advance(1 / 60);
        halves.advance(1 / 120);
        halves.advance(1 / 120);
        near(halves.sample(TARGET, ANCHOR).width, steady.sample(TARGET, ANCHOR).width, 0.01, `width at frame ${i}`);
    }
});

test('a hitch does not make it jump', () => {
    const morph = new LiquidMorph();
    morph.setGoal(true);
    run(morph, 0.25);
    const before = morph.sample(TARGET, ANCHOR);
    morph.advance(0.5);
    assertSmooth([before, morph.sample(TARGET, ANCHOR)]);
});

test('reset is immediate', () => {
    const morph = new LiquidMorph();
    for (const open of [true, false]) {
        morph.reset(open);
        assert(morph.finished && morph.isOpening === open, `should be ${open ? 'open' : 'closed'}`);
    }
});

test('what the wings show rides in the liquid', () => {
    const start = {x: 580, y: 8, width: 20, height: 20};
    const end = {x: 460, y: 120, width: 56, height: 56};
    const morph = new LiquidMorph();
    const closed = placePassenger(morph.sample(TARGET, ANCHOR), start, end, {side: -1});
    near(closed.x, start.x, 0.01, 'x at the start');
    near(closed.y, start.y, 0.01, 'y at the start');
    assert(closed.opacity === 1, 'should be opaque at the start');

    morph.setGoal(true);
    const frames = run(morph, 1);
    for (const f of frames) {
        const p = placePassenger(f, start, end, {same: true, side: -1});
        const inBody = p.x >= f.left - 0.5 && p.x + p.width <= f.right + 0.5;
        const inRoot = p.x >= f.root.x - f.root.halfWidth - 0.5;
        assert(inBody || inRoot, `is outside of the liquid at ${p.x}`);
    }
    const same = placePassenger(frames.at(-1), start, end, {same: true, side: -1});
    near(same.x, end.x, 1, 'x at the end');
    near(same.width, end.width, 1, 'width at the end');
    assert(same.opacity === 1, 'should have become what is there');
    assert(placePassenger(frames.at(-1), start, end, {side: 1}).opacity === 0, 'others should dissolve');
});

// All of a notch falls, from a camera or from the edge of the screen.
const LOOSE = {...ANCHOR, top: 0, camera: false};
const CAMERA = {...LOOSE, camera: true};

function whole(open = false) {
    const morph = new LiquidMorph();
    morph.whole = true;
    morph.reset(open);
    return morph;
}

function runWhole(morph, seconds, anchor = LOOSE, fps = 60) {
    const frames = [];
    for (let i = 0; i <= seconds * fps; i++) {
        frames.push(morph.sample(TARGET, anchor));
        morph.advance(1 / fps);
    }
    return frames;
}

test('whole: at rest it is exactly the notch', () => {
    const shape = whole().sample(TARGET, LOOSE);
    near(shape.width, 2 * LOOSE.pill, 0.01, 'width');
    near(shape.bottom, LOOSE.y, 0.01, 'bottom');
    assert(shape.top + shape.radius < LOOSE.top, 'the upper corners should be off the screen');
    assert(shape.root.bottom < LOOSE.top && shape.tension === 0 && shape.sag === 0, 'nothing else should show');
});

test('whole: it never gets smaller than the notch by much', () => {
    const morph = whole();
    for (const open of [true, false]) {
        morph.setGoal(open);
        for (const f of runWhole(morph, 1)) {
            assert(f.width > 2 * LOOSE.pill * 0.88, `is only ${f.width} wide`);
            assert(f.height > (LOOSE.y - LOOSE.top) * 0.75, `is only ${f.height} high`);
        }
    }
});

test('whole: nothing of the notch stays when it is open', () => {
    const morph = whole();
    morph.setGoal(true);
    const last = runWhole(morph, 1).at(-1);
    assert(morph.finished, 'should be finished within a second');
    assert(last.root.bottom < LOOSE.top - 5, 'something still clings to the screen');
    near(last.left, TARGET.x, 1, 'left');
    near(last.top, TARGET.y, 1, 'top');
    near(last.width, TARGET.width, 2, 'width');
    near(last.height, TARGET.height, 2, 'height');
    near(last.radius, TARGET.radius, 0.5, 'radius');
    assert(last.tension === 0 && last.tint === 1 && last.contentOpacity === 1, 'should be the dropdown');
});

test('whole: what it hangs on stays behind the camera', () => {
    const morph = whole();
    for (const open of [true, false]) {
        morph.setGoal(open);
        for (const {root} of runWhole(morph, 1, CAMERA))
            assert(root.bottom < CAMERA.y && root.halfWidth < CAMERA.gap, 'it shows beside the camera');
    }
});

test('whole: it can turn around at any time, smoothly', () => {
    for (const anchor of [LOOSE, CAMERA]) {
        for (let at = 0.02; at < 1; at += 0.04) {
            for (const open of [true, false]) {
                const morph = whole(!open);
                morph.setGoal(open);
                const frames = runWhole(morph, at, anchor);
                morph.setGoal(!open);
                frames.push(...runWhole(morph, 1.1, anchor));
                assertSmooth(frames);
                assert(morph.finished, `should finish after turning around at ${at}`);
            }
        }
    }
});

test('whole: what the notch shows keeps its place in it', () => {
    const start = {x: 572, y: 8, width: 20, height: 20};
    const end = {x: 460, y: 120, width: 56, height: 56};
    const morph = whole();
    const closed = placePassenger(morph.sample(TARGET, LOOSE), start, end, {side: -1});
    near(closed.x, start.x, 0.01, 'x at the start');
    near(closed.y, start.y, 0.01, 'y at the start');
    morph.setGoal(true);
    const frames = runWhole(morph, 1);
    for (const f of frames) {
        const p = placePassenger(f, start, end, {same: true, side: -1});
        assert(p.x >= f.left && p.x + p.width <= f.right, `is beside the liquid at ${p.x}`);
        assert(p.y >= f.top && p.y + p.height <= f.bottom + 0.5, `is above or below the liquid at ${p.y}`);
    }
    near(placePassenger(frames.at(-1), start, end, {same: true}).x, end.x, 1, 'x at the end');
});

console.log('liquidMorph: ok');
