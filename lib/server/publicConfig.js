// SPDX-License-Identifier: GPL-2.0-or-later
import {collectConnectOrigins} from '../widgets/widgetLayout.js';
import {GRID_SPEC} from '../widgets/widgetManifest.js';

function stripSecrets(widget) {
    const schema = widget.settingsSchema || [];
    const secretKeys = new Set(schema.filter(s => s.secret || s.type === 'password').map(s => s.key));
    if (!secretKeys.size)
        return {...(widget.settings || {})};
    const out = {};
    for (const [k, v] of Object.entries(widget.settings || {})) {
        if (!secretKeys.has(k))
            out[k] = v;
    }
    return out;
}

export function buildPublicConfig(_cfg, resolvedWidgets = []) {
    const clock = resolvedWidgets.find(w => w.id === 'clock');
    const cs = clock?.settings;
    const weather = clock?.enabled && cs?.weatherEnabled
        ? {lat: cs.weatherLatitude, lon: cs.weatherLongitude, label: cs.weatherLabel || '', unit: cs.weatherFahrenheit ? 'fahrenheit' : 'celsius'}
        : null;
    return {
        title: 'Xeneon Edge',
        weather,
        grid: GRID_SPEC,
        widgets: resolvedWidgets.map(w => ({
            id: w.id,
            name: w.name,
            source: w.source,
            entry: w.entry,
            style: w.style,
            rev: w.rev,
            enabled: w.enabled,
            landscape: w.landscape,
            portrait: w.portrait,
            settings: stripSecrets(w),
            permissions: w.permissions,
        })),
        connectOrigins: collectConnectOrigins(resolvedWidgets),
    };
}
