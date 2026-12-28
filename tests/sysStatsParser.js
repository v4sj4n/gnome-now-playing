import System from 'system';
import {
    parseCpuTimes,
    parseCoreTimes,
    efficiencyCores,
    clusterTemperatures,
    parseAgxStats,
    cpuUsagePercent,
    parseMeminfo,
    parseNetDev,
    parseDefaultGateway,
    parseHwmonTemp,
    classifyTempSensor,
    summarizeTemperatures,
} from '../extension/services/sysStatsParser.js';

// Tests for the pure /proc and hwmon parsers in
// extension/services/sysStatsParser.js (extracted from SysStatsService, which
// cannot be imported by plain gjs). All sample data is inline.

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

function approxEqual(actual, expected) {
    if (Math.abs(actual - expected) > 1e-9)
        throw new Error(`expected ~${expected}, got ${actual}`);
}

function deepEqual(actual, expected, path = 'value') {
    if (Object.is(actual, expected))
        return;
    if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object')
        throw new Error(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)]))
        deepEqual(actual[key], expected[key], `${path}.${key}`);
}

const STAT_A = `cpu  4705 356 584 16939 1200 94 89 0 0 0
cpu0 2352 178 292 8469 600 47 44 0 0 0
cpu1 2353 178 292 8470 600 47 45 0 0 0
intr 20249706
ctxt 1234567
btime 1700000000
processes 12345
procs_running 1
procs_blocked 0`;

// Same boot, 200 jiffies later: user +100, idle +100, so 50% busy.
const STAT_B = STAT_A.replace('cpu  4705 356 584 16939', 'cpu  4805 356 584 17039');
// 200 jiffies later, all of it busy, so 100%.
const STAT_BUSY = STAT_A.replace('cpu  4705 356 584 16939', 'cpu  4905 356 584 16939');
// 200 jiffies later, all of it idle, so 0%.
const STAT_IDLE = STAT_A.replace('cpu  4705 356 584 16939', 'cpu  4705 356 584 17139');

const MEMINFO = `MemTotal:       16384000 kB
MemFree:         4096000 kB
MemAvailable:   12288000 kB
Buffers:          512000 kB
Cached:          2048000 kB
SwapCached:            0 kB
Active:          8192000 kB`;

