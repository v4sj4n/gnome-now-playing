// Pure maths of the seek bar: Samsung's player raises soft coloured hills from a straight line,
// where Android's own bends the line itself. Lengths are in pixels at scale 1, colours 0..1.

const smooth = x => {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
};

// From the back to the front; the last one is drawn in the colour of the line. Every hill has a
// height, a place and a width as shares of the played part, and speeds of its own, so that the
// picture does not repeat.
export const HILLS = [
    {height: 1, center: 0.56, sway: 0.2, width: 0.15, speed: 0.47, breath: 0.83, phase: 0},
    {height: 0.72, center: 0.4, sway: 0.24, width: 0.17, speed: 0.61, breath: 0.67, phase: 2.1},
    {height: 0.55, center: 0.62, sway: 0.27, width: 0.13, speed: 0.38, breath: 1.03, phase: 4.2},
    {height: 0.3, center: 0.48, sway: 0.2, width: 0.2, speed: 0.53, breath: 0.74, phase: 5.3},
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

// Samsung's hills lean from the colour of the cover to violet, and a violet one to its neighbours.
const VIOLET = 290;

function companions(hue) {
    const away = (VIOLET - hue + 540) % 360 - 180;
    if (Math.abs(away) < 45)
        return [hue - 60, hue + 60];
    const towards = degrees => hue + Math.sign(away) * Math.min(degrees, Math.abs(away));
    return [towards(60), towards(110)];
}

/** The colours of the hills but the last, from the one colour of a cover; `fallback` if that is a grey. */
export function palette(rgb, fallback) {
    let [h, s, l] = toHsl(rgb);
    if (s < 0.15)
        [h, s, l] = toHsl(fallback);
    s = Math.max(s, 0.85);
    l = Math.min(0.62, Math.max(0.5, l));
    return [fromHsl(h, s, l), ...companions(h).map(hue => fromHsl((hue + 360) % 360, s, 0.6))];
}
