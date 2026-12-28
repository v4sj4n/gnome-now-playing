// Pure display-cutout parsing and projection helpers for wrapping around a
// physical notch without requiring Aurora Top Bar. No GI imports, so this
// stays unit-testable outside GNOME Shell.

// Privacy indicator clearance matching Apple DCP rendering (7 native px) and
// GNOME Shell's notch privacy dot (6.5 logical px), plus 1 px gap minus the
// 3 px transparent CSS border carried by panel buttons.
const KERNEL_PRIVACY_MARGIN_PX = 7;
const SHELL_PRIVACY_MARGIN_LOGICAL = 6.5;
const PILL_GLOW_GAP = 1;
const PILL_TRANSPARENT_BORDER = 3;
const INDICATOR_DOT_GAP = 1;
const FALLBACK_NOTCH_ASPECT = 5;
// Matches the logical width of a MacBook notch (368 physical px at 2x scale).
export const EMULATED_NOTCH_WIDTH = 184;
const EMULATED_NOTCH_MAX_RATIO = 0.4;
const EMULATED_NOTCH_MIN_WIDTH = 80;

const INDICATOR_STATES = new Set(['off', 'camera', 'mic', 'both']);
const INDICATOR_STYLES = new Set(['none', 'dot', 'outline', 'bar']);

/** Returns true when `cutout` describes a physically valid display aperture. */
export function isValidCutout(cutout) {
    if (!cutout)
        return false;
    const {
        panelWidth, panelHeight, x, y, width, height,
        topRadius = 0, bottomRadius = 0, notchRows,
    } = cutout;
    return Number.isInteger(panelWidth) && panelWidth > 0 &&
        Number.isInteger(panelHeight) && panelHeight > 0 &&
        Number.isInteger(x) && x >= 0 &&
        Number.isInteger(y) && y >= 0 &&
        Number.isInteger(width) && width > 0 &&
        Number.isInteger(height) && height > 0 &&
        Number.isInteger(topRadius) && topRadius >= 0 &&
        Number.isInteger(bottomRadius) && bottomRadius >= 0 &&
        Number.isInteger(notchRows) && notchRows > 0 &&
        notchRows < panelHeight &&
        x + width <= panelWidth &&
        y + height <= notchRows &&
        2 * Math.max(topRadius, bottomRadius) <= width &&
        topRadius + bottomRadius <= height &&
        (y > 0 || topRadius === 0);
}

/**
 * Parse `/sys/class/drm/cardN-eDP-M/cutout_geometry`:
 * `panel_width panel_height x y width height top_radius bottom_radius notch_rows`.
 */
export function parseCutoutGeometry(text) {
    if (typeof text !== 'string')
        return null;
    const items = text.trim().split(/\s+/);
    if (items.length !== 9 || items.some(item => !/^\d+$/.test(item)))
        return null;
    const [
        panelWidth, panelHeight, x, y, width, height,
        topRadius, bottomRadius, notchRows,
    ] = items.map(Number);
    const cutout = {
        panelWidth, panelHeight, x, y, width, height,
        topRadius, bottomRadius, notchRows,
    };
    return isValidCutout(cutout) ? cutout : null;
}

/**
 * Parse big-endian DeviceTree properties `apple,panel-cutout` (8 u32) and
 * `apple,notch-height` (1 u32).
 */
export function parseDtCutout(cutoutBytes, notchHeightBytes) {
    if (!notchHeightBytes || notchHeightBytes.byteLength !== 4)
        return null;
    const notchView = new DataView(
        notchHeightBytes.buffer, notchHeightBytes.byteOffset, 4);
    const notchRows = notchView.getUint32(0, false);
    if (!notchRows)
        return null;

    if (!cutoutBytes || cutoutBytes.byteLength !== 32)
        return {notchRows};

    const view = new DataView(
        cutoutBytes.buffer, cutoutBytes.byteOffset, 32);
    const cutout = {
        panelWidth: view.getUint32(0, false),
        panelHeight: view.getUint32(4, false),
        x: view.getUint32(8, false),
        y: view.getUint32(12, false),
        width: view.getUint32(16, false),
        height: view.getUint32(20, false),
        topRadius: view.getUint32(24, false),
        bottomRadius: view.getUint32(28, false),
        notchRows,
    };
    return isValidCutout(cutout) ? cutout : {notchRows};
}

/**
 * Fallback for kernels that expose `apple,notch-height` in DeviceTree without
 * `cutout_geometry` or `apple,panel-cutout`.
 */
export function deriveNotchBandCutout(notchRows, modesText) {
    if (!Number.isInteger(notchRows) || notchRows <= 0 || typeof modesText !== 'string')
        return null;
    for (const [, wStr, hStr] of modesText.matchAll(/^(\d+)x(\d+)$/gm)) {
        const panelWidth = Number(wStr);
        const modeHeight = Number(hStr);
        const usableHeight = Math.round(panelWidth * 10 / 16);
        const panelHeight = usableHeight + notchRows;
        if (modeHeight !== panelHeight && modeHeight !== usableHeight)
            continue;
        const width = Math.min(
            Math.round(notchRows * FALLBACK_NOTCH_ASPECT),
            Math.floor(panelWidth / 2));
        if (width <= 0)
            return null;
        const cutout = {
            panelWidth,
            panelHeight,
            x: Math.round((panelWidth - width) / 2),
            y: 0,
            width,
            height: notchRows,
            topRadius: 0,
            bottomRadius: 0,
            notchRows,
        };
        return isValidCutout(cutout) ? cutout : null;
    }
    return null;
}