const NET_DEV = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1234      10    0    0    0     0          0         0     1234     10    0    0    0     0       0          0
  eth0: 987654    1000    0    0    0     0          0         0    12345    100    0    0    0     0       0          0
  wlan0: 55555     500    0    0    0     0          0         0    66666    600    0    0    0     0       0          0`;

test('parseCpuTimes parses the aggregate cpu line', () => {
    // idle = 16939 + 1200 (iowait); total = sum of all ten fields.
    deepEqual(parseCpuTimes(STAT_A), {idle: 18139, total: 23967});
});

test('parseCpuTimes ignores the per-CPU cpuN lines', () => {
    // cpu0 alone would give idle 9069 / total 12031; the aggregate must win.
    deepEqual(parseCpuTimes(STAT_A), {idle: 18139, total: 23967});
});

test('parseCpuTimes returns null without an aggregate cpu line', () => {
    equal(parseCpuTimes('cpu0 1 2 3 4 5 6 7 8 9 10'), null);
    equal(parseCpuTimes('garbage'), null);
    equal(parseCpuTimes(''), null);
});

test('cpuUsagePercent computes the busy share between two samples', () => {
    const previous = parseCpuTimes(STAT_A);
    approxEqual(cpuUsagePercent(previous, parseCpuTimes(STAT_B)), 50);
    approxEqual(cpuUsagePercent(previous, parseCpuTimes(STAT_BUSY)), 100);
    approxEqual(cpuUsagePercent(previous, parseCpuTimes(STAT_IDLE)), 0);
});

test('cpuUsagePercent is 0 on the first sample or when no time passed', () => {
    const sample = parseCpuTimes(STAT_A);
    approxEqual(cpuUsagePercent(null, sample), 0);
    approxEqual(cpuUsagePercent(sample, sample), 0);
    approxEqual(cpuUsagePercent(sample, null), 0);
});

test('parseCoreTimes parses every cpuN line and not the aggregate', () => {
    deepEqual([...parseCoreTimes(STAT_A)], [[0, {idle: 9069, total: 11982}], [1, {idle: 9070, total: 11985}]]);
    equal(parseCoreTimes('').size, 0);
});

test('efficiencyCores finds the slow cores, and none among equal ones', () => {
    deepEqual([...efficiencyCores(new Map([[0, 1024], [1, 383], [2, 383]]))], [1, 2]);
    equal(efficiencyCores(new Map([[0, 5750], [1, 5250]])).size, 0);
    equal(efficiencyCores(new Map([[0, 0], [1, 0]])).size, 0);
    equal(efficiencyCores(new Map()).size, 0);
});

test('clusterTemperatures takes the hottest sensor of each cluster', () => {
    deepEqual(clusterTemperatures([
        {label: 'E-cluster Te04', celsius: 39}, {label: 'E-cluster Te05', celsius: 45},
        {label: 'P-cluster Tp00', celsius: 61}, {label: 'SMC TVMR', celsius: 87},
    ]), {efficiency: 45, performance: 61});
    deepEqual(clusterTemperatures([]), {efficiency: null, performance: null});
});

test('parseAgxStats reads the busy time and the clock', () => {
    deepEqual(parseAgxStats('pstate 10\nrequested_frequency_hz unsupported\nachieved_frequency_hz 1578000000\nbusy_ns 42\n'),
        {busyNs: 42, clockHz: 1578000000});
    deepEqual(parseAgxStats('busy_ns unsupported'), {busyNs: null, clockHz: null});
});

test('parseMeminfo parses MemTotal and MemAvailable, in bytes', () => {
    deepEqual(parseMeminfo(MEMINFO), {
        ramUsed: 4096000 * 1024,
        ramTotal: 16384000 * 1024,
    });
});

test('parseMeminfo falls back to MemFree when MemAvailable is missing', () => {
    const content = 'MemTotal:       16384000 kB\nMemFree:         4096000 kB\n';
    deepEqual(parseMeminfo(content), {
        ramUsed: 12288000 * 1024,
        ramTotal: 16384000 * 1024,
    });
});

test('parseNetDev sums every interface except lo', () => {
    deepEqual(parseNetDev(NET_DEV), {
        down: 987654 + 55555,
        up: 12345 + 66666,
    });
});

test('parseNetDev ignores lo and header lines', () => {
    const loOnly = `Inter-|   Receive   |  Transmit
 face |bytes    packets|bytes    packets
    lo: 1234      10    1234     10`;
    deepEqual(parseNetDev(loOnly), {down: 0, up: 0});
    deepEqual(parseNetDev(''), {down: 0, up: 0});
});

test('parseHwmonTemp converts millidegrees to degrees Celsius', () => {
    equal(parseHwmonTemp('45000\n'), 45);
    equal(parseHwmonTemp('0\n'), 0);
    equal(parseHwmonTemp('-5000\n'), -5);
    equal(parseHwmonTemp('52500'), 52.5);
});

test('parseHwmonTemp rejects insane sensor values', () => {
    equal(parseHwmonTemp('abc'), null);
    equal(parseHwmonTemp('200000'), null);
    equal(parseHwmonTemp('-100000'), null);
    equal(parseHwmonTemp('999999'), null);
});

test('classifyTempSensor maps Apple Silicon and standard Linux sensors', () => {
    equal(classifyTempSensor('macsmc_hwmon', 'CPU P-cluster Temperature 6'), 'cpu');
    equal(classifyTempSensor('macsmc_hwmon', 'SoC die Te04'), 'cpu');
    equal(classifyTempSensor('coretemp', 'Package id 0'), 'cpu');
    equal(classifyTempSensor('macsmc_hwmon', 'GPU Temperature 2'), 'gpu');
    equal(classifyTempSensor('macsmc_hwmon', 'SoC die Tg0X'), 'gpu');
    equal(classifyTempSensor('amdgpu', 'edge'), 'gpu');
    equal(classifyTempSensor('nvme', 'Composite'), 'ssd');
    equal(classifyTempSensor('macsmc_hwmon', 'NAND Flash Temperature'), 'ssd');
    equal(classifyTempSensor('macsmc_battery', 'temp'), 'battery');
    equal(classifyTempSensor('macsmc_hwmon', 'Battery Hotspot'), 'battery');
    equal(classifyTempSensor('macsmc_hwmon', 'WiFi/BT Module Temp'), 'wifi');
    equal(classifyTempSensor('tas2764', ''), null);
    equal(classifyTempSensor('macsmc_hwmon', 'Ambient (TAOL)'), null);
});

test('summarizeTemperatures computes overall and per-component maxima', () => {
    deepEqual(summarizeTemperatures([
        {hwmonName: 'macsmc_hwmon', label: 'CPU P-cluster Temperature 1', celsius: 50},
        {hwmonName: 'macsmc_hwmon', label: 'CPU P-cluster Temperature 6', celsius: 72},
        {hwmonName: 'macsmc_hwmon', label: 'GPU Temperature 2', celsius: 81},
        {hwmonName: 'nvme', label: 'Composite', celsius: 41},
        {hwmonName: 'macsmc_hwmon', label: 'NAND Flash Temperature', celsius: 44},
        {hwmonName: 'macsmc_battery', label: 'temp', celsius: 34},
        {hwmonName: 'macsmc_hwmon', label: 'WiFi/BT Module Temp', celsius: 52},
        {hwmonName: 'tas2764', label: '', celsius: 38},
    ]), {
        tempCelsius: 81,
        temps: {cpu: 72, gpu: 81, ssd: 44, battery: 34, wifi: 52},
    });
    deepEqual(summarizeTemperatures([]), {
        tempCelsius: null,
        temps: {cpu: null, gpu: null, ssd: null, battery: null, wifi: null},
    });
});

const ROUTE_HEADER = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT';

test('parseDefaultGateway picks the lowest-metric default route', () => {
    equal(parseDefaultGateway([
        ROUTE_HEADER,
        'wlan0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0',
        'eth0\t00000000\t0100000A\t0003\t0\t0\t100\t00000000\t0\t0\t0',
        'eth0\t0000000A\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0',
        '',
    ].join('\n')), '10.0.0.1');
});

test('parseDefaultGateway returns null without a default gateway', () => {
    equal(parseDefaultGateway(''), null);
    equal(parseDefaultGateway([
        ROUTE_HEADER,
        'wlan0\t0001A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0',
    ].join('\n')), null);
});

if (failures) {
    print(`sysStatsParser: ${failures} failure(s)`);
    System.exit(1);
}
print('sysStatsParser: ok');
