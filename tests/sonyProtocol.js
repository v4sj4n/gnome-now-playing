import System from 'system';
import {ACK, ASK_COLOR, COMMAND, Decoder, encode, parseColor} from '../extension/services/sonyProtocol.js';

// Tests for the messages of Sony headphones in extension/services/sonyProtocol.js.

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
    const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
    if (a !== b)
        throw new Error(`${a} is not ${b}`);
}

test('a question is framed, with its length and sum', () => {
    equal([...encode(COMMAND, 1, ASK_COLOR)], [0x3e, 0x0c, 1, 0, 0, 0, 2, 4, 3, 0x16, 0x3c]);
    equal([...encode(ACK, 0)], [0x3e, 1, 0, 0, 0, 0, 0, 1, 0x3c]);
});

test('what is special is escaped, and comes back', () => {
    const payload = [0x3c, 0x3d, 0x3e, 0x2c, 0xff];
    const bytes = encode(COMMAND, 0, payload);
    equal([...bytes].slice(7, 13), [0x3d, 0x2c, 0x3d, 0x2d, 0x3d, 0x2e]);
    equal(new Decoder().push(bytes), [{type: COMMAND, sequence: 0, payload}]);
});

test('messages can come in pieces, together, and after noise', () => {
    const decoder = new Decoder();
    const bytes = [0x12, 0x3c, ...encode(ACK, 1), ...encode(COMMAND, 0, [5, 3, 1, 5])];
    equal(bytes.flatMap(byte => decoder.push([byte])).map(({type}) => type), [ACK, COMMAND]);
    equal(new Decoder().push(bytes).length, 2);
});

test('a broken message is dropped', () => {
    const broken = encode(COMMAND, 0, [5, 3, 1, 5]);
    broken[9] ^= 1;
    equal(new Decoder().push([...broken, 0x3e, 0x3c, 0x3e, 1, 2, 0x3c]), []);
});

test('the color is in the answer', () => {
    equal([5, 1, 0x15, 0x0e, 0, 0x7f].map(color => parseColor([5, 3, 0x10, color])),
        ['blue', 'black', 'blue', 'violet', null, null]);
    equal([parseColor([1, 0]) === undefined, parseColor([5, 1, 3, 1]) === undefined, parseColor([5, 3]) === undefined],
        [true, true, true]);
});

if (failures)
    System.exit(1);
