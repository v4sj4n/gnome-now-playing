import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {
    parseCpuTimes,
    parseCoreTimes,
    efficiencyCores,
    cpuUsagePercent,
    parseMeminfo,
    parseNetDev,
    parseDefaultGateway,
    parseHwmonTemp,
    summarizeTemperatures,
    clusterTemperatures,
    parseAgxStats,
} from './sysStatsParser.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.File.prototype, 'query_filesystem_info_async', 'query_filesystem_info_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');

const INTERVAL_MS = 2000;
const DECODER = new TextDecoder();

async function readText(path, cancellable) {
    const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
    return DECODER.decode(contents);
}

/**
 * This machine's IPv4 address on the network of its default gateway, or null
 * when offline. Connecting a UDP socket sends nothing: it only makes the kernel
 * pick the source address. Asking for the gateway rather than an outside host
 * keeps the LAN address when a VPN is up.
 */
function localAddress(routes) {
    const gateway = parseDefaultGateway(routes);
    if (!gateway)
        return null;
    let socket = null;
    try {
        socket = Gio.Socket.new(
            Gio.SocketFamily.IPV4, Gio.SocketType.DATAGRAM, Gio.SocketProtocol.UDP);
        socket.connect(Gio.InetSocketAddress.new_from_string(gateway, 9), null);
        return socket.get_local_address().get_address().to_string();
    } catch {
        return null;
    } finally {
        socket?.close();
    }
}

/**
 * CPU, RAM, storage, network and temperature stats read asynchronously from /proc and
 * /sys/class/hwmon. Home and Monitor share one poller across all displays.
 * The last visible consumer stops it when the panel hides. Emits
 * 'updated' with {cpuPercent, ramUsed, ramTotal, diskUsed, diskTotal, netUp, netDown, localIp,
 * tempCelsius, temps, cores, clusterTemps, gpu}; cores holds {id, percent, efficiency} for each core,
 * clusterTemps {efficiency, performance} in degrees or null, gpu {percent, clockHz} or null when
 * the driver does not tell its load; network rates are bytes per second, localIp is null when offline,
 * diskTotal is 0 when it is unknown and tempCelsius is null when no sensor read succeeded.
 */
export class SysStatsService extends EventEmitter {
    constructor() {
        super();
        this._timerId = 0;
        this._cancellable = null;
        this._consumers = new Set();
        this._prevCpu = null;
        this._prevCores = new Map();
        // The efficiency cores, read once: they never change.
        this._efficiency = null;
        this._gpuFile = null;
        this._prevGpu = null;
        this._prevNet = null;
        this._prevNetAt = 0;
        // Cached sensor paths — discovered once, reused every poll.
        this._sensorPaths = null;
    }

    get active() {
        return this._timerId !== 0;
    }

