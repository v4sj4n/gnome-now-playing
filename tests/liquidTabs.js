import {LiquidTabs} from '../extension/services/liquidTabs.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

function test(name, fn) {
    fn();
    console.log(`PASS ${name}`);
}

function run(liquid, seconds, fps = 60) {
    const frames = [];
    for (let i = 0; i <= seconds * fps; i++) {
        frames.push(liquid.sample(1, 557));
        liquid.advance(1 / fps);
    }
    return frames;
}

function start(left, right) {
    const liquid = new LiquidTabs();
    liquid.place(left, right);
    return liquid;
}

test('The liquid reaches ahead, gets thin and comes to rest in the new tab', () => {
    for (const [from, to] of [[[4, 124], [432, 552]], [[432, 552], [4, 124]]]) {
        const liquid = start(...from);
        liquid.move(...to);
        const frames = run(liquid, 1.5);
        assert(Math.max(...frames.map(f => f.right - f.left)) > 220, 'it stretches');
        assert(Math.max(...frames.map(f => f.pinch)) > 0.3, 'it gets thin');
        assert(frames.every(f => f.left >= 1 && f.right <= 557 && f.right > f.left), 'it stays in the bar');
        assert(frames.every(f => f.pinch < 0.8 && f.pinch >= -0.12), 'it never breaks or spills');
        assert(liquid.finished, 'it rests');
        const last = frames.at(-1);
        assert(Math.abs(last.left - to[0]) < 0.3 && Math.abs(last.right - to[1]) < 0.3, 'it arrives');
    }
});

test('Turning around halfway does not jump', () => {
    const liquid = start(4, 124);
    liquid.move(432, 552);
    const before = run(liquid, 0.12).at(-1);
    const from = liquid.sample(1, 557);
    liquid.move(4, 124);
    const after = liquid.sample(1, 557);
    assert(from.left === after.left && from.right === after.right, 'it goes on from where it was');
    assert(after.right > before.left, 'it is still whole');
    run(liquid, 1.5);
    assert(liquid.finished, 'it rests');
});

test('Finishing jumps to the tab it was going to', () => {
    const liquid = start(4, 124);
    liquid.move(200, 320);
    run(liquid, 0.1);
    liquid.finish();
    const {left, right, pinch, flow} = liquid.sample(1, 557);
    assert(left === 200 && right === 320 && pinch === 0 && flow === 1, 'it is there');
});
