// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

export const wait = ms => new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});

export function fakeDisplay(monitors) {
    return {
        get_n_monitors: () => monitors.length,
        get_primary_monitor: () => monitors.findIndex(m => m.primary),
        get_monitor_geometry: i => monitors[i].geometry,
        get_monitor_scale: i => monitors[i].scale,
    };
}

export function fakeMonitorManager(monitors) {
    return {
        get_monitors: () => monitors.map(m => m.meta),
        get_monitor_for_connector: c => monitors.findIndex(m => m.meta.get_connector() === c),
    };
}

export function fakeMeta({connector, vendor, product, serial, displayName, primary = false}) {
    return {
        is_active: () => true,
        is_primary: () => primary,
        get_connector: () => connector,
        get_vendor: () => vendor,
        get_product: () => product,
        get_serial: () => serial,
        get_display_name: () => displayName,
    };
}

export const PRIMARY = {
    primary: true,
    geometry: {x: 0, y: 224, width: 3440, height: 1440},
    scale: 1,
    meta: fakeMeta({connector: 'DP-1', vendor: 'VND', product: 'PRIMARY DISPLAY', serial: '000000000001', displayName: 'Primary Display 34"', primary: true}),
};

export const EDGE_PORTRAIT = {
    primary: false,
    geometry: {x: 3440, y: 0, width: 540, height: 1920},
    scale: 1.3333333730697632,
    meta: fakeMeta({connector: 'DP-2', vendor: 'CRX', product: 'XENEON EDGE', serial: '000000000002', displayName: 'Cyrix Corporation 15"'}),
};
