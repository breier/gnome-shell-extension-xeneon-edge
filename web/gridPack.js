// SPDX-License-Identifier: GPL-2.0-or-later
const DEFAULT_SPEC = {
    landscape: {cols: 24, maxCols: 48, rows: 8, maxRows: 8},
    portrait: {cols: 4, maxCols: 4, rows: 16, maxRows: 32},
};

const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

function clamp(rect, spec) {
    const maxCols = spec.maxCols ?? spec.cols;
    const maxRows = spec.maxRows ?? spec.rows;
    const w = Math.min(spec.cols, Math.max(1, Math.round(rect?.w || 1)));
    const h = Math.min(maxRows, Math.max(1, Math.round(rect?.h || 1)));
    const x = Math.min(maxCols - w, Math.max(0, Math.round(rect?.x ?? 0)));
    const y = Math.min(maxRows - h, Math.max(0, Math.round(rect?.y ?? 0)));
    return {x, y, w, h};
}

function firstSlot(occupied, w, h, spec) {
    const maxCols = spec.maxCols ?? spec.cols;
    const maxRows = spec.maxRows ?? spec.rows;
    if (maxCols > spec.cols) {
        for (let x = 0; x <= maxCols - w; x++) {
            for (let y = 0; y <= maxRows - h; y++) {
                const candidate = {x, y, w, h};
                if (!occupied.some(r => overlaps(candidate, r)))
                    return candidate;
            }
        }
    } else {
        for (let y = 0; y <= maxRows - h; y++) {
            for (let x = 0; x <= maxCols - w; x++) {
                const candidate = {x, y, w, h};
                if (!occupied.some(r => overlaps(candidate, r)))
                    return candidate;
            }
        }
    }
    return {x: Math.max(0, maxCols - w), y: Math.max(0, maxRows - h), w, h};
}

export function packWidgets(items, orientation, gridSpec = DEFAULT_SPEC) {
    const spec = gridSpec?.[orientation] || DEFAULT_SPEC[orientation] || DEFAULT_SPEC.landscape;
    const horizontal = (spec.maxCols ?? spec.cols) > spec.cols;
    const prepared = (items || []).map((item, idx) => ({
        id: item.id,
        rect: clamp(item.rect, spec),
        idx,
    }));
    prepared.sort((a, b) => {
        const pDiff = horizontal ? (a.rect.x - b.rect.x) : (a.rect.y - b.rect.y);
        if (pDiff !== 0) return pDiff;
        const sDiff = horizontal ? (a.rect.y - b.rect.y) : (a.rect.x - b.rect.x);
        if (sDiff !== 0) return sDiff;
        return a.idx - b.idx;
    });

    const occupied = [];
    const out = new Map();
    for (const item of prepared) {
        const placed = firstSlot(occupied, item.rect.w, item.rect.h, spec);
        occupied.push(placed);
        out.set(item.id, placed);
    }
    return out;
}

export function computeMinimizedAnchors({
    visibleItems,
    minimizedItems,
    orientation,
    gridSpec = DEFAULT_SPEC,
    gridCols,
    gridRows,
}) {
    const spec = gridSpec?.[orientation] || DEFAULT_SPEC[orientation] || DEFAULT_SPEC.landscape;
    const horizontal = (spec.maxCols ?? spec.cols) > spec.cols;
    const cols = Math.max(1, Math.round(gridCols || spec.cols));
    const rows = Math.max(1, Math.round(gridRows || spec.rows));
    const sorted = (minimizedItems || []).map((item, idx) => ({
        item,
        rect: clamp(item.rect, spec),
        idx,
    }));
    sorted.sort((a, b) => {
        const pDiff = horizontal ? (a.rect.x - b.rect.x) : (a.rect.y - b.rect.y);
        if (pDiff !== 0) return pDiff;
        const sDiff = horizontal ? (a.rect.y - b.rect.y) : (a.rect.x - b.rect.x);
        if (sDiff !== 0) return sDiff;
        return a.idx - b.idx;
    });

    const baseVisible = visibleItems || [];
    const counts = new Map();
    return sorted.map(({item}) => {
        const packed = packWidgets([...baseVisible, item], orientation, gridSpec);
        const restored = packed.get(item.id) || clamp(item.rect, spec);
        const x = Math.min(cols - 1, Math.max(0, restored.x));
        const y = Math.min(rows - 1, Math.max(0, restored.y));
        const key = `${x},${y}`;
        const idx = counts.get(key) || 0;
        counts.set(key, idx + 1);
        let dx = 0;
        let dy = 0;
        if (x <= cols - 2) dx = idx;
        else if (y <= rows - 2) dy = idx;
        else dx = -idx;
        return {id: item.id, x, y, dx, dy};
    });
}
