import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {
    parseCpuTimes,
    cpuUsagePercent,
    parseMeminfo,
    parseNetDev,
    parseDefaultGateway,
    parseHwmonTemp,
    summarizeTemperatures,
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
 * tempCelsius, temps}; network rates are bytes per second, localIp is null when offline,
 * diskTotal is 0 when it is unknown and tempCelsius is null when no sensor read succeeded.
 */
export class SysStatsService extends EventEmitter {
    constructor() {
        super();
        this._timerId = 0;
        this._cancellable = null;
        this._consumers = new Set();
        this._prevCpu = null;
        this._prevNet = null;
        this._prevNetAt = 0;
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
        this._prevNet = null;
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
            const [stat, meminfo, netdev, routes, tempSummary, storage] = await Promise.all([
                readText('/proc/stat', cancellable).catch(() => ''),
                readText('/proc/meminfo', cancellable).catch(() => ''),
                readText('/proc/net/dev', cancellable).catch(() => ''),
                readText('/proc/net/route', cancellable).catch(() => ''),
                this._readTemperatures(cancellable).catch(() => ({tempCelsius: null, temps: {}})),
                this._readStorage(cancellable).catch(() => ({diskUsed: 0, diskTotal: 0})),
            ]);
            if (cancellable.is_cancelled())
                return;
            this.emit('updated', {
                cpuPercent: this._cpuPercent(stat),
                ...parseMeminfo(meminfo),
                ...storage,
                ...this._network(netdev),
                localIp: localAddress(routes),
                tempCelsius: tempSummary.tempCelsius,
                temps: tempSummary.temps,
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
        const root = Gio.File.new_for_path('/sys/class/hwmon');
        const readings = [];
        for (const name of await this._listNames(root, cancellable)) {
            if (name.startsWith('hwmon'))
                readings.push(...await this._hwmonTemps(root.get_child(name), cancellable));
        }
        return summarizeTemperatures(readings);
    }

    async _hwmonTemps(dir, cancellable) {
        const names = await this._listNames(dir, cancellable);
        const nameSet = new Set(names);
        const hwmonName = nameSet.has('name')
            ? await readText(dir.get_child('name').get_path(), cancellable).catch(() => '')
            : '';
        const readings = [];
        for (const name of names) {
            const match = /^(temp\d+)_input$/.exec(name);
            if (!match)
                continue;
            try {
                const labelFile = `${match[1]}_label`;
                const [text, label] = await Promise.all([
                    readText(dir.get_child(name).get_path(), cancellable),
                    nameSet.has(labelFile)
                        ? readText(dir.get_child(labelFile).get_path(), cancellable).catch(() => '')
                        : Promise.resolve(''),
                ]);
                const celsius = parseHwmonTemp(text);
                if (celsius !== null)
                    readings.push({hwmonName, label, celsius});
            } catch {
                // A sensor that cannot be read is simply skipped.
            }
        }
        return readings;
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
