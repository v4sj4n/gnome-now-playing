// Pure parsers for /proc/stat, /proc/meminfo, /proc/net/dev and hwmon sensor
// files, extracted from SysStatsService so they can be unit-tested outside
// GNOME Shell (the service module imports resource:/// shell modules that
// plain gjs cannot load). No GI imports here.

function cpuTimes(line) {
    const fields = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = (fields[3] ?? 0) + (fields[4] ?? 0); // idle + iowait
    const total = fields.reduce((sum, value) => sum + value, 0);
    return {idle, total};
}

/**
 * Parses the aggregate 'cpu ' line of /proc/stat (not the per-CPU 'cpuN'
 * lines) into {idle, total} jiffies; idle includes iowait. Returns null when
 * the content has no aggregate cpu line.
 */
export function parseCpuTimes(stat) {
    const line = stat.split('\n').find(l => l.startsWith('cpu '));
    return line ? cpuTimes(line) : null;
}

/** The same per core, from the 'cpuN' lines, as a Map of core number to {idle, total}. */
export function parseCoreTimes(stat) {
    const cores = new Map();
    for (const line of stat.split('\n')) {
        const match = /^cpu(\d+)\s/.exec(line);
        if (match)
            cores.set(Number(match[1]), cpuTimes(line));
    }
    return cores;
}

/**
 * The numbers of the efficiency cores, from a Map of core number to its speed, in any unit.
 * Empty when all cores are alike: equal cores can still boost a little differently.
 */
export function efficiencyCores(speeds) {
    const fastest = Math.max(0, ...speeds.values());
    return new Set([...speeds].filter(([, speed]) => speed > 0 && speed < fastest * 0.85).map(([id]) => id));
}

/**
 * Percentage of non-idle time between two parseCpuTimes() samples, clamped to
 * 0..100. Returns 0 when there is no previous sample or no time passed.
 */
export function cpuUsagePercent(previous, current) {
    if (!previous || !current || current.total <= previous.total)
        return 0;
    const usage = 1 - (current.idle - previous.idle) / (current.total - previous.total);
    return Math.min(100, Math.max(0, usage * 100));
}

/** Parses /proc/meminfo into {ramUsed, ramTotal} in bytes. */
export function parseMeminfo(meminfo) {
    const values = {};
    for (const line of meminfo.split('\n')) {
        const match = line.match(/^(\w+):\s+(\d+)/);
        if (match)
            values[match[1]] = Number(match[2]) * 1024; // kB to bytes
    }
    const total = values.MemTotal ?? 0;
    const available = values.MemAvailable ?? values.MemFree ?? 0;
    return {ramUsed: Math.max(0, total - available), ramTotal: total};
}

/**
 * Sums the receive and transmit byte counters of /proc/net/dev over every
 * interface except lo, as {down, up} totals in bytes.
 */
export function parseNetDev(netdev) {
    let down = 0;
    let up = 0;
    for (const line of netdev.split('\n').slice(2)) {
        const match = line.match(/^\s*([^:]+):\s*(.*)$/);
        if (!match || match[1].trim() === 'lo')
            continue;
        const fields = match[2].trim().split(/\s+/).map(Number);
        down += fields[0] ?? 0;
        up += fields[8] ?? 0;
    }
    return {down, up};
}

/**
 * The IPv4 gateway of the lowest-metric default route in /proc/net/route, in
 * dotted form. Returns null when there is no default route with a gateway.
 */
export function parseDefaultGateway(routes) {
    let best = null;
    for (const line of routes.split('\n').slice(1)) {
        const [, destination, gateway, , , , metric, mask] = line.trim().split(/\s+/);
        if (destination !== '00000000' || mask !== '00000000' || gateway === '00000000')
            continue;
        if (!best || Number(metric) < best.metric)
            best = {gateway, metric: Number(metric)};
    }
    // The kernel prints the address as a little-endian hex word.
    return best?.gateway.match(/../g).reverse().map(byte => parseInt(byte, 16)).join('.') ?? null;
}

/**
 * Parses one hwmon temperature sensor reading (millidegrees Celsius) into
 * degrees Celsius. Returns null when the value is not a sane sensor reading,
 * so a misbehaving sensor never renders nonsense.
 */
export function parseHwmonTemp(text) {
    const millidegrees = Number(text.trim());
    if (!Number.isFinite(millidegrees) || millidegrees <= -100000 || millidegrees >= 200000)
        return null;
    return millidegrees / 1000;
}

/**
 * Maps an hwmon device name and sensor label to one of the summary temperature
 * buckets ('cpu', 'gpu', 'ssd', 'battery', 'wifi'), or null when the sensor
 * does not belong in the breakdown row.
 */
export function classifyTempSensor(hwmonName, label) {
    const dev = String(hwmonName ?? '').trim().toLowerCase();
    const lbl = String(label ?? '').trim().toLowerCase();

    if (dev === 'nvme' || /nand flash|\bssd\b|\bnvme\b/.test(lbl))
        return 'ssd';
    if (dev.includes('battery') || /^bat\d*$/.test(dev) || /^battery\b/.test(lbl))
        return 'battery';
    if (/^(iwlwifi|mt792|ath|rtw|wifi)/.test(dev) || /wi-?fi|\bwlan\b|wireless/.test(lbl))
        return 'wifi';
    if (/^(amdgpu|radeon|nouveau|xe)$/.test(dev) || /^gpu\b|^soc die tg/.test(lbl))
        return 'gpu';
    if (/^(coretemp|k10temp|zenpower|cpu_thermal)$/.test(dev) ||
        /^cpu\b|^soc die t[ep]|package id|^tctl$|^tdie$/.test(lbl))
        return 'cpu';
    return null;
}

/**
 * Aggregates raw {hwmonName, label, celsius} readings into the overall hottest
 * temperature and a per-component maximum breakdown for the Monitor tab row.
 */
export function summarizeTemperatures(readings) {
    let maxAll = null;
    const temps = {cpu: null, gpu: null, ssd: null, battery: null, wifi: null};

    for (const reading of readings ?? []) {
        const celsius = reading?.celsius;
        if (!Number.isFinite(celsius))
            continue;
        if (maxAll === null || celsius > maxAll)
            maxAll = celsius;
        const category = classifyTempSensor(reading.hwmonName, reading.label);
        if (category && (temps[category] === null || celsius > temps[category]))
            temps[category] = celsius;
    }

    return {tempCelsius: maxAll, temps};
}

/** The hottest sensor of each kind of core, on machines whose sensors tell them apart. */
export function clusterTemperatures(readings) {
    const hottest = pattern => {
        const values = readings.filter(({label}) => pattern.test(label.trim())).map(({celsius}) => celsius);
        return values.length ? Math.max(...values) : null;
    };
    return {efficiency: hottest(/^e-cluster\b/i), performance: hottest(/^p-cluster\b/i)};
}

/**
 * Parses the agx_stats file of an Apple GPU into {busyNs, clockHz}, where busyNs only counts up.
 * Null for what the driver does not tell.
 */
export function parseAgxStats(text) {
    const number = key => {
        const match = new RegExp(`^${key} (\\d+)$`, 'm').exec(text);
        return match ? Number(match[1]) : null;
    };
    return {busyNs: number('busy_ns'), clockHz: number('achieved_frequency_hz')};
}
