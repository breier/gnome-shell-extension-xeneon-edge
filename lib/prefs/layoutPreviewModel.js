// SPDX-License-Identifier: GPL-2.0-or-later
import {clampRect, packWidgets} from '../widgets/gridPack.js';
import {GRID_SPEC} from '../widgets/widgetManifest.js';

export const PALETTE = [
    [0.31, 0.82, 0.77], [1.0, 0.81, 0.25], [0.36, 0.85, 0.54],
    [0.45, 0.65, 1.0], [0.95, 0.55, 0.42], [0.75, 0.58, 0.98],
];
export const GAP = 3;
export const TRAY_CHIP_H = 26;
export const TRAY_HEADER_H = 18;
export const DRAG_THRESHOLD = 5;

const PAD = 8, TRAY_PAD = 6, CHIP_GAP = 6, EDGE_RATIO = 720 / 2560;

const chipLabel = w => (w.name.length > 18 ? `${w.name.slice(0, 17)}…` : w.name);
const chipWidth = (label, maxW) => Math.min(maxW, Math.max(76, label.length * 7.2 + 34));

export function widgetColorIndex(widgets, id) {
    const idx = (widgets || []).findIndex(w => w.id === id);
    return idx >= 0 ? idx : 0;
}

function layoutTrayChips(widgets, disabled, tray, {draggedId = null, targetZone = null} = {}) {
    const maxW = Math.max(66, tray.w - TRAY_PAD * 2);
    const chips = [];
    let cx = tray.x + TRAY_PAD;
    let cy = tray.y + TRAY_PAD;
    for (const w of disabled) {
        if (w.id === draggedId && targetZone === 'board')
            continue;
        const label = chipLabel(w);
        const cw = chipWidth(label, maxW);
        if (cx > tray.x + TRAY_PAD && cx + cw > tray.x + tray.w - TRAY_PAD) {
            cx = tray.x + TRAY_PAD;
            cy += TRAY_CHIP_H + CHIP_GAP;
        }
        chips.push({widget: w, label, x: cx, y: cy, w: cw, h: TRAY_CHIP_H, colorIdx: widgetColorIndex(widgets, w.id)});
        cx += cw + CHIP_GAP;
    }
    return chips;
}

function estimateTrayRows(disabled, trayW) {
    if (!disabled.length)
        return 1;
    const maxW = Math.max(66, trayW - TRAY_PAD * 2);
    let rows = 1;
    let cx = 0;
    for (const w of disabled) {
        const cw = chipWidth(chipLabel(w), maxW);
        if (cx > 0 && cx + cw > maxW) {
            rows++;
            cx = cw + CHIP_GAP;
        } else {
            cx += cw + CHIP_GAP;
        }
    }
    return rows;
}

export function preferredPreviewHeight(width, model) {
    const orientation = model.orientation === 'portrait' ? 'portrait' : 'landscape';
    const disabled = (model.widgets || []).filter(w => !w.enabled);
    if (orientation === 'portrait') {
        const specRows = GRID_SPEC.portrait.rows;
        const rows = (model.widgets || []).filter(w => w.enabled).reduce((m, w) => Math.max(m, (w.portrait?.y || 0) + (w.portrait?.h || 1)), specRows);
        const boardH = Math.min(460, 410 + Math.max(0, rows - specRows) * 5);
        const trayRows = estimateTrayRows(disabled, Math.max(120, Math.max(420, width) * 0.56));
        const neededTray = TRAY_HEADER_H + 6 + TRAY_PAD * 2 + trayRows * TRAY_CHIP_H + (trayRows - 1) * CHIP_GAP + PAD * 2;
        return Math.max(boardH, neededTray);
    }
    const availW = Math.max(300, width - PAD * 2);
    const boardH = Math.min(138, Math.round(availW * 0.30));
    const rows = estimateTrayRows(disabled, availW);
    const trayH = TRAY_PAD * 2 + rows * TRAY_CHIP_H + (rows - 1) * CHIP_GAP;
    return Math.round(PAD + boardH + 10 + TRAY_HEADER_H + 6 + trayH + PAD);
}

export function computePreviewMetrics(width, height, model, {previewRects = null, draggedId = null, targetZone = null} = {}) {
    const orientation = model.orientation === 'portrait' ? 'portrait' : 'landscape';
    const spec = GRID_SPEC[orientation];
    const all = model.widgets || [];
    const baseEnabled = all.filter(w => w.enabled);
    const disabled = all.filter(w => !w.enabled);
    const draggedObj = draggedId && targetZone === 'board' ? disabled.find(w => w.id === draggedId) : null;
    const enabled = draggedObj ? [...baseEnabled, draggedObj] : baseEnabled;

    const rectFor = w => previewRects?.get(w.id) || w[orientation];
    const cols = Math.max(spec.cols, enabled.reduce((m, w) => {
        const r = rectFor(w);
        return Math.max(m, (r?.x || 0) + (r?.w || 1));
    }, spec.cols));
    const rows = Math.max(spec.rows, enabled.reduce((m, w) => {
        const r = rectFor(w);
        return Math.max(m, (r?.y || 0) + (r?.h || 1));
    }, spec.rows));

    const availW = Math.max(10, width - PAD * 2);
    const availH = Math.max(10, height - PAD * 2);
    let ox, oy, drawW, drawH, tray, trayHeaderY;

    if (orientation === 'portrait') {
        const ratio = EDGE_RATIO * (spec.rows / rows);
        drawH = availH;
        drawW = Math.min(Math.round(availW * 0.34), Math.max(86, Math.round(drawH * ratio)));
        ox = PAD; oy = PAD;
        const trayX = ox + drawW + 16;
        const trayW = Math.max(120, width - PAD - trayX);
        trayHeaderY = PAD + 12;
        const trayY = PAD + TRAY_HEADER_H + 6;
        tray = {x: trayX, y: trayY, w: trayW, h: Math.max(42, height - trayY - PAD)};
    } else {
        drawW = availW;
        drawH = Math.min(138, availW * (cols > spec.cols ? 0.24 : 0.30));
        ox = PAD;
        oy = PAD;
        trayHeaderY = oy + drawH + 10 + 12;
        const trayY = oy + drawH + 10 + TRAY_HEADER_H + 6;
        tray = {x: PAD, y: trayY, w: availW, h: Math.max(42, height - trayY - PAD)};
    }

    const cellW = drawW / cols;
    const cellH = drawH / rows;
    const trayChips = layoutTrayChips(all, disabled, tray, {draggedId, targetZone});
    return {orientation, spec, enabled, disabled, cols, rows, ox, oy, drawW, drawH, cellW, cellH, tray, trayHeaderY, trayChips};
}

