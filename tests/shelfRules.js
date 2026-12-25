import System from 'system';
import {
    MAX_ITEMS,
    parseUriList,
    toUriList,
    serializeShelf,
    parseShelf,
    numberedName,
    countLabel,
    transferStatus,
} from '../extension/services/shelfRules.js';

// Tests for the pure rules of the shelf in extension/services/shelfRules.js.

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
    const [a, b] = [actual, expected].map(value => JSON.stringify(value));
    if (a !== b)
        throw new Error(`expected ${b}, got ${a}`);
}

test('a uri list gives its local files once, in order', () => {
    equal(parseUriList('# comment\r\nfile:///b%20c\r\nhttps://x.org/a\r\nfile:///a\r\nfile:///b%20c\r\n\r\n'),
        ['file:///b%20c', 'file:///a']);
});
test('a uri list without files is empty', () => equal(parseUriList('https://x.org\n'), []));
test('files of another host are not local', () => equal(parseUriList('file://host/a'), []));
test('a uri list survives the clipboard', () => {
    const uris = ['file:///a', 'file:///b'];
    equal(toUriList(uris), 'file:///a\r\nfile:///b\r\n');
    equal(parseUriList(toUriList(uris)), uris);
});
test('the shelf survives being stored', () => equal(parseShelf(serializeShelf(['file:///a'])), ['file:///a']));
for (const text of ['', 'null', '[]', '{"version":2,"uris":[]}', '{"version":1}'])
    test(`${JSON.stringify(text)} is no shelf`, () => equal(parseShelf(text), null));
test('stored nonsense is left out', () => equal(parseShelf('{"version":1,"uris":[1,"x","file:///a"]}'), ['file:///a']));
test('a stored shelf is bounded', () => {
    const uris = Array.from({length: MAX_ITEMS + 5}, (_, i) => `file:///${i}`);
    equal(parseShelf(serializeShelf(uris)).length, MAX_ITEMS);
});
test('a taken name gets a number before its extension', () => {
    equal(numberedName('a.txt', 2), 'a (2).txt');
    equal(numberedName('a', 2), 'a (2)');
    equal(numberedName('.bashrc', 3), '.bashrc (3)');
});
test('counts read well', () => equal([countLabel(1), countLabel(2)], ['1 item', '2 items']));
test('transfers read well', () => {
    equal(transferStatus({state: 'waiting', code: '1234'}), 'Waiting for an answer · code 1234');
    equal(transferStatus({state: 'transferring', size: 200, done: 99}), 'Sending 49%');
    equal(transferStatus({state: 'transferring', size: 0, done: 0}), 'Sending');
    equal(transferStatus({state: 'completed'}), 'Sent');
    equal(transferStatus({state: 'failed', hint: 'The phone left.'}), 'The phone left.');
    equal(transferStatus({state: 'declined'}), 'Declined');
    equal(transferStatus({state: 'something new'}), 'Not sent');
});

if (failures) {
    print(`shelfRules: ${failures} failure(s)`);
    System.exit(1);
}
print('shelfRules: ok');
