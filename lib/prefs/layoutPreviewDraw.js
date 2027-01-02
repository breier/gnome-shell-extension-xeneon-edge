// SPDX-License-Identifier: GPL-2.0-or-later
import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {rectsOverlap} from '../widgets/gridPack.js';
import {GAP, PALETTE, computePreviewMetrics, widgetColorIndex} from './layoutPreviewModel.js';
import {drawWidgetIcon, hasWidgetIcon} from './widgetIconsDraw.js';

function drawRoundedRect(cr, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    cr.newSubPath();
    cr.arc(x + w - rad, y + rad, rad, -Math.PI / 2, 0);
    cr.arc(x + w - rad, y + h - rad, rad, 0, Math.PI / 2);
    cr.arc(x + rad, y + h - rad, rad, Math.PI / 2, Math.PI);
    cr.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

function drawWidgetBox(cr, rx, ry, rw, rh, label, color, opts = {}) {
    const {alpha = 0.24, strokeAlpha = 0.95, lineWidth = 1.2, conflict = false, selected = false, radius = 6, iconId = null} = opts;
    const [r, g, b] = color;
    cr.setSourceRGBA(r, g, b, conflict ? 0.35 : alpha);
    drawRoundedRect(cr, rx, ry, rw, rh, radius);
    cr.fillPreserve();
    cr.setSourceRGBA(conflict ? 1.0 : r, conflict ? 0.35 : g, conflict ? 0.35 : b, selected ? 1.0 : strokeAlpha);
    cr.setLineWidth(conflict || selected ? 2.2 : lineWidth);
    cr.stroke();
    if (selected && !conflict) {
        cr.setSourceRGBA(1, 1, 1, 0.72);
        cr.setLineWidth(1);
        drawRoundedRect(cr, rx - 1.5, ry - 1.5, rw + 3, rh + 3, radius + 1.5);
        cr.stroke();
    }
    cr.save();
    drawRoundedRect(cr, rx + 2, ry + 1, Math.max(0, rw - 4), Math.max(0, rh - 2), Math.max(2, radius - 2));
    cr.clip();
    cr.setSourceRGBA(0.95, 0.97, 1.0, 0.95);
    cr.setFontSize(Math.max(9, Math.min(12, rh * 0.42)));
    const text = label.length > 20 ? `${label.slice(0, 19)}…` : label;
    const ext = cr.textExtents(text);
    const showIcon = iconId && hasWidgetIcon(iconId) && rw >= 32 && rh >= 14;
    if (showIcon) {
        const iconSize = Math.max(9, Math.min(12, rh * 0.44)), gap = 4;
        const startX = rx + Math.max(4, (rw - iconSize - gap - ext.width) / 2);
        drawWidgetIcon(cr, iconId, startX, ry + (rh - iconSize) / 2, iconSize);
        cr.moveTo(startX + iconSize + gap, ry + (rh + ext.height) / 2 - 1);
    } else {
        cr.moveTo(rx + Math.max(4, (rw - ext.width) / 2), ry + (rh + ext.height) / 2 - 1);
    }
    cr.showText(text);
    cr.restore();
}

function drawResizeGrip(cr, rx, ry, rw, rh, activeEdge) {
    cr.save();
    cr.setLineCap(1);
    if (activeEdge === 'e' || activeEdge === 'se') {
        cr.setSourceRGBA(1, 1, 1, 0.85); cr.setLineWidth(2.2);
        cr.moveTo(rx + rw - 1, ry + 6); cr.lineTo(rx + rw - 1, ry + Math.max(6, rh - 6)); cr.stroke();
    }
    if (activeEdge === 's' || activeEdge === 'se') {
        cr.setSourceRGBA(1, 1, 1, 0.85); cr.setLineWidth(2.2);
        cr.moveTo(rx + 6, ry + rh - 1); cr.lineTo(rx + Math.max(6, rw - 6), ry + rh - 1); cr.stroke();
    }
    cr.setSourceRGBA(1, 1, 1, activeEdge === 'se' ? 0.95 : 0.45);
    cr.setLineWidth(1.2);
    for (const off of [4, 8]) {
        cr.moveTo(rx + rw - off - 2, ry + rh - 2);
        cr.lineTo(rx + rw - 2, ry + rh - off - 2);
        cr.stroke();
    }
    cr.restore();
}

export function drawLayoutPreview(cr, width, height, {model, selectedId, hover, drag}) {
    const isMoving = Boolean(drag?.moved && drag.mode === 'move');
    const isResizing = Boolean(drag?.moved && drag.mode === 'resize');
    const previewOpts = drag?.moved
        ? {previewRects: drag.previewRects, draggedId: isMoving ? drag.id : null, targetZone: drag.targetZone}
        : {};
    const m = computePreviewMetrics(width, height, model, previewOpts);
    const {orientation, spec, enabled, cols, rows, ox, oy, drawW, drawH, cellW, cellH, tray, trayHeaderY, trayChips} = m;
    const trayActive = Boolean(isMoving && drag.sourceZone === 'board' && drag.targetZone === 'tray');

    cr.setSourceRGBA(0.08, 0.09, 0.13, 1);
    drawRoundedRect(cr, ox - 4, oy - 4, drawW + 8, drawH + 8, 8);
    cr.fill();
    cr.setSourceRGBA(1, 1, 1, 0.06);
    cr.setLineWidth(1);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            cr.rectangle(ox + c * cellW + 1, oy + r * cellH + 1, Math.max(1, cellW - 2), Math.max(1, cellH - 2));
            cr.stroke();
        }
    }
    if ((orientation === 'landscape' && cols > spec.cols) || (orientation === 'portrait' && rows > spec.rows)) {
        cr.setSourceRGBA(1, 0.81, 0.25, 0.55); cr.setDash([4, 4], 0);
        if (orientation === 'landscape') { cr.moveTo(ox + spec.cols * cellW, oy); cr.lineTo(ox + spec.cols * cellW, oy + drawH); }
        else { cr.moveTo(ox, oy + spec.rows * cellH); cr.lineTo(ox + drawW, oy + spec.rows * cellH); }
        cr.stroke(); cr.setDash([], 0);
    }

    const rectOf = w => (drag?.moved && drag.previewRects?.get(w.id)) || w[orientation];
    const overlapping = new Set();
    for (let i = 0; i < enabled.length; i++) {
        for (let j = i + 1; j < enabled.length; j++) {
            if (rectsOverlap(rectOf(enabled[i]), rectOf(enabled[j]))) {
                overlapping.add(enabled[i].id);
                overlapping.add(enabled[j].id);
            }
        }
    }

    for (const w of enabled) {
        const rect = rectOf(w), color = PALETTE[widgetColorIndex(model.widgets, w.id) % PALETTE.length];
        const rx = ox + rect.x * cellW + GAP / 2, ry = oy + rect.y * cellH + GAP / 2;
        const rw = Math.max(4, rect.w * cellW - GAP), rh = Math.max(4, rect.h * cellH - GAP);
        if (isMoving && w.id === drag.id) {
            cr.setSourceRGBA(color[0], color[1], color[2], 0.14);
            drawRoundedRect(cr, rx, ry, rw, rh, 6); cr.fillPreserve();
            cr.setSourceRGBA(color[0], color[1], color[2], 0.85); cr.setLineWidth(1.5); cr.setDash([5, 4], 0);
            cr.stroke(); cr.setDash([], 0);
            continue;
        }
        const resizingThis = isResizing && w.id === drag.id;
        const hovered = !drag && hover?.id === w.id;
        const label = resizingThis ? `${w.name} (${rect.w}×${rect.h})` : w.name;
        drawWidgetBox(cr, rx, ry, rw, rh, label, color, {
            alpha: resizingThis ? 0.44 : (hovered ? 0.34 : 0.24),
            strokeAlpha: resizingThis ? 1 : 0.95,
            lineWidth: resizingThis ? 2.2 : (hovered ? 1.8 : 1.2),
            conflict: overlapping.has(w.id),
            selected: w.id === selectedId || resizingThis,
            iconId: w.id,
        });
        if (hovered || w.id === selectedId || resizingThis) {
            const activeEdge = resizingThis ? drag.edge : (hovered ? hover.edge : null);
            drawResizeGrip(cr, rx, ry, rw, rh, activeEdge);
        }
    }

    cr.setSourceRGBA(trayActive ? 1.0 : 0.62, trayActive ? 0.62 : 0.67, trayActive ? 0.42 : 0.78, 0.95);
    cr.setFontSize(10.5);
    cr.moveTo(tray.x + 2, trayHeaderY);
    cr.showText(trayActive ? _('Drop here to disable') : _('Disabled — drag into dashboard to enable'));
    cr.setSourceRGBA(trayActive ? 0.22 : 0.09, trayActive ? 0.12 : 0.10, trayActive ? 0.12 : 0.14, 0.9);
    drawRoundedRect(cr, tray.x, tray.y, tray.w, tray.h, 8); cr.fillPreserve();
    cr.setSourceRGBA(trayActive ? 1.0 : 1, trayActive ? 0.48 : 1, trayActive ? 0.42 : 1, trayActive ? 0.85 : 0.16);
    cr.setLineWidth(trayActive ? 1.6 : 1); cr.setDash([5, 4], 0); cr.stroke(); cr.setDash([], 0);

    if (trayChips.length === 0) {
        const msg = _('All widgets enabled — drag a widget here to disable');
        cr.setSourceRGBA(0.62, 0.67, 0.78, 0.7); cr.setFontSize(10.5);
        const ext = cr.textExtents(msg);
        cr.moveTo(tray.x + Math.max(8, (tray.w - ext.width) / 2), tray.y + (tray.h + ext.height) / 2 - 1);
        cr.showText(msg);
    } else {
        for (const chip of trayChips) {
            const color = PALETTE[chip.colorIdx % PALETTE.length];
            const hovered = !drag && hover?.id === chip.widget.id;
            drawWidgetBox(cr, chip.x, chip.y, chip.w, chip.h, chip.label, color, {
                alpha: hovered ? 0.30 : 0.18,
                lineWidth: hovered ? 1.6 : 1.1,
                selected: chip.widget.id === selectedId,
                radius: 12,
                iconId: chip.widget.id,
            });
        }
    }

    if (isMoving) {
        const wObj = model.widgets.find(w => w.id === drag.id);
        if (wObj) {
            const color = PALETTE[widgetColorIndex(model.widgets, wObj.id) % PALETTE.length];
            const chip = drag.targetZone === 'tray';
            const gw = chip ? Math.min(160, Math.max(84, wObj.name.length * 7.2 + 34)) : drag.rw;
            const gh = chip ? 26 : drag.rh;
            const gx = chip ? drag.curX + (drag.rw - gw) / 2 : drag.curX + GAP / 2;
            const gy = chip ? drag.curY + (drag.rh - gh) / 2 : drag.curY + GAP / 2;
            drawWidgetBox(cr, gx, gy, gw, gh, wObj.name, color, {
                alpha: 0.45, strokeAlpha: 1, lineWidth: 2, radius: chip ? 12 : 6, iconId: wObj.id,
            });
        }
    }
}
