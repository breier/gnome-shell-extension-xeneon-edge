// SPDX-License-Identifier: GPL-2.0-or-later
import {GRID_SPEC, sanitizeWidgetSettings} from './widgetManifest.js';

export const MAX_STATE_BYTES = 32768;
export const MAX_SAVED_WIDGETS = 64;
export const ORIENTATIONS = ['landscape', 'portrait'];
const BUILTIN_ORDER = ['clock', 'fps', 'system', 'volume', 'media', 'starcitizen', 'discord', 'youtube'];

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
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
        if (!isPlainObject(entry))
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

export function clampRect(rect, orientation, minSize = {w: 1, h: 1}) {
    const spec = GRID_SPEC[orientation] || GRID_SPEC.landscape;
    const maxCols = spec.maxCols ?? spec.cols;
    const maxRows = spec.maxRows ?? spec.rows;
    const minW = Math.min(spec.cols, Math.max(1, Math.round(minSize?.w || 1)));
    const minH = Math.min(maxRows, Math.max(1, Math.round(minSize?.h || 1)));
    const w = Math.min(spec.cols, Math.max(minW, Math.round(rect?.w ?? minW)));
    const h = Math.min(maxRows, Math.max(minH, Math.round(rect?.h ?? minH)));
    const x = Math.min(maxCols - w, Math.max(0, Math.round(rect?.x ?? 0)));
    const y = Math.min(maxRows - h, Math.max(0, Math.round(rect?.y ?? 0)));
    return {x, y, w, h};
}

export function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function findFreeSlot(occupied, size, orientation) {
    const spec = GRID_SPEC[orientation] || GRID_SPEC.landscape;
    const maxCols = spec.maxCols ?? spec.cols;
    const maxRows = spec.maxRows ?? spec.rows;
    const {w, h} = clampRect({x: 0, y: 0, w: size.w, h: size.h}, orientation, {w: 1, h: 1});
    if (maxCols > spec.cols) {
        for (let page = 0; page < maxCols; page += spec.cols) {
            const xEnd = Math.min(maxCols - w, page + spec.cols - w);
            for (let y = 0; y <= maxRows - h; y++) {
                for (let x = page; x <= xEnd; x++) {
                    const candidate = {x, y, w, h};
                    if (!occupied.some(r => rectsOverlap(candidate, r)))
                        return candidate;
                }
            }
        }
        const maxRight = occupied.reduce((m, r) => Math.max(m, r.x + r.w), 0);
        return {x: Math.min(maxCols - w, Math.max(0, maxRight)), y: 0, w, h};
    }
    for (let y = 0; y <= maxRows - h; y++) {
        for (let x = 0; x <= maxCols - w; x++) {
            const candidate = {x, y, w, h};
            if (!occupied.some(r => rectsOverlap(candidate, r)))
                return candidate;
        }
    }
    const maxBottom = occupied.reduce((m, r) => Math.max(m, r.y + r.h), 0);
    return {x: 0, y: Math.min(maxRows - h, Math.max(0, maxBottom)), w, h};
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

    return ordered.map(m => {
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
