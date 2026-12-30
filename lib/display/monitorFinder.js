// SPDX-License-Identifier: GPL-2.0-or-later
const RESOLUTION_TOLERANCE_PX = 16;
const NO_MONITOR = Object.freeze({index: -1, label: '', edid: null, geometry: null, isSolePrimary: false});

function formatLabel(display, product, connector, fallback) {
    if (display && product && !display.toLowerCase().includes(product.toLowerCase()))
        return `${display} (${product})`;
    return display || product || connector || fallback;
}

export function listActiveMonitors(display, monitorManager) {
    const count = display.get_n_monitors();
    if (count <= 0)
        return [];

    const primary = display.get_primary_monitor();
    const byIndex = new Map();

    for (const mon of monitorManager.get_monitors()) {
        if (!mon.is_active())
            continue;
        const connector = mon.get_connector() || '';
        const index = connector ? monitorManager.get_monitor_for_connector(connector) : -1;
        if (index < 0 || index >= count)
            continue;
        const vendor = mon.get_vendor() || '';
        const product = mon.get_product() || '';
        const serial = mon.get_serial() || '';
        const displayName = mon.get_display_name() || '';
        byIndex.set(index, {
            isPrimary: index === primary || mon.is_primary(),
            label: formatLabel(displayName, product, connector, ''),
            hay: `${vendor} ${product} ${displayName} ${connector} ${serial}`.toLowerCase(),
            edid: vendor ? [vendor, product, serial] : null,
        });
    }

    const monitors = [];
    for (let i = 0; i < count; i++) {
        const geom = display.get_monitor_geometry(i);
        const scale = display.get_monitor_scale(i) || 1;
        const physW = Math.round(geom.width * scale);
        const physH = Math.round(geom.height * scale);
        const meta = byIndex.get(i);
        monitors.push({
            index: i,
            isPrimary: meta ? meta.isPrimary : i === primary,
            label: meta?.label || `${physW}×${physH}`,
            hay: meta?.hay || '',
            edid: meta?.edid || null,
            geometry: {x: geom.x, y: geom.y, width: geom.width, height: geom.height},
            physW,
            physH,
        });
    }
    return monitors;
}

export function matchTargetMonitor(monitors, {matchText = '', width = 2560, height = 720} = {}) {
    if (!monitors.length)
        return NO_MONITOR;

    const needles = String(matchText)
        .toLowerCase()
        .split(/[|,]/)
        .map(s => s.trim())
        .filter(Boolean);

    if (needles.length > 0) {
        const matched =
            monitors.find(m => !m.isPrimary && needles.some(n => m.hay.includes(n))) ||
            monitors.find(m => needles.some(n => m.hay.includes(n)));
        if (matched) {
            return {
                index: matched.index,
                label: matched.label,
                edid: matched.edid,
                geometry: matched.geometry ?? null,
                isSolePrimary: matched.isPrimary && monitors.length === 1,
            };
        }
    }

    for (const m of monitors) {
        if (m.isPrimary)
            continue;
        const landscape =
            Math.abs(m.physW - width) <= RESOLUTION_TOLERANCE_PX &&
            Math.abs(m.physH - height) <= RESOLUTION_TOLERANCE_PX;
        const portrait =
            Math.abs(m.physW - height) <= RESOLUTION_TOLERANCE_PX &&
            Math.abs(m.physH - width) <= RESOLUTION_TOLERANCE_PX;
        if (landscape || portrait) {
            return {
                index: m.index,
                label: m.label,
                edid: m.edid,
                geometry: m.geometry ?? null,
                isSolePrimary: false,
            };
        }
    }

    return NO_MONITOR;
}
