// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

import {listDirNames, readTextAsync, resolveSymlink} from './sysfs.js';

const MAX_CHANNELS = 16;
const MAX_SENSORS = 64;
const MIN_VALID_TEMP_C = -50;
const MAX_VALID_TEMP_C = 150;
const CPU_DRIVERS = new Set(['k10temp', 'zenpower', 'coretemp', 'fam15h_power', 'cpu_thermal', 'x86_pkg_temp', 'thinkpad', 'dell_smm', 'acpitz']);
const GPU_DRIVERS = new Set(['amdgpu', 'nouveau', 'xe', 'i915', 'radeon', 'nvidia']);
const CPU_LABEL_PREF = ['tctl', 'tdie', 'package id 0', 'cpu'];
const GPU_LABEL_PREF = ['edge', 'junction', 'gpu'];
const TEMP_INPUT_RE = /^(temp\d+)_input$/;

function sanitizeIdPart(str, fallback = 'dev') {
    const clean = String(str || '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 36);
    return clean || fallback;
}

function formatVram(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
        return '';
    const gb = bytes / (1024 ** 3);
    return gb >= 1 ? `${Math.round(gb)} GB` : `${Math.round(bytes / (1024 ** 2))} MB`;
}

export function parseTempC(raw) {
    if (raw === null || raw === '')
        return null;
    const num = Number(raw);
    if (!Number.isFinite(num))
        return null;
    const c = num / 1000;
    return c >= MIN_VALID_TEMP_C && c <= MAX_VALID_TEMP_C ? c : null;
}

function isSaneTemp(sensor) {
    return sensor.sampleC === null || (sensor.sampleC >= MIN_VALID_TEMP_C && sensor.sampleC <= MAX_VALID_TEMP_C);
}

function pickPreferredTemp(candidates, labelPrefs) {
    const sane = candidates.filter(isSaneTemp);
    if (!sane.length)
        return null;
    for (const pref of labelPrefs) {
        const hit = sane.find(t => (t.tempLabel || '').toLowerCase().includes(pref));
        if (hit)
            return hit;
    }
    return sane[0];
}

export async function discoverSensors(cancellable = null) {
    const gpus = [];
    for (const card of listDirNames('/sys/class/drm')) {
        if (cancellable?.is_cancelled())
            break;
        if (!/^card\d+$/.test(card) || gpus.length >= MAX_CHANNELS)
            continue;
        const dev = `/sys/class/drm/${card}/device`;
        const realDev = resolveSymlink(dev);
        if (!realDev)
            continue;
        const drvReal = resolveSymlink(`${dev}/driver`);
        const driver = sanitizeIdPart(drvReal ? GLib.path_get_basename(drvReal) : 'gpu', 'gpu');
        const deviceId = sanitizeIdPart(GLib.path_get_basename(realDev), card);
        const [busyText, vramText] = await Promise.all([
            readTextAsync(`${dev}/gpu_busy_percent`, cancellable),
            readTextAsync(`${dev}/mem_info_vram_total`, cancellable),
        ]);
        const busyPath = busyText !== null && Number.isFinite(Number(busyText)) ? `${dev}/gpu_busy_percent` : null;
        const vramRaw = Number(vramText);
        const vram = Number.isFinite(vramRaw) && vramRaw > 0 ? vramRaw : 0;
        const vramStr = formatVram(vram);
        const label = `${driver} (${card}${vramStr ? ` · ${vramStr}` : ''})`;
        if (busyPath || GPU_DRIVERS.has(driver))
            gpus.push({id: `${driver}:${deviceId}`, card, driver, deviceId, vram, label, busyPath, realDev});
    }
    gpus.sort((a, b) => b.vram - a.vram || a.card.localeCompare(b.card));

    const gpuByRealDev = new Map(gpus.map(g => [g.realDev, g]));
    const temps = [];
    for (const entry of listDirNames('/sys/class/hwmon')) {
        if (cancellable?.is_cancelled() || temps.length >= MAX_SENSORS)
            break;
        const base = `/sys/class/hwmon/${entry}`;
        const rawDriver = (await readTextAsync(`${base}/name`, cancellable)) || entry;
        const driver = sanitizeIdPart(rawDriver, entry);
        const realDev = resolveSymlink(`${base}/device`);
        const deviceId = sanitizeIdPart(realDev ? GLib.path_get_basename(realDev) : entry, entry);
        const gpu = realDev ? gpuByRealDev.get(realDev) : null;
        const channels = listDirNames(base)
            .map(n => TEMP_INPUT_RE.exec(n))
            .filter(Boolean)
            .map(m => m[1])
            .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))
            .slice(0, MAX_CHANNELS);

        for (const ch of channels) {
            if (cancellable?.is_cancelled() || temps.length >= MAX_SENSORS)
                break;
            const path = `${base}/${ch}_input`;
            const [sampleRaw, labelText] = await Promise.all([
                readTextAsync(path, cancellable),
                readTextAsync(`${base}/${ch}_label`, cancellable),
            ]);
            if (sampleRaw === null)
                continue;
            const sampleC = parseTempC(sampleRaw);
            const tempLabel = labelText || '';
            const prefix = gpu ? gpu.label : rawDriver;
            const chText = tempLabel || ch;
            const reading = sampleC !== null ? ` (${Math.round(sampleC)}°C)` : '';
            temps.push({
                id: `${driver}:${deviceId}:${ch}`,
                driver,
                deviceId,
                channel: ch,
                tempLabel,
                label: `${prefix} · ${chText}${reading}`,
                path,
                realDev,
                gpuId: gpu?.id || null,
                sampleC,
            });
        }
    }

    return {temps, gpus};
}

