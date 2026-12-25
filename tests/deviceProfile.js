import System from 'system';
import {describeDevice, findProfile, parseProfile, pickColor} from '../extension/services/deviceProfile.js';

// Tests for how the looks of a device are read, in extension/services/deviceProfile.js.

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

const speaker = {match: 'JBL Go 4', device: {width: 150, height: 100}, colors: {white: {}, red: {device: {width: 140, height: 90, shadow: false}}}};
const bud = {width: 60, height: 40, seat: {x: 1}, out: {y: -50, scale: 0.9}};
const buds = {match: 'WF-C710N', case: {width: 150, height: 110, front: true, shadow: true}, left: bud, right: bud, colors: {blue: {}}};

test('a profile that makes no sense is refused', () => {
    for (const bad of ['', '[]', 'null', '{}', {...speaker, match: ' '}, {...speaker, colors: {}}, {...speaker, colors: {'../x': {}}},
        {match: 'x', colors: {red: {}}}, {...buds, left: undefined}, {...speaker, device: {width: '9', height: 9}}]) {
        let threw = false;
        try {
            parseProfile(typeof bad === 'string' ? bad : JSON.stringify(bad));
        } catch {
            threw = true;
        }
        equal([bad, threw], [bad, true]);
    }
    equal(parseProfile(JSON.stringify(buds)).match, 'WF-C710N');
});

test('devices are found by a part of their name, the closest first', () => {
    const profiles = [{match: 'Buds 2'}, {match: 'Buds 2 Plus'}, speaker];
    equal(findProfile(profiles, 'CMF Buds 2 Plus').match, 'Buds 2 Plus');
    equal(findProfile(profiles, 'jbl go4').match, 'JBL Go 4');
    equal(findProfile(profiles, 'JBL Go 3'), null);
    equal(findProfile(profiles, ''), null);
});

test('the reported color is used when there are pictures of it', () => {
    equal(['red', 'pink', null, undefined].map(color => pickColor(speaker, color)), ['red', 'white', 'white', 'white']);
});

test('one thing is one layer, which a color can change', () => {
    equal(describeDevice(speaker, 'white'), {layers: [{name: 'device', width: 150, height: 100, size: 150, shadow: true, shine: true}], poses: null});
    equal(describeDevice(speaker, 'red').layers[0], {name: 'device', width: 140, height: 90, size: 140, shadow: false, shine: true});
});

test('buds are between the case and its front', () => {
    const {layers, poses} = describeDevice(buds, 'blue');
    equal(layers.map(({name, shadow, shine}) => [name, shadow, shine]), [['case', true, false], ['left', false, true],
        ['right', false, true], ['front', false, false]]);
    equal(poses.left, {seat: {x: 1, y: 0, angle: 0, scale: 1}, out: {x: 0, y: -50, angle: 0, scale: 0.9}});
});

if (failures)
    System.exit(1);
