// SPDX-License-Identifier: GPL-2.0-or-later
import {clampRect, findFreeSlot, packWidgets, rectsOverlap} from './gridPack.js';
import {ID_RE, sanitizeWidgetSettings} from './widgetManifest.js';
import {isPlainObject} from './widgetSettings.js';

export {clampRect, findFreeSlot, packWidgets, rectsOverlap} from './gridPack.js';

const MAX_STATE_BYTES = 32768;
const MAX_SAVED_WIDGETS = 64;
const ORIENTATIONS = ['landscape', 'portrait'];
const BUILTIN_ORDER = ['clock', 'fps', 'system', 'volume', 'media', 'starcitizen', 'discord', 'youtube'];

const isValidRectInput = r => isPlainObject(r) && [r.x, r.y, r.w, r.h].every(Number.isFinite);

export function parseWidgetsStateJson(raw) {
    if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_STATE_BYTES)
        return {widgets: {}};
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        console.warn(`[xeneon-edge] Invalid widgets-json: ${e.message}`);
        return {widgets: {}};
    }
    if (!isPlainObject(parsed))
        return {widgets: {}};
    const source = isPlainObject(parsed.widgets) ? parsed.widgets : {};
    const widgets = {};
    let count = 0;
    for (const [id, entry] of Object.entries(source)) {
        if (count >= MAX_SAVED_WIDGETS)
            break;
        if (!ID_RE.test(id) || !isPlainObject(entry))
            continue;
        count++;
        const clean = {};
        if (typeof entry.enabled === 'boolean')
            clean.enabled = entry.enabled;
        for (const o of ORIENTATIONS) {
            if (isValidRectInput(entry[o]))
                clean[o] = {x: Math.round(entry[o].x), y: Math.round(entry[o].y), w: Math.round(entry[o].w), h: Math.round(entry[o].h)};
        }
        if (isPlainObject(entry.settings))
            clean.settings = {...entry.settings};
        widgets[id] = clean;
    }
    return {widgets};
}

function sortManifests(manifests) {
    return [...manifests].sort((a, b) => {
        const aBuilt = a.source === 'builtin';
        const bBuilt = b.source === 'builtin';
        if (aBuilt !== bBuilt)
            return aBuilt ? -1 : 1;
        if (aBuilt) {
            const ai = BUILTIN_ORDER.indexOf(a.id);
            const bi = BUILTIN_ORDER.indexOf(b.id);
            if (ai !== -1 && bi !== -1)
                return ai - bi;
            if (ai !== -1)
                return -1;
            if (bi !== -1)
                return 1;
        }
        return a.id.localeCompare(b.id);
    });
}

export function resolveWidgetConfigs(manifests, savedState) {
    const savedWidgets = isPlainObject(savedState?.widgets) ? savedState.widgets : {};
    const ordered = sortManifests(manifests || []);
    const occupied = {landscape: [], portrait: []};

    const resolved = ordered.map(m => {
        const saved = savedWidgets[m.id] || {};
        const enabled = typeof saved.enabled === 'boolean' ? saved.enabled : Boolean(m.defaultEnabled);
        const rects = {};
        for (const o of ORIENTATIONS) {
            if (isValidRectInput(saved[o])) {
                rects[o] = clampRect(saved[o], o, m.minSize);
            } else if (m.defaultLayout?.[o]) {
                rects[o] = clampRect(m.defaultLayout[o], o, m.minSize);
            } else {
                const fallbackSize = {
                    w: Math.max(4, m.minSize?.w || 1),
                    h: Math.max(2, m.minSize?.h || 1),
                };
                rects[o] = findFreeSlot(occupied[o], fallbackSize, o);
            }
            if (enabled)
                occupied[o].push(rects[o]);
        }

        return {
            id: m.id,
            name: m.name,
            description: m.description || '',
            version: m.version,
            author: m.author || '',
            source: m.source || 'user',
            entry: m.entry,
            style: m.style || null,
            rev: m.rev || '1',
            enabled,
            minSize: m.minSize || {w: 1, h: 1},
            landscape: rects.landscape,
            portrait: rects.portrait,
            settings: sanitizeWidgetSettings(m.settings, saved.settings),
            settingsSchema: m.settings || [],
            permissions: {connect: [...(m.permissions?.connect || [])]},
        };
    });
    for (const o of ORIENTATIONS) {
        const active = resolved.filter(w => w.enabled);
        const packed = packWidgets(active.map(w => ({id: w.id, rect: w[o], minSize: w.minSize})), o);
        for (const w of active)
            w[o] = packed.get(w.id) || w[o];
    }
    return resolved;
}

export function collectConnectOrigins(resolvedWidgets) {
    const origins = new Set();
    for (const w of resolvedWidgets || []) {
        if (!w.enabled)
            continue;
        for (const origin of w.permissions?.connect || [])
            origins.add(origin);
    }
    return Array.from(origins).sort();
}

export function resetOrientationLayout(manifests, savedState, orientation) {
    const source = isPlainObject(savedState?.widgets) ? savedState.widgets : {};
    const validIds = new Set((manifests || []).map(m => m.id));
    const widgets = {};
    for (const [id, entry] of Object.entries(source)) {
        if (!isPlainObject(entry) || (validIds.size && !validIds.has(id)))
            continue;
        const copy = {...entry};
        if (orientation === 'all') {
            delete copy.landscape;
            delete copy.portrait;
        } else if (ORIENTATIONS.includes(orientation)) {
            delete copy[orientation];
        }
        widgets[id] = copy;
    }
    return {widgets};
}