export function resolveSelectedSensors(catalog, prefs = {}) {
    const temps = Array.isArray(catalog?.temps) ? catalog.temps : [];
    const gpus = Array.isArray(catalog?.gpus) ? catalog.gpus : [];
    const cpuPref = prefs.cpuTempSensor || 'auto';
    const gpuLoadPref = prefs.gpuLoadSensor || 'auto';
    const gpuTempPref = prefs.gpuTempSensor || 'auto';

    let selectedGpu = null;
    if (gpuLoadPref !== 'off') {
        if (gpuLoadPref !== 'auto')
            selectedGpu = gpus.find(g => g.id === gpuLoadPref && g.busyPath) || null;
        if (!selectedGpu)
            selectedGpu = gpus.find(g => g.busyPath) || gpus[0] || null;
    }

    let cpuTemp = null;
    if (cpuPref !== 'off') {
        if (cpuPref !== 'auto')
            cpuTemp = temps.find(t => t.id === cpuPref) || null;
        if (!cpuTemp)
            cpuTemp = pickPreferredTemp(temps.filter(t => CPU_DRIVERS.has(t.driver)), CPU_LABEL_PREF);
    }

    let gpuTemp = null;
    if (gpuTempPref !== 'off') {
        if (gpuTempPref !== 'auto')
            gpuTemp = temps.find(t => t.id === gpuTempPref) || null;
        if (!gpuTemp) {
            const targetGpu = selectedGpu || gpus[0] || null;
            const matching = targetGpu
                ? temps.filter(t => t.gpuId === targetGpu.id || (targetGpu.realDev && t.realDev === targetGpu.realDev))
                : temps.filter(t => GPU_DRIVERS.has(t.driver));
            gpuTemp = pickPreferredTemp(matching, GPU_LABEL_PREF)
                || pickPreferredTemp(temps.filter(t => GPU_DRIVERS.has(t.driver)), GPU_LABEL_PREF);
        }
    }

    return {
        cpuTempPath: cpuTemp?.path || null,
        gpuBusyPath: selectedGpu?.busyPath || null,
        gpuTempPath: gpuTemp?.path || null,
    };
}
