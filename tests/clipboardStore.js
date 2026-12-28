import System from 'system';
import {
    MAX_TEXT_BYTES,
    hasSensitiveMime,
    acceptsTextPayload,
    acceptsImagePayload,
    cleanText,
    isDuplicateText,
    entryCategory,
    matchesQuery,
    trimEntries,
    serializeEntries,
    parseEntries,
} from '../extension/services/clipboardRules.js';

// Tests for the pure clipboard history rules in
// extension/services/clipboardRules.js (extracted from ClipboardStore, which
// cannot be imported by plain gjs): FIFO eviction, MIME and size filtering,
// and entry serialization. Entry lists are newest-first, as ClipboardStore
// keeps them.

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

function deepEqual(actual, expected, path = 'value') {
    if (Object.is(actual, expected))
        return;
    if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object')
        throw new Error(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)]))
        deepEqual(actual[key], expected[key], `${path}.${key}`);
}

// Newest-first list of `count` entries of one type, ids n<count-1> .. n0.
function entriesOfType(type, count) {
    const entries = [];
    for (let i = count - 1; i >= 0; i--)
        entries.push({id: `${type[0]}${i}`, type, text: `text-${i}`});
    return entries;
}

test('the text size cap is 64 KB', () => {
    equal(MAX_TEXT_BYTES, 64 * 1024);
});

test('trimEntries keeps the newest 20 texts and evicts the older rest', () => {
    const entries = entriesOfType('text', 25);
    const {kept, evicted} = trimEntries(entries, 20, 10);
    equal(kept.length, 20);
    equal(kept[0].id, 't24'); // newest survives
    equal(kept[19].id, 't5');
    deepEqual(evicted.map(entry => entry.id), ['t4', 't3', 't2', 't1', 't0']);
    equal(entries.length, 25); // input not mutated
});

test('trimEntries keeps the newest 10 images', () => {
    const entries = entriesOfType('image', 15);
    const {kept, evicted} = trimEntries(entries, 20, 10);
    equal(kept.length, 10);
    equal(kept[0].id, 'i14');
    equal(kept[9].id, 'i5');
    deepEqual(evicted.map(entry => entry.id), ['i4', 'i3', 'i2', 'i1', 'i0']);
});

test('trimEntries bounds texts and images independently', () => {
    const entries = [...entriesOfType('text', 25), ...entriesOfType('image', 15)];
    const {kept, evicted} = trimEntries(entries, 20, 10);
    equal(kept.length, 30);
    equal(kept.filter(entry => entry.type === 'text').length, 20);
    equal(kept.filter(entry => entry.type === 'image').length, 10);
    equal(evicted.length, 10);
});

test('trimEntries preserves order within the limits', () => {
    const entries = entriesOfType('text', 3);
    const {kept, evicted} = trimEntries(entries, 20, 10);
    deepEqual(kept.map(entry => entry.id), ['t2', 't1', 't0']);
    equal(evicted.length, 0);
});

test('trimEntries keeps pinned entries, and does not count them', () => {
    const entries = entriesOfType('text', 5);
    entries[4].pinned = true;
    const {kept, evicted} = trimEntries(entries, 2, 10);
    deepEqual(kept.map(entry => entry.id), ['t4', 't3', 't0']);
    deepEqual(evicted.map(entry => entry.id), ['t2', 't1']);
});

test('matchesQuery ignores case and finds no images', () => {
    equal(matchesQuery({type: 'text', text: 'Hello World'}, 'world'), true);
    equal(matchesQuery({type: 'text', text: 'Hello World'}, 'moon'), false);
    equal(matchesQuery({type: 'image'}, 'world'), false);
    equal(matchesQuery({type: 'image'}, ''), true);
});

