// Pure maths of the seek bar: Samsung's player raises soft hills from a straight line,
// where Android's own bends the line itself. Lengths are in pixels at scale 1, colours 0..1.

const smooth = x => {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
};

// From the back to the front. Every hill has a height, a place and a width as shares of the played
// part, and speeds of its own, so that the picture does not repeat.
export const HILLS = [
    {height: 1, center: 0.56, sway: 0.2, width: 0.15, speed: 0.47, breath: 0.83, phase: 0},
    {height: 0.72, center: 0.4, sway: 0.24, width: 0.17, speed: 0.61, breath: 0.67, phase: 2.1},
    {height: 0.55, center: 0.62, sway: 0.27, width: 0.13, speed: 0.38, breath: 1.03, phase: 4.2},
];
// Shorter than this, the played part has no room for a full hill.
const FULL_SPAN = 110;
// What the two bumps of a hill can add up to.
const HIGHEST = 1.4;
// A hill does not grow wider than it would be on a bar this long.
const WIDEST_SPAN = 260;

/** How high a hill is, 0..1, `x` pixels into a played part of `span` pixels, after `time` seconds. */
export function hillHeight(hill, x, span, time) {
    if (span <= 0 || x <= 0 || x >= span)
        return 0;
    const {height, center, sway, width, speed, breath, phase} = hill;
    const sigma = width * Math.min(span, WIDEST_SPAN);
    const bump = (middle, size) => size * Math.exp(-0.5 * ((x - middle * span) / sigma) ** 2);
    const main = bump(center + sway * Math.sin(speed * time + phase), 0.72 + 0.28 * Math.sin(breath * time + phase));
    const side = bump(center - sway * Math.sin(speed * 0.8 * time + phase + 1), 0.24 + 0.16 * Math.sin(breath * 1.3 * time));
    // Flat where the line begins and where it meets the handle.
    const ends = smooth(x / (span * 0.3)) * smooth((span - x) / (span * 0.3));
    return height * (main + side) / HIGHEST * ends * Math.min(1, span / FULL_SPAN);
}

// Of the wavy line, in pixels, and how many of its waves pass by in a second.
const RIPPLE_HEIGHT = 3;
const RIPPLE_LENGTH = 24;
const RIPPLE_SPEED = 0.8;

/** How far the wavy line is from the straight one at `x`, after `time` seconds: it rolls towards the handle. */
export function rippleOffset(x, time) {
    return RIPPLE_HEIGHT * Math.sin(2 * Math.PI * (x / RIPPLE_LENGTH - RIPPLE_SPEED * time));
}

function toHsl([r, g, b]) {
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    const l = max - chroma / 2;
    if (chroma === 0)
        return [0, 0, l];
    const h = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    return [h * 60, chroma / (1 - Math.abs(2 * l - 1)), l];
}

function fromHsl(h, s, l) {
    const channel = n => {
        const k = (n + h / 30) % 12;
        return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [channel(0), channel(8), channel(4)];
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/**
 * Three tones of one hue for the player, as Material's palettes have them: the main one, readable
 * on a dark or on a light surface, then a deeper and a deepest one that recede into it.
 * A grey `rgb` takes the hue of `fallback`.
 */
export function tones(rgb, fallback, light) {
    let [h, s, l] = toHsl(rgb);
    if (s < 0.15)
        [h, s, l] = toHsl(fallback);
    // A grey stays one: its hue is meaningless.
    if (s >= 0.15)
        s = clamp(s, 0.35, 0.7);
    return light
        ? [fromHsl(h, s, clamp(l, 0.26, 0.32)), fromHsl(h, s * 0.8, 0.5), fromHsl(h, s * 0.8, 0.66)]
        : [fromHsl(h, s, clamp(l, 0.66, 0.76)), fromHsl(h, s * 0.8, 0.5), fromHsl(h, s * 0.8, 0.36)];
}
