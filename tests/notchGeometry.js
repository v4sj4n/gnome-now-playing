import System from 'system';
import {
    EMULATED_NOTCH_WIDTH,
    applyIndicatorKeepout,
    computeEmulatedCutout,
    deriveNotchBandCutout,
    isValidCutout,
    parseCaptureIndicator,
    parseCutoutGeometry,
    parseDtCutout,
    projectCutout,
    shouldShowExtraDisplayNotch,
} from '../extension/services/notchGeometry.js';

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

function u32be(...values) {
    const bytes = new Uint8Array(values.length * 4);
    const view = new DataView(bytes.buffer);
    values.forEach((v, i) => view.setUint32(i * 4, v, false));
    return bytes;
}

test('parseCutoutGeometry parses valid Apple Silicon cutout_geometry', () => {
    deepEqual(
        parseCutoutGeometry('3024 1964 1328 0 368 63 0 20 74\n'),
        {
            panelWidth: 3024,
            panelHeight: 1964,
            x: 1328,
            y: 0,
            width: 368,
            height: 63,
            topRadius: 0,
            bottomRadius: 20,
            notchRows: 74,
        });
});

test('parseCutoutGeometry rejects malformed or out-of-bounds strings', () => {
    equal(parseCutoutGeometry('3024 1964 1328 0 368 63 0 20'), null);
    equal(parseCutoutGeometry('3024 1964 -1 0 368 63 0 20 74'), null);
    equal(parseCutoutGeometry('3024 1964 1328 0 368 80 0 20 74'), null);
    equal(isValidCutout(null), false);
});

test('parseDtCutout decodes apple,panel-cutout and apple,notch-height', () => {
    const notch = u32be(74);
    const cutout = u32be(3024, 1964, 1328, 0, 368, 63, 0, 20);
    deepEqual(parseDtCutout(cutout, notch), {
        panelWidth: 3024,
        panelHeight: 1964,
        x: 1328,
        y: 0,
        width: 368,
        height: 63,
        topRadius: 0,
        bottomRadius: 20,
        notchRows: 74,
    });
    deepEqual(parseDtCutout(null, notch), {notchRows: 74});
    equal(parseDtCutout(null, u32be(0)), null);
});

test('deriveNotchBandCutout derives centered notch from 16:10+notch modes', () => {
    const cutout = deriveNotchBandCutout(74, '3024x1964\n5040x3272\n');
    deepEqual(cutout, {
        panelWidth: 3024,
        panelHeight: 1964,
        x: 1327,
        y: 0,
        width: 370,
        height: 74,
        topRadius: 0,
        bottomRadius: 0,
        notchRows: 74,
    });
    equal(deriveNotchBandCutout(74, '1920x1080\n'), null);
});

test('projectCutout scales to logical monitor and rejects cropped or rotated modes', () => {
    const cutout = parseCutoutGeometry('3024 1964 1328 0 368 63 0 20 74');
    const projected = projectCutout(cutout, 1512, 982, 0);
    equal(projected.left, 664);
    equal(projected.right, 848);
    equal(projected.center, 756);
    equal(projected.width, 184);
    equal(projected.top, 0);
    equal(projected.height, 31.5);
    equal(projected.minPanelHeight, 37);
    equal(projected.leftGap, 5);
    equal(projected.rightGap, 5);

    // Notch-hidden (cropped 3024x1890 -> 1512x945) returns null.
    equal(projectCutout(cutout, 1512, 945, 0), null);
    // Rotated monitor returns null.
    equal(projectCutout(cutout, 1512, 982, 1), null);
    // Non-matching external aspect ratio returns null.
    equal(projectCutout(cutout, 1920, 1080, 0), null);
});

test('parseCaptureIndicator and applyIndicatorKeepout clear live privacy dot', () => {
    equal(parseCaptureIndicator('off 0 0 0 0 none'), null);
    deepEqual(parseCaptureIndicator('camera 1702 20 12 12 bar'), {
        state: 'camera', x: 1702, y: 20, width: 12, height: 12, style: 'bar',
    });

    const cutout = parseCutoutGeometry('3024 1964 1328 0 368 63 0 20 74');
    const proj = projectCutout(cutout, 1512, 982, 0);
    const dot = parseCaptureIndicator('camera 1704 20 20 20 dot');
    const keepout = applyIndicatorKeepout(proj, dot);
    equal(keepout.left, 664);
    equal(keepout.leftGap, 5);
    equal(keepout.right, 862);
    equal(keepout.rightGap, -2);
    equal(keepout.center, 756);
});

test('computeEmulatedCutout centers an emulated notch inside extra displays', () => {
    const cutout = computeEmulatedCutout(3440, 32);
    deepEqual(cutout, {
        left: (3440 - EMULATED_NOTCH_WIDTH) / 2,
        right: (3440 + EMULATED_NOTCH_WIDTH) / 2,
        center: 1720,
        width: EMULATED_NOTCH_WIDTH,
        top: 0,
        height: 32,
        notchHeight: 32,
        minPanelHeight: 32,
        scale: 1,
        scaleY: 1,
        leftGap: 0,
        rightGap: 0,
        emulated: true,
    });

    // Narrow monitor clamps width to 40% of monitor width.
    const narrow = computeEmulatedCutout(300, 30);
    equal(narrow.width, 120);
    equal(narrow.left, 90);
    equal(narrow.right, 210);
    equal(narrow.center, 150);

    // Invalid inputs return null.
    equal(computeEmulatedCutout(0, 32), null);
    equal(computeEmulatedCutout(1920, 0), null);
    equal(computeEmulatedCutout(1920, 32, {width: 0}), null);
});

test('shouldShowExtraDisplayNotch requires enabled option, wrap-notch, and active Veme extra bar', () => {
    equal(shouldShowExtraDisplayNotch({enabled: true, wrapNotch: true, vemeActive: true, vemeExtraTopBar: true}), true);
    equal(shouldShowExtraDisplayNotch({enabled: false, wrapNotch: true, vemeActive: true, vemeExtraTopBar: true}), false);
    equal(shouldShowExtraDisplayNotch({enabled: true, wrapNotch: false, vemeActive: true, vemeExtraTopBar: true}), false);
    equal(shouldShowExtraDisplayNotch({enabled: true, wrapNotch: true, vemeActive: false, vemeExtraTopBar: true}), false);
    equal(shouldShowExtraDisplayNotch({enabled: true, wrapNotch: true, vemeActive: true, vemeExtraTopBar: false}), false);
});

if (failures) {
    print(`notchGeometry: ${failures} failure(s)`);
    System.exit(1);
}
print('notchGeometry: ok');