test('hasSensitiveMime detects password-manager hints', () => {
    equal(hasSensitiveMime(['application/x-kde-passwordManagerHint']), true);
    equal(hasSensitiveMime(['x-kde-passwordManagerHint']), true);
    equal(hasSensitiveMime(['application/x-gnome-password']), true);
    equal(hasSensitiveMime(['Application/X-KDE-PasswordManagerHint']), true); // case-insensitive
    equal(hasSensitiveMime(['text/plain', 'application/x-gnome-password']), true);
});

test('hasSensitiveMime accepts ordinary mimetypes', () => {
    equal(hasSensitiveMime(['text/plain']), false);
    equal(hasSensitiveMime(['image/png', 'text/plain']), false);
    equal(hasSensitiveMime([]), false);
});

test('acceptsTextPayload enforces the 64 KB cap', () => {
    equal(acceptsTextPayload(new Uint8Array(5)), true);
    equal(acceptsTextPayload(new Uint8Array(MAX_TEXT_BYTES)), true);
    equal(acceptsTextPayload(new Uint8Array(MAX_TEXT_BYTES + 1)), false);
    equal(acceptsTextPayload(new Uint8Array(0)), false);
    equal(acceptsTextPayload(null), false);
});

test('acceptsImagePayload enforces the given byte cap', () => {
    const maxBytes = 8 * 1024 * 1024; // clipboard-max-image-bytes default
    equal(acceptsImagePayload(new Uint8Array(1000), maxBytes), true);
    equal(acceptsImagePayload(new Uint8Array(maxBytes), maxBytes), true);
    equal(acceptsImagePayload(new Uint8Array(maxBytes + 1), maxBytes), false);
    equal(acceptsImagePayload(new Uint8Array(0), maxBytes), false);
    equal(acceptsImagePayload(null, maxBytes), false);
});

test('cleanText strips NULs and trims, rejecting whitespace-only text', () => {
    equal(cleanText('  hello  '), 'hello');
    equal(cleanText('\0abc\0'), 'abc');
    equal(cleanText('a\0b'), 'ab');
    equal(cleanText('   \n\t '), null);
    equal(cleanText(''), null);
});

test('isDuplicateText detects a re-copy of the newest text entry', () => {
    equal(isDuplicateText([{type: 'text', text: 'x'}], 'x'), true);
    equal(isDuplicateText([{type: 'text', text: 'x'}], 'y'), false);
    equal(isDuplicateText([{type: 'image'}], 'x'), false);
    equal(isDuplicateText([], 'x'), false);
});

test('entries round-trip through serializeEntries and parseEntries', () => {
    const entries = [
        {id: 'a', type: 'text', mimetype: 'text/plain', text: 'hello world', createdAtMs: 1700000000000},
        {id: 'b', type: 'image', mimetype: 'image/png', width: 120, height: 80, createdAtMs: 1700000000001},
    ];
    deepEqual(parseEntries(serializeEntries(entries)), entries);
});

test('parseEntries rejects unreadable or malformed indexes', () => {
    equal(parseEntries('not json'), null);
    equal(parseEntries('{"a":1}'), null); // not an array
    deepEqual(parseEntries('[{"id":1,"type":"text"}]'), []); // id not a string
    deepEqual(parseEntries('[{"id":"a","type":"video"}]'), []); // unknown type
    deepEqual(parseEntries('[null,42,{"id":"a","type":"text","text":"hi"}]'),
        [{id: 'a', type: 'text', text: 'hi'}]);
});

test('entryCategory: images, links and everything else', () => {
    const text = value => entryCategory({type: 'text', text: value});
    equal(entryCategory({type: 'image'}), 'image');
    equal(text('https://gnome.org/a?b=c#d'), 'link');
    equal(text('mailto:someone@example.org'), 'link');
    equal(text('www.gnome.org'), 'link');
    equal(text('see https://gnome.org'), 'text');
    equal(text('https://gnome.org\nhttps://gtk.org'), 'text');
    equal(text('note: buy milk'), 'text');
});

if (failures) {
    print(`clipboardStore: ${failures} failure(s)`);
    System.exit(1);
}
print('clipboardStore: ok');
