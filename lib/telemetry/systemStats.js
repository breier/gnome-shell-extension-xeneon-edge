// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {discoverSensors, resolveSelectedSensors} from './sensorCatalog.js';
import {readNumberAsync, readTextAsync} from './sysfs.js';

const VIRTUAL_IFACE_RE = /^(docker|veth|br-|virbr|tun|tap)/;
const sanitizeTempC = raw => (raw !== null && raw / 1000 >= -50 && raw / 1000 <= 150 ? raw / 1000 : null);

export function parseCpu(statTxt, prevCpu) {
    if (!statTxt)
        return {pct: 0, next: prevCpu};
    const fields = statTxt.split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
    if (fields.length < 4)
        return {pct: 0, next: prevCpu};
    const idle = fields[3] + (fields[4] || 0);
    const total = fields.reduce((a, b) => a + b, 0);
    if (!prevCpu)
        return {pct: 0, next: {idle, total}};
    const dt = total - prevCpu.total;
    const di = idle - prevCpu.idle;
    const pct = dt > 0 ? Math.max(0, (1 - di / dt) * 100) : 0;
    return {pct, next: {idle, total}};
}

function parseMeminfoBytes(memTxt) {
    const map = {};
    if (!memTxt)
        return map;
    for (const line of memTxt.split('\n')) {
        const idx = line.indexOf(':');
        if (idx > 0)
            map[line.slice(0, idx)] = parseInt(line.slice(idx + 1), 10) * 1024;
    }
    return map;
}

export function parseMemory(memTxt) {
    if (!memTxt)
        return {total: 1, used: 0, pct: 0};
    const map = parseMeminfoBytes(memTxt);
    const total = map.MemTotal || 1;
    const used = Math.max(0, total - (map.MemAvailable || 0));
    return {total, used, pct: (used / total) * 100};
}

export function parseSwap(memTxt) {
    if (!memTxt)
        return {total: 0, used: 0, pct: 0};
    const map = parseMeminfoBytes(memTxt);
    const total = map.SwapTotal || 0;
    if (total <= 0)
        return {total: 0, used: 0, pct: 0};
    const used = Math.max(0, total - (map.SwapFree || 0));
    return {total, used, pct: (used / total) * 100};
}

export function parseNetwork(netTxt, nowMs, prevNet) {
    if (!netTxt)
        return {net: {down: 0, up: 0}, next: prevNet};
    let rx = 0;
    let tx = 0;
    for (const line of netTxt.split('\n').slice(2)) {
        const idx = line.indexOf(':');
        if (idx < 0)
            continue;
        const name = line.slice(0, idx).trim();
        if (name === 'lo' || VIRTUAL_IFACE_RE.test(name))
            continue;
        const f = line.slice(idx + 1).trim().split(/\s+/).map(Number);
        if (f.length >= 9) {
            rx += f[0];
            tx += f[8];
        }
    }
    let net = {down: 0, up: 0};
    if (prevNet) {
        const dt = (nowMs - prevNet.now) / 1000;
        if (dt > 0) {
            net = {
                down: Math.max(0, (rx - prevNet.rx) / dt),
                up: Math.max(0, (tx - prevNet.tx) / dt),
            };
        }
    }
    return {net, next: {rx, tx, now: nowMs}};
}

export class SystemStats {
    constructor() {
        this._cancellable = new Gio.Cancellable();
        this._prevCpu = null;
        this._prevNet = null;
        this._catalog = null;
        this._sensorPrefs = {cpuTempSensor: 'auto', gpuLoadSensor: 'auto', gpuTempSensor: 'auto'};
        this._sensors = null;
        this._sampling = false;
    }

    setSensorPreferences(prefs = {}) {
        const next = {
            cpuTempSensor: typeof prefs.cpuTempSensor === 'string' ? prefs.cpuTempSensor : 'auto',
            gpuLoadSensor: typeof prefs.gpuLoadSensor === 'string' ? prefs.gpuLoadSensor : 'auto',
            gpuTempSensor: typeof prefs.gpuTempSensor === 'string' ? prefs.gpuTempSensor : 'auto',
        };
        if (JSON.stringify(next) === JSON.stringify(this._sensorPrefs))
            return;
        this._sensorPrefs = next;
        this._sensors = null;
    }

    async sample() {
        if (this._sampling)
            return null;
        this._sampling = true;
        try {
            if (!this._catalog)
                this._catalog = await discoverSensors(this._cancellable);
            if (!this._sensors)
                this._sensors = resolveSelectedSensors(this._catalog, this._sensorPrefs);
            const nowMs = GLib.get_monotonic_time() / 1000;
            const {cpuTempPath, gpuBusyPath, gpuTempPath} = this._sensors;
            const [statTxt, memTxt, netTxt, cpuT, gpuBusy, gpuT, disk] = await Promise.all([
                readTextAsync('/proc/stat', this._cancellable),
                readTextAsync('/proc/meminfo', this._cancellable),
                readTextAsync('/proc/net/dev', this._cancellable),
                cpuTempPath ? readNumberAsync(cpuTempPath, this._cancellable) : Promise.resolve(null),
                gpuBusyPath ? readNumberAsync(gpuBusyPath, this._cancellable) : Promise.resolve(null),
                gpuTempPath ? readNumberAsync(gpuTempPath, this._cancellable) : Promise.resolve(null),
                this._queryDisk(),
            ]);

            const cpuRes = parseCpu(statTxt, this._prevCpu);
            this._prevCpu = cpuRes.next;

            const netRes = parseNetwork(netTxt, nowMs, this._prevNet);
            this._prevNet = netRes.next;

            const gpuTempC = sanitizeTempC(gpuT);
            return {
                cpu: {pct: cpuRes.pct, temp: sanitizeTempC(cpuT)},
                gpu: (gpuBusyPath || gpuTempPath) ? {pct: gpuBusyPath ? (gpuBusy ?? 0) : null, temp: gpuTempC} : null,
                mem: parseMemory(memTxt),
                swap: parseSwap(memTxt),
                net: netRes.net,
                disk,
            };
        } finally {
            this._sampling = false;
        }
    }

    destroy() {
        this._cancellable.cancel();
    }

    _queryDisk() {
        return new Promise(resolve => {
            const home = Gio.File.new_for_path(GLib.get_home_dir());
            home.query_filesystem_info_async(
                'filesystem::size,filesystem::free',
                GLib.PRIORITY_DEFAULT,
                this._cancellable,
                (obj, res) => {
                    try {
                        const info = obj.query_filesystem_info_finish(res);
                        const total = Number(info.get_attribute_uint64('filesystem::size'));
                        const free = Number(info.get_attribute_uint64('filesystem::free'));
                        if (total > 0) {
                            const used = Math.max(0, total - free);
                            resolve({total, used, pct: (used / total) * 100});
                            return;
                        }
                    } catch (e) {
                        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                            console.warn(`[xeneon-edge] Disk query failed: ${e.message}`);
                    }
                    resolve(null);
                }
            );
        });
    }
}