/** Parse `/sys/class/drm/cardN-eDP-M/capture_indicator` (`state x y w h style`). */
export function parseCaptureIndicator(text) {
    if (typeof text !== 'string')
        return null;
    const items = text.trim().split(/\s+/);
    if (items.length !== 6)
        return null;
    const [state, xStr, yStr, wStr, hStr, style] = items;
    if (!INDICATOR_STATES.has(state) || !INDICATOR_STYLES.has(style))
        return null;
    if (![xStr, yStr, wStr, hStr].every(s => /^\d+$/.test(s)))
        return null;
    const [x, y, width, height] = [xStr, yStr, wStr, hStr].map(Number);
    if (state === 'off' || style === 'none' || width <= 0 || height <= 0)
        return null;
    return {state, x, y, width, height, style};
}

/**
 * Project a native-pixel cutout into logical monitor coordinates.
 * Returns null when the display is in notch-hidden (cropped) mode, rotated,
 * or running a non-matching aspect ratio mode.
 */
export function projectCutout(cutout, monitorWidth, monitorHeight, transform = 0) {
    if (!isValidCutout(cutout) || !monitorWidth || !monitorHeight || transform !== 0)
        return null;

    const scale = monitorWidth / cutout.panelWidth;
    const scaleY = monitorHeight / cutout.panelHeight;
    if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(scaleY) || scaleY <= 0)
        return null;

    const fullHeight = cutout.panelHeight * scale;
    const hiddenHeight = (cutout.panelHeight - cutout.notchRows) * scale;
    if (Math.abs(monitorHeight - hiddenHeight) < Math.abs(monitorHeight - fullHeight))
        return null;
    if (Math.abs(monitorHeight - fullHeight) > 2)
        return null;

    const left = cutout.x * scale;
    const right = (cutout.x + cutout.width) * scale;
    const top = cutout.y * scaleY;
    const height = cutout.height * scaleY;
    const notchHeight = cutout.notchRows * scaleY;
    const minPanelHeight = Math.ceil(Math.max(notchHeight, top + height) - 1e-6);
    const indicatorClearance = Math.max(
        KERNEL_PRIVACY_MARGIN_PX * scale,
        SHELL_PRIVACY_MARGIN_LOGICAL);
    const actorGap = Math.max(0, Math.ceil(indicatorClearance) + PILL_GLOW_GAP - PILL_TRANSPARENT_BORDER);

    return {
        left,
        right,
        center: (left + right) / 2,
        width: cutout.width * scale,
        top,
        height,
        notchHeight,
        minPanelHeight,
        scale,
        scaleY,
        leftGap: actorGap,
        rightGap: actorGap,
    };
}

/** Expand a projected cutout horizontally to clear an active capture indicator dot. */
export function applyIndicatorKeepout(cutoutProj, indicator) {
    if (!cutoutProj)
        return null;
    if (!indicator || indicator.style === 'bar')
        return cutoutProj;

    const indLeft = indicator.x * cutoutProj.scale;
    const indRight = (indicator.x + indicator.width) * cutoutProj.scale;
    const dotActorGap = INDICATOR_DOT_GAP - PILL_TRANSPARENT_BORDER;

    let {left, right, leftGap, rightGap} = cutoutProj;
    if (indLeft - dotActorGap < left - leftGap) {
        left = indLeft;
        leftGap = dotActorGap;
    }
    if (indRight + dotActorGap > right + rightGap) {
        right = indRight;
        rightGap = dotActorGap;
    }
    return {...cutoutProj, left, right, leftGap, rightGap};
}

/**
 * Compute a centered emulated notch geometry for a monitor without a physical
 * camera cutout, matching the shape returned by `projectCutout`.
 */
export function computeEmulatedCutout(monitorWidth, panelHeight, {
    width = EMULATED_NOTCH_WIDTH,
    maxWidthRatio = EMULATED_NOTCH_MAX_RATIO,
    minWidth = EMULATED_NOTCH_MIN_WIDTH,
} = {}) {
    if (!Number.isFinite(monitorWidth) || monitorWidth <= 0 ||
        !Number.isFinite(panelHeight) || panelHeight <= 0 ||
        !Number.isFinite(width) || width <= 0)
        return null;

    const maxAllowed = Math.floor(monitorWidth * maxWidthRatio);
    const clampedWidth = Math.round(Math.min(Math.max(width, Math.min(minWidth, maxAllowed)), maxAllowed));
    if (clampedWidth <= 0)
        return null;

    const height = Math.ceil(panelHeight - 1e-6);
    const left = Math.round((monitorWidth - clampedWidth) / 2);
    const right = left + clampedWidth;
    return {
        left,
        right,
        center: (left + right) / 2,
        width: clampedWidth,
        top: 0,
        height,
        notchHeight: height,
        minPanelHeight: height,
        scale: 1,
        scaleY: 1,
        leftGap: 0,
        rightGap: 0,
        emulated: true,
    };
}

/** Whether extra-display notches should be active given Notchbar and Veme state. */
export function shouldShowExtraDisplayNotch({enabled, wrapNotch = true, vemeActive, vemeExtraTopBar}) {
    return Boolean(enabled && wrapNotch && vemeActive && vemeExtraTopBar);
}
