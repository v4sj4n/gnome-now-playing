import System from 'system';
import {Fingerprint, Fingerprints, PARTS} from '../extension/services/fingerprints.js';

// Tests for the recorded shapes of songs in extension/services/fingerprints.js.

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

test('only the parts that were heard have a height', () => {
    const song = new Fingerprint();
    song.record(0, 0.1, 1);
    song.record(1, 0.2, 1);
    song.record(NaN, 1, 1);
    const heights = song.heights();
    ok(heights.length === PARTS && heights.filter(Boolean).length === 2, `${heights}`);
    ok(heights[PARTS - 1] === 1 && Math.abs(heights[0] - 0.25) < 1e-9, `${heights}`);
});

test('bars of any number cover the whole song', () => {
    const song = new Fingerprint();
    for (let part = 0; part < PARTS; part++)
        song.record((part + 0.5) / PARTS, 0.3, 1);
    for (const count of [1, 7, 73, 108, PARTS, 400])
        ok(song.heights(count).length === count && song.heights(count).every(h => Math.abs(h - 1) < 1e-9), `${count}`);
});

test('silence has no height', () => {
    const song = new Fingerprint();
    song.record(0.5, 0, 1);
    ok(song.heights().every(height => height === 0) && song.live === 0, 'not 0');
});

test('songs are told apart, and the oldest one goes', () => {
    const songs = new Fingerprints();
    const song = title => ({artist: 'a', title, length: 100, playing: true, position: 50});
    songs.hear(song('first'), 0.5, 1);
    ok(songs.of(song('first')).heights().some(Boolean), 'not recorded');
    ok(!songs.of(song('second')).heights().some(Boolean), 'shared');
    for (let i = 0; i < 100; i++)
        songs.of(song(`${i}`));
    ok(!songs.of(song('first')).heights().some(Boolean), 'kept');
});

test('a paused player is not recorded', () => {
    const songs = new Fingerprints();
    const player = {artist: 'a', title: 'b', length: 100, playing: false, position: 50};
    songs.hear(player, 0.5, 1);
    ok(!songs.of(player).heights().some(Boolean), 'recorded');
});

if (failures)
    System.exit(1);
