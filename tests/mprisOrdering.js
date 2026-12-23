import System from 'system';
import {pickCurrent} from '../extension/services/mprisOrdering.js';

/**
 * Tests the Players._pick() ordering logic, extracted as the pure
 * pickCurrent() in extension/services/mprisOrdering.js (players.js itself
 * cannot be imported by plain gjs: it imports resource:/// GNOME Shell
 * modules). Players._pick() delegates to this function.
 *
 * Priority: selected player > most-recently-started playing > current (if it
 * still has a track) > first source > null. Players without a title are
 * never picked.
 */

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
        throw new Error(`expected ${expected}, got ${actual}`);
}

function player(busName, {title = 'Track', playing = false, startedAt = 0} = {}) {
    return {busName, title, playing, startedAt};
}

test('no players picks null', () => {
    equal(pickCurrent([], '', null), null);
});

test('a single source is picked even when not playing', () => {
    const a = player('org.mpris.MediaPlayer2.a');
    equal(pickCurrent([a], '', null), a);
});

test('a player without a track title is never picked', () => {
    const noTrack = player('org.mpris.MediaPlayer2.browser', {title: ''});
    const withTrack = player('org.mpris.MediaPlayer2.spotify');
    equal(pickCurrent([noTrack, withTrack], '', null), withTrack);
    equal(pickCurrent([noTrack], '', null), null);
});

test('the selected player wins over a more recently started one', () => {
    const a = player('org.mpris.MediaPlayer2.a', {playing: true, startedAt: 100});
    const b = player('org.mpris.MediaPlayer2.b', {playing: true, startedAt: 200});
    equal(pickCurrent([a, b], a.busName, null), a);
});

test('the most recently started playing player wins', () => {
    const a = player('org.mpris.MediaPlayer2.a', {playing: true, startedAt: 100});
    const b = player('org.mpris.MediaPlayer2.b', {playing: true, startedAt: 200});
    equal(pickCurrent([a, b], '', null), b);
});

test('a playing player beats a paused one that started later', () => {
    const paused = player('org.mpris.MediaPlayer2.a', {playing: false, startedAt: 999});
    const playing = player('org.mpris.MediaPlayer2.b', {playing: true, startedAt: 1});
    equal(pickCurrent([paused, playing], '', null), playing);
});

test('the selected player wins even when it is not playing', () => {
    const selected = player('org.mpris.MediaPlayer2.a', {playing: false});
    const playing = player('org.mpris.MediaPlayer2.b', {playing: true, startedAt: 100});
    equal(pickCurrent([selected, playing], selected.busName, null), selected);
});

test('a selected player without a track falls through to playing', () => {
    const noTrack = player('org.mpris.MediaPlayer2.a', {title: ''});
    const playing = player('org.mpris.MediaPlayer2.b', {playing: true, startedAt: 100});
    equal(pickCurrent([noTrack, playing], noTrack.busName, null), playing);
});

test('the current player is kept when nothing is playing', () => {
    const current = player('org.mpris.MediaPlayer2.a');
    const other = player('org.mpris.MediaPlayer2.b');
    equal(pickCurrent([current, other], '', current), current);
});

test('a current player that lost its track is dropped for the first source', () => {
    const stale = player('org.mpris.MediaPlayer2.a', {title: ''});
    const first = player('org.mpris.MediaPlayer2.b');
    equal(pickCurrent([stale, first], '', stale), first);
});

test('a current player that is gone entirely is dropped for the first source', () => {
    const gone = player('org.mpris.MediaPlayer2.gone');
    const first = player('org.mpris.MediaPlayer2.b');
    equal(pickCurrent([first], '', gone), first);
});

test('with nothing playing and no current, the first source wins', () => {
    const a = player('org.mpris.MediaPlayer2.a');
    const b = player('org.mpris.MediaPlayer2.b');
    equal(pickCurrent([a, b], '', null), a);
});

if (failures) {
    print(`mprisOrdering: ${failures} failure(s)`);
    System.exit(1);
}
print('mprisOrdering: ok');
