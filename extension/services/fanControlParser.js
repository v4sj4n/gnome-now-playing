// Pure parsers and math helpers for hwmon fan control (e.g. macsmc_hwmon),
// extracted from FanControlService so they can be unit-tested outside GNOME
// Shell. No GI imports here.

/**
 * Parses a non-negative integer RPM reading from a sysfs fan file. Returns null
 * when the text is empty, non-numeric, negative, or implausibly large.
 */
export function parseFanRpm(text) {
    const trimmed = String(text ?? '').trim();
    if (!/^\d+$/.test(trimmed))
        return null;
    const value = Number(trimmed);
    if (!Number.isSafeInteger(value) || value < 0 || value > 50000)
        return null;
    return value;
}

/**
 * Clamps and rounds a target RPM into [minRpm, maxRpm]. Handles missing or
 * inverted bounds safely by falling back to a non-negative integer.
 */
export function clampFanRpm(rpm, minRpm, maxRpm) {
    const safeMin = Number.isFinite(minRpm) && minRpm >= 0 ? Math.round(minRpm) : 0;
    const safeMax = Number.isFinite(maxRpm) && maxRpm >= safeMin ? Math.round(maxRpm) : safeMin;
    if (!Number.isFinite(rpm))
        return safeMin;
    return Math.min(safeMax, Math.max(safeMin, Math.round(rpm)));
}

/**
 * Maps an RPM value to a 0..1 slider fraction within [minRpm, maxRpm].
 */
export function rpmToFraction(rpm, minRpm, maxRpm) {
    if (!Number.isFinite(minRpm) || !Number.isFinite(maxRpm) || maxRpm <= minRpm)
        return 0;
    if (!Number.isFinite(rpm))
        return 0;
    return Math.min(1, Math.max(0, (rpm - minRpm) / (maxRpm - minRpm)));
}

/**
 * Maps a 0..1 slider fraction to a clamped integer RPM within [minRpm, maxRpm].
 */
export function fractionToRpm(fraction, minRpm, maxRpm) {
    if (!Number.isFinite(minRpm) || !Number.isFinite(maxRpm) || maxRpm <= minRpm)
        return clampFanRpm(minRpm, minRpm, maxRpm);
    const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    return clampFanRpm(minRpm + clamped * (maxRpm - minRpm), minRpm, maxRpm);
}

/**
 * Returns the string written to hwmon fan*_target: '0' restores automatic
 * firmware control; a manual mode writes the clamped RPM setpoint.
 */
export function formatFanTarget(mode, targetRpm, minRpm, maxRpm) {
    if (mode === 'auto')
        return '0';
    return String(clampFanRpm(targetRpm, minRpm, maxRpm));
}

/**
 * Computes how often (in ms) manual mode should re-write fan*_target so a
 * kernel lease (macsmc_hwmon's fan_lease_s, default 120s) never expires.
 * Uses half the lease duration, clamped to 5s..60s.
 */
export function parseFanLeaseKeepaliveMs(text, fallbackMs = 45000) {
    const trimmed = String(text ?? '').trim();
    if (!/^\d+$/.test(trimmed))
        return fallbackMs;
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds <= 0)
        return fallbackMs;
    return Math.min(60000, Math.max(5000, Math.floor((seconds * 1000) / 2)));
}

/**
 * Finds sorted numeric fan indices (e.g. [1, 2]) in a list of hwmon directory
 * entry names that expose both fanN_input and fanN_target.
 */
export function findControllableFanIndices(names) {
    const inputs = new Set();
    const targets = new Set();
    for (const name of names) {
        const inputMatch = /^fan(\d+)_input$/.exec(name);
        if (inputMatch)
            inputs.add(Number(inputMatch[1]));
        const targetMatch = /^fan(\d+)_target$/.exec(name);
        if (targetMatch)
            targets.add(Number(targetMatch[1]));
    }
    return [...inputs].filter(index => targets.has(index)).sort((a, b) => a - b);
}

/**
 * Formats a compact fan state summary for unit-tested display formatting.
 * Rounds RPM and shows a percentage within [minRpm, maxRpm].
 */
export function formatFanPercent(rpm, minRpm, maxRpm) {
    return `${Math.round(rpmToFraction(rpm, minRpm, maxRpm) * 100)}%`;
}
