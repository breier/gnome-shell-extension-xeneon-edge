// SPDX-License-Identifier: GPL-2.0-or-later
import {GRID_SPEC} from './widgetManifest.js';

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

function firstPackSlot(occupied, w, h, spec) {
    const maxCols = spec.maxCols ?? spec.cols;
    const maxRows = spec.maxRows ?? spec.rows;
    if (maxCols > spec.cols) {
        for (let x = 0; x <= maxCols - w; x++) {
            for (let y = 0; y <= maxRows - h; y++) {
                const candidate = {x, y, w, h};
                if (!occupied.some(r => rectsOverlap(candidate, r)))
                    return candidate;
            }
        }
    } else {
        for (let y = 0; y <= maxRows - h; y++) {
            for (let x = 0; x <= maxCols - w; x++) {
                const candidate = {x, y, w, h};
                if (!occupied.some(r => rectsOverlap(candidate, r)))
                    return candidate;
            }
        }
    }
    return {x: Math.max(0, maxCols - w), y: Math.max(0, maxRows - h), w, h};
}

export function packWidgets(items, orientation, {priorityId = null, priorityPos = null} = {}) {
    const spec = GRID_SPEC[orientation] || GRID_SPEC.landscape;
    const horizontal = (spec.maxCols ?? spec.cols) > spec.cols;
    const prepared = (items || []).map((item, idx) => {
        const isPriority = priorityId !== null && item.id === priorityId;
        const base = isPriority && priorityPos ? {...item.rect, x: priorityPos.x, y: priorityPos.y} : item.rect;
        const rect = clampRect(base, orientation, item.minSize);
        return {id: item.id, rect, prio: isPriority ? 0 : 1, idx};
    });
    prepared.sort((a, b) => {
        const pDiff = horizontal ? (a.rect.x - b.rect.x) : (a.rect.y - b.rect.y);
        if (pDiff !== 0) return pDiff;
        const sDiff = horizontal ? (a.rect.y - b.rect.y) : (a.rect.x - b.rect.x);
        if (sDiff !== 0) return sDiff;
        if (a.prio !== b.prio) return a.prio - b.prio;
        return a.idx - b.idx;
    });

    const occupied = [];
    const out = new Map();
    for (const item of prepared) {
        const placed = firstPackSlot(occupied, item.rect.w, item.rect.h, spec);
        occupied.push(placed);
        out.set(item.id, placed);
    }
    return out;
}
