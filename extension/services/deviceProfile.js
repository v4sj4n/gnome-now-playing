// What the user has told about how a device looks: a folder with a device.json, and a folder of
// pictures for each colour. See the README for the format. Pure, so that it can be tested.

const SIDES = ['left', 'right'];

const number = (value, fallback) => {
    if (value === undefined && fallback !== undefined)
        return fallback;
    if (!Number.isFinite(value))
        throw new Error(`${value} is not a number`);
    return value;
};
const pose = value => ({
    x: number(value?.x, 0),
    y: number(value?.y, 0),
    angle: number(value?.angle, 0),
    scale: number(value?.scale, 1),
});

/** Reads a device.json. Throws when it makes no sense. */
export function parseProfile(text) {
    const profile = JSON.parse(text);
    if (typeof profile?.match !== 'string' || !profile.match.trim())
        throw new Error('no "match"');
    const colors = Object.keys(profile.colors ?? {});
    // They are names of folders.
    if (!colors.length || colors.some(color => !/^[a-z]+$/.test(color)))
        throw new Error('no "colors", or one that is not a lowercase word');
    for (const color of colors)
        describeDevice(profile, color);
    return profile;
}

const simple = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The profile whose `match` is in the name of a device, or null. The longest one is the closest. */
export function findProfile(profiles, name) {
    return profiles.filter(({match}) => simple(name).includes(simple(match)))
        .sort((a, b) => simple(b.match).length - simple(a.match).length)[0] ?? null;
}

/** The colour to show, for what the device has reported, if anything. The first is the default. */
export function pickColor(profile, reported) {
    const colors = Object.keys(profile.colors);
    return colors.includes(reported) ? reported : colors[0];
}

/**
 * What to put on the card: its layers from back to front, {name, width, height, size, shadow, shine}, and
 * `poses` when the device has a case. Pictures are square, `size` wide, with the thing in the middle.
 */
export function describeDevice(profile, color) {
    const looks = {...profile, ...profile.colors[color]};
    const layer = (name, {width, height, shadow = false, shine = true}) => {
        const [w, h] = [number(width), number(height)];
        return {name, width: w, height: h, size: Math.max(w, h), shadow: !!shadow, shine: !!shine};
    };
    if (!looks.case)
        return {layers: [layer('device', {shadow: true, ...looks.device})], poses: null};

    const layers = [layer('case', {...looks.case, shine: false}), ...SIDES.map(side => layer(side, looks[side] ?? {}))];
    if (looks.case.front)
        layers.push(layer('front', {...looks.case, shadow: false, shine: false}));
    const poses = Object.fromEntries(['case', ...SIDES].map(name =>
        [name, {seat: pose(looks[name].seat), out: pose(looks[name].out)}]));
    return {layers, poses};
}