function detectResizeEdge(px, py, rx, ry, rw, rh) {
    const bandX = Math.min(8, Math.max(4, rw * 0.22));
    const bandY = Math.min(8, Math.max(4, rh * 0.22));
    const corner = Math.min(12, Math.max(7, Math.min(rw, rh) * 0.35));
    const distR = rx + rw - px;
    const distB = ry + rh - py;
    if (distR <= corner && distB <= corner) return 'se';
    if (distR <= bandX && distB <= bandY) return 'se';
    if (distR <= bandX) return 'e';
    if (distB <= bandY) return 's';
    return null;
}

export function hitPreview(metrics, px, py) {
    for (let i = metrics.enabled.length - 1; i >= 0; i--) {
        const w = metrics.enabled[i], r = w[metrics.orientation];
        const rx = metrics.ox + r.x * metrics.cellW, ry = metrics.oy + r.y * metrics.cellH;
        const rw = r.w * metrics.cellW, rh = r.h * metrics.cellH;
        if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh)
            return {widget: w, zone: 'board', edge: detectResizeEdge(px, py, rx, ry, rw, rh), rx, ry, rw, rh};
    }
    for (let i = metrics.trayChips.length - 1; i >= 0; i--) {
        const chip = metrics.trayChips[i];
        if (px >= chip.x && px <= chip.x + chip.w && py >= chip.y && py <= chip.y + chip.h)
            return {widget: chip.widget, zone: 'tray', edge: null, rx: chip.x, ry: chip.y, rw: chip.w, rh: chip.h};
    }
    return null;
}

export function computeResizePreview(baseMetrics, drag, dx, dy) {
    const orientation = baseMetrics.orientation;
    const wObj = baseMetrics.enabled.find(w => w.id === drag.id);
    if (!wObj || !drag.edge) return null;
    const origRect = wObj[orientation];
    const rawW = drag.edge.includes('e') ? origRect.w + Math.round(dx / baseMetrics.cellW) : origRect.w;
    const rawH = drag.edge.includes('s') ? origRect.h + Math.round(dy / baseMetrics.cellH) : origRect.h;
    const next = clampRect({x: origRect.x, y: origRect.y, w: rawW, h: rawH}, orientation, wObj.minSize);
    const items = baseMetrics.enabled.map(w => ({id: w.id, rect: w.id === drag.id ? next : w[orientation], minSize: w.minSize}));
    return packWidgets(items, orientation, {priorityId: drag.id, priorityPos: {x: next.x, y: next.y}});
}

export function resolveTargetZone(metrics, px, py) {
    return metrics.orientation === 'portrait'
        ? (px >= metrics.tray.x - 8 ? 'tray' : 'board')
        : (py >= metrics.tray.y - 8 ? 'tray' : 'board');
}

export function computeDragPreview(baseMetrics, drag, px, py) {
    const orientation = baseMetrics.orientation;
    const targetZone = resolveTargetZone(baseMetrics, px, py);
    if (targetZone === 'tray') {
        const remaining = baseMetrics.enabled.filter(w => w.id !== drag.id);
        const items = remaining.map(w => ({id: w.id, rect: w[orientation], minSize: w.minSize}));
        return {targetZone, previewRects: packWidgets(items, orientation)};
    }
    const wObj = baseMetrics.enabled.find(w => w.id === drag.id) || baseMetrics.disabled.find(w => w.id === drag.id);
    if (!wObj)
        return {targetZone, previewRects: null};
    const active = baseMetrics.enabled.some(w => w.id === drag.id) ? baseMetrics.enabled : [...baseMetrics.enabled, wObj];
    const curRect = wObj[orientation];
    const gx = drag.sourceZone === 'tray'
        ? Math.round((px - baseMetrics.ox) / baseMetrics.cellW - curRect.w / 2)
        : Math.round((drag.curX - baseMetrics.ox) / baseMetrics.cellW);
    const gy = drag.sourceZone === 'tray'
        ? Math.round((py - baseMetrics.oy) / baseMetrics.cellH - curRect.h / 2)
        : Math.round((drag.curY - baseMetrics.oy) / baseMetrics.cellH);
    const clamped = clampRect({x: gx, y: gy, w: curRect.w, h: curRect.h}, orientation, wObj.minSize);
    const items = active.map(w => ({id: w.id, rect: w[orientation], minSize: w.minSize}));
    return {
        targetZone,
        previewRects: packWidgets(items, orientation, {priorityId: drag.id, priorityPos: {x: clamped.x, y: clamped.y}}),
    };
}