    start(consumer) {
        this._consumers.add(consumer);
        if (this.active)
            return;
        this._cancellable = new Gio.Cancellable();
        this._sample().catch(logError);
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, INTERVAL_MS, () => {
            this._sample().catch(logError);
            return GLib.SOURCE_CONTINUE;
        });
    }

    stop(consumer) {
        this._consumers.delete(consumer);
        if (this._consumers.size)
            return;
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        this._cancellable?.cancel();
        this._cancellable = null;
        this._prevCpu = null;
        this._prevCores = new Map();
        this._prevGpu = null;
        this._prevNet = null;
        this._sensorPaths = null;
    }

    destroy() {
        this._consumers.clear();
        this.stop();
        this.disconnectAll();
    }

    async _sample() {
        if (!this._cancellable || this._sampling === this._cancellable)
            return;
        this._sampling = this._cancellable;
        const cancellable = this._cancellable;
        try {
            const [stat, meminfo, netdev, routes, tempSummary, storage, gpu] = await Promise.all([
                readText('/proc/stat', cancellable).catch(() => ''),
                readText('/proc/meminfo', cancellable).catch(() => ''),
                readText('/proc/net/dev', cancellable).catch(() => ''),
                readText('/proc/net/route', cancellable).catch(() => ''),
                this._readTemperatures(cancellable).catch(() => ({...summarizeTemperatures([]), clusterTemps: clusterTemperatures([])})),
                this._readStorage(cancellable).catch(() => ({diskUsed: 0, diskTotal: 0})),
                this._readGpu(cancellable).catch(() => null),
            ]);
            const coreTimes = parseCoreTimes(stat);
            this._efficiency ??= await this._readEfficiencyCores([...coreTimes.keys()], cancellable);
            if (cancellable.is_cancelled())
                return;
            this.emit('updated', {
                cpuPercent: this._cpuPercent(stat),
                cores: this._corePercents(coreTimes),
                ...parseMeminfo(meminfo),
                ...storage,
                ...this._network(netdev),
                localIp: localAddress(routes),
                tempCelsius: tempSummary.tempCelsius,
                temps: tempSummary.temps,
                clusterTemps: tempSummary.clusterTemps,
                gpu,
            });
        } finally {
            if (this._sampling === cancellable)
                this._sampling = null;
        }
    }

    /** Percentage of non-idle time since the previous sample, 0 on the first one. */
    _cpuPercent(stat) {
        const times = parseCpuTimes(stat);
        if (!times)
            return 0;
        const previous = this._prevCpu;
        this._prevCpu = times;
        return cpuUsagePercent(previous, times);
    }

    _corePercents(times) {
        const previous = this._prevCores;
        this._prevCores = times;
        return [...times].map(([id, current]) => ({
            id,
            percent: cpuUsagePercent(previous.get(id), current),
            efficiency: this._efficiency?.has(id) ?? false,
        }));
    }

    /** Null, to ask again, when it was cancelled. */
    async _readEfficiencyCores(ids, cancellable) {
        const speeds = await Promise.all(ids.map(async id => {
            const dir = `/sys/devices/system/cpu/cpu${id}`;
            // Arm rates its cores itself; elsewhere the clock speed tells them apart.
            const text = await readText(`${dir}/cpu_capacity`, cancellable)
                .catch(() => readText(`${dir}/cpufreq/cpuinfo_max_freq`, cancellable))
                .catch(() => '');
            return [id, Number(text) || 0];
        }));
        return cancellable.is_cancelled() || !ids.length ? null : efficiencyCores(new Map(speeds));
    }

    /** Bytes per second since the previous sample, summed over every interface but lo. */
    _network(netdev) {
        const {down, up} = parseNetDev(netdev);
        const now = GLib.get_monotonic_time();
        const previous = this._prevNet;
        const elapsed = previous ? (now - this._prevNetAt) / 1e6 : 0;
        this._prevNet = {down, up};
        this._prevNetAt = now;
        if (!previous || elapsed <= 0)
            return {netUp: 0, netDown: 0};
        return {
            netUp: Math.max(0, (up - previous.up) / elapsed),
            netDown: Math.max(0, (down - previous.down) / elapsed),
        };
    }

    /** The load of the first GPU whose driver tells it: Apple's and AMD's do. */
    async _readGpu(cancellable) {
        this._gpuFile ??= await this._findGpu(cancellable);
        if (!this._gpuFile)
            return null;
        const {dir, name} = this._gpuFile;
        if (name === 'gpu_busy_percent') {
            // Asking a GPU that sleeps would wake it.
            const power = await readText(`${dir}/power/runtime_status`, cancellable).catch(() => '');
            const percent = power.trim() === 'suspended'
                ? 0 : Number(await readText(`${dir}/${name}`, cancellable));
            return Number.isFinite(percent) ? {percent, clockHz: null} : null;
        }
        const {busyNs, clockHz} = parseAgxStats(await readText(`${dir}/${name}`, cancellable));
        if (busyNs === null)
            return null;
        const now = GLib.get_monotonic_time();
        const previous = this._prevGpu;
        this._prevGpu = {busyNs, now};
        const percent = previous && now > previous.now
            ? (busyNs - previous.busyNs) / ((now - previous.now) * 1000) * 100 : 0;
        return {percent: Math.min(100, Math.max(0, percent)), clockHz};
    }

    async _findGpu(cancellable) {
        const drm = Gio.File.new_for_path('/sys/class/drm');
        for (const card of (await this._listNames(drm, cancellable)).sort()) {
            if (!/^card\d+$/.test(card))
                continue;
            const device = drm.get_child(card).get_child('device');
            const names = await this._listNames(device, cancellable);
            const name = ['agx_stats', 'gpu_busy_percent'].find(file => names.includes(file));
            if (name)
                return {dir: device.get_path(), name};
        }
        return null;
    }

    /** Of the file system with the home directory, which is what fills up. */
    async _readStorage(cancellable) {
        const info = await Gio.File.new_for_path(GLib.get_home_dir()).query_filesystem_info_async(
            'filesystem::size,filesystem::free', GLib.PRIORITY_DEFAULT, cancellable);
        const diskTotal = info.get_attribute_uint64('filesystem::size');
        const free = info.get_attribute_uint64('filesystem::free');
        return {diskTotal, diskUsed: Math.max(0, diskTotal - free)};
    }

    /** Overall hottest temp*_input and per-component breakdown across hwmon devices. */
    async _readTemperatures(cancellable) {
        // Discover sensor paths once, then just read them on subsequent polls.
        let sensors = this._sensorPaths;
        if (!sensors) {
            sensors = await this._discoverSensors(cancellable);
            // A cancelled search is incomplete, and must not be what the next start finds.
            if (!cancellable.is_cancelled())
                this._sensorPaths = sensors;
        }
        const readings = [];
        for (const sensor of sensors) {
            try {
                const [text, label] = await Promise.all([
                    readText(sensor.inputPath, cancellable),
                    sensor.labelPath
                        ? readText(sensor.labelPath, cancellable).catch(() => '')
                        : Promise.resolve(''),
                ]);
                const celsius = parseHwmonTemp(text);
                if (celsius !== null)
                    readings.push({hwmonName: sensor.hwmonName, label, celsius});
            } catch {
                // A sensor that cannot be read is simply skipped.
            }
        }
        return {...summarizeTemperatures(readings), clusterTemps: clusterTemperatures(readings)};
    }

    /** One-time discovery of all hwmon temperature sensor file paths. */
    async _discoverSensors(cancellable) {
        const root = Gio.File.new_for_path('/sys/class/hwmon');
        const sensors = [];
        for (const name of await this._listNames(root, cancellable)) {
            if (!name.startsWith('hwmon'))
                continue;
            const dir = root.get_child(name);
            const names = await this._listNames(dir, cancellable);
            const nameSet = new Set(names);
            const hwmonName = nameSet.has('name')
                ? await readText(dir.get_child('name').get_path(), cancellable).catch(() => '')
                : '';
            for (const entry of names) {
                const match = /^(temp\d+)_input$/.exec(entry);
                if (!match)
                    continue;
                const labelFile = `${match[1]}_label`;
                sensors.push({
                    hwmonName,
                    inputPath: dir.get_child(entry).get_path(),
                    labelPath: nameSet.has(labelFile) ? dir.get_child(labelFile).get_path() : null,
                });
            }
        }
        return sensors;
    }

    async _listNames(dir, cancellable) {
        let enumerator;
        try {
            enumerator = await dir.enumerate_children_async(
                'standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
        } catch {
            return [];
        }
        const names = [];
        for (;;) {
            // next_files_async resolves to the array of infos itself, empty when done.
            const files = await enumerator.next_files_async(64, GLib.PRIORITY_DEFAULT, cancellable);
            if (!files?.length)
                return names;
            for (const info of files)
                names.push(info.get_name());
        }
    }
}
