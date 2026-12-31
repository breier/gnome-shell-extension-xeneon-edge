// SPDX-License-Identifier: GPL-2.0-or-later
import Gtk from 'gi://Gtk';

import {rectsOverlap} from '../widgets/widgetLayout.js';
import {GRID_SPEC} from '../widgets/widgetManifest.js';

const PALETTE = [
    [0.31, 0.82, 0.77],
    [1.0, 0.81, 0.25],
    [0.36, 0.85, 0.54],
    [0.45, 0.65, 1.0],
    [0.95, 0.55, 0.42],
    [0.75, 0.58, 0.98],
];

function drawRoundedRect(cr, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    cr.newSubPath();
    cr.arc(x + w - rad, y + rad, rad, -Math.PI / 2, 0);
    cr.arc(x + w - rad, y + h - rad, rad, 0, Math.PI / 2);
    cr.arc(x + rad, y + h - rad, rad, Math.PI / 2, Math.PI);
    cr.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

export function createLayoutPreview() {
    let model = {orientation: 'landscape', widgets: []};

    const area = new Gtk.DrawingArea({
        hexpand: true,
        content_height: 180,
    });

    area.set_draw_func((_widget, cr, width, height) => {
        const orientation = model.orientation === 'portrait' ? 'portrait' : 'landscape';
        const spec = GRID_SPEC[orientation];
        const enabled = model.widgets.filter(w => w.enabled);
        const cols = Math.max(
            spec.cols,
            enabled.reduce((m, w) => Math.max(m, (w[orientation]?.x || 0) + (w[orientation]?.w || 1)), spec.cols)
        );
        const rows = Math.max(
            spec.rows,
            enabled.reduce((m, w) => Math.max(m, (w[orientation]?.y || 0) + (w[orientation]?.h || 1)), spec.rows)
        );
        const pad = 8;
        const gap = 3;
        const availW = Math.max(10, width - pad * 2);
        const availH = Math.max(10, height - pad * 2);

        let drawW = availW;
        let drawH = availH;
        if (orientation === 'portrait') {
            drawW = Math.min(availW, availH * 0.62);
        } else {
            drawH = Math.min(availH, availW * (cols > spec.cols ? 0.24 : 0.34));
        }
        const ox = pad + (availW - drawW) / 2;
        const oy = pad + (availH - drawH) / 2;
        const cellW = drawW / cols;
        const cellH = drawH / rows;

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
        if (orientation === 'landscape' && cols > spec.cols) {
            const bx = ox + spec.cols * cellW;
            cr.setSourceRGBA(1, 0.81, 0.25, 0.55);
            cr.setDash([4, 4], 0);
            cr.moveTo(bx, oy);
            cr.lineTo(bx, oy + drawH);
            cr.stroke();
            cr.setDash([], 0);
        } else if (orientation === 'portrait' && rows > spec.rows) {
            const by = oy + spec.rows * cellH;
            cr.setSourceRGBA(1, 0.81, 0.25, 0.55);
            cr.setDash([4, 4], 0);
            cr.moveTo(ox, by);
            cr.lineTo(ox + drawW, by);
            cr.stroke();
            cr.setDash([], 0);
        }

        const overlapping = new Set();
        for (let i = 0; i < enabled.length; i++) {
            for (let j = i + 1; j < enabled.length; j++) {
                if (rectsOverlap(enabled[i][orientation], enabled[j][orientation])) {
                    overlapping.add(enabled[i].id);
                    overlapping.add(enabled[j].id);
                }
            }
        }

        enabled.forEach((w, idx) => {
            const rect = w[orientation];
            const rx = ox + rect.x * cellW + gap / 2;
            const ry = oy + rect.y * cellH + gap / 2;
            const rw = Math.max(4, rect.w * cellW - gap);
            const rh = Math.max(4, rect.h * cellH - gap);
            const [crR, crG, crB] = PALETTE[idx % PALETTE.length];
            const conflict = overlapping.has(w.id);

            cr.setSourceRGBA(crR, crG, crB, conflict ? 0.35 : 0.24);
            drawRoundedRect(cr, rx, ry, rw, rh, 6);
            cr.fillPreserve();
            cr.setSourceRGBA(conflict ? 1.0 : crR, conflict ? 0.35 : crG, conflict ? 0.35 : crB, 0.95);
            cr.setLineWidth(conflict ? 2 : 1.2);
            cr.stroke();

            cr.save();
            drawRoundedRect(cr, rx + 2, ry + 1, Math.max(0, rw - 4), Math.max(0, rh - 2), 4);
            cr.clip();
            cr.setSourceRGBA(0.95, 0.97, 1.0, 0.95);
            cr.setFontSize(Math.max(9, Math.min(12, rh * 0.42)));
            const label = w.name.length > 16 ? `${w.name.slice(0, 15)}…` : w.name;
            const ext = cr.textExtents(label);
            cr.moveTo(rx + Math.max(4, (rw - ext.width) / 2), ry + (rh + ext.height) / 2 - 1);
            cr.showText(label);
            cr.restore();
        });
    });

    return {
        widget: area,
        setModel(nextModel) {
            model = nextModel;
            area.content_height = nextModel.orientation === 'portrait' ? 240 : 150;
            area.queue_draw();
        },
    };
}
