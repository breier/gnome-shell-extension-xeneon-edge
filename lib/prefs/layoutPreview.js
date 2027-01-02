// SPDX-License-Identifier: GPL-2.0-or-later
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';

import {drawLayoutPreview} from './layoutPreviewDraw.js';
import {
    DRAG_THRESHOLD,
    computeDragPreview,
    computePreviewMetrics,
    computeResizePreview,
    hitPreview,
    preferredPreviewHeight,
} from './layoutPreviewModel.js';

function cursorForEdge(edge) {
    if (edge === 'se') return 'nwse-resize';
    if (edge === 'e') return 'ew-resize';
    if (edge === 's') return 'ns-resize';
    return 'grab';
}

export function createLayoutPreview({onSelect = null, onReorder = null, onEnableDrop = null, onDisableDrop = null} = {}) {
    let model = {orientation: 'landscape', widgets: []};
    let selectedId = null, hover = null, drag = null, pendingDeselect = false;

    const area = new Gtk.DrawingArea({hexpand: true, content_height: 210});
    const setCursorName = name => area.set_cursor(name ? Gdk.Cursor.new_from_name(name, null) : null);

    const motion = new Gtk.EventControllerMotion();
    motion.connect('motion', (_c, x, y) => {
        if (drag) return;
        const m = computePreviewMetrics(area.get_width(), area.get_height(), model);
        const hit = hitPreview(m, x, y);
        const next = hit ? {id: hit.widget.id, edge: hit.edge} : null;
        if (next?.id !== hover?.id || next?.edge !== hover?.edge) {
            hover = next;
            setCursorName(hover ? cursorForEdge(hover.edge) : null);
            area.queue_draw();
        }
    });
    motion.connect('leave', () => {
        if (!drag && hover !== null) {
            hover = null;
            setCursorName(null);
            area.queue_draw();
        }
    });
    area.add_controller(motion);

    const gesture = new Gtk.GestureDrag({button: 1});
    gesture.connect('drag-begin', (_g, startX, startY) => {
        const m = computePreviewMetrics(area.get_width(), area.get_height(), model);
        const hit = hitPreview(m, startX, startY);
        if (!hit) { pendingDeselect = true; return; }
        pendingDeselect = false;
        drag = {
            id: hit.widget.id, mode: hit.edge ? 'resize' : 'move', edge: hit.edge,
            sourceZone: hit.zone, targetZone: hit.zone, moved: false,
            startX, startY, offX: startX - hit.rx, offY: startY - hit.ry,
            curX: hit.rx, curY: hit.ry, rw: hit.rw, rh: hit.rh, baseMetrics: m, previewRects: null,
        };
    });
    gesture.connect('drag-update', (_g, dx, dy) => {
        if (!drag) return;
        if (!drag.moved) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            drag.moved = true;
            setCursorName(drag.mode === 'resize' ? cursorForEdge(drag.edge) : 'grabbing');
        }
        if (drag.mode === 'resize') {
            drag.previewRects = computeResizePreview(drag.baseMetrics, drag, dx, dy);
            area.queue_draw();
            return;
        }
        const px = drag.startX + dx, py = drag.startY + dy;
        drag.curX = px - drag.offX;
        drag.curY = py - drag.offY;
        const next = computeDragPreview(drag.baseMetrics, drag, px, py);
        drag.targetZone = next.targetZone;
        drag.previewRects = next.previewRects;
        area.queue_draw();
    });

    const hasRectChanges = (orient, rects) => model.widgets.some(w => {
        if (!w.enabled) return false;
        const next = rects.get(w.id), prev = w[orient];
        return next && (next.x !== prev.x || next.y !== prev.y || next.w !== prev.w || next.h !== prev.h);
    });

    const finishDrag = commit => {
        if (!drag) {
            if (commit && pendingDeselect) onSelect?.(null);
            pendingDeselect = false;
            return;
        }
        const done = drag;
        drag = null;
        setCursorName(hover ? cursorForEdge(hover.edge) : null);
        if (!done.moved) {
            if (commit) onSelect?.(done.id);
            area.queue_draw();
            return;
        }
        if (commit && done.previewRects) {
            const orient = model.orientation === 'portrait' ? 'portrait' : 'landscape';
            onSelect?.(done.id);
            if (done.mode === 'resize' || (done.sourceZone === 'board' && done.targetZone === 'board')) {
                if (hasRectChanges(orient, done.previewRects)) onReorder?.(orient, done.previewRects);
            } else if (done.sourceZone === 'tray' && done.targetZone === 'board') {
                onEnableDrop?.(done.id, orient, done.previewRects);
            } else if (done.sourceZone === 'board' && done.targetZone === 'tray') {
                onDisableDrop?.(done.id, orient, done.previewRects);
            }
        }
        area.queue_draw();
    };
    gesture.connect('drag-end', () => finishDrag(true));
    gesture.connect('cancel', () => finishDrag(false));
    area.add_controller(gesture);

    area.set_draw_func((_w, cr, width, height) => drawLayoutPreview(cr, width, height, {model, selectedId, hover, drag}));

    return {
        widget: area,
        setModel(nextModel) {
            model = nextModel;
            area.content_height = preferredPreviewHeight(area.get_width() || 600, nextModel);
            area.queue_draw();
        },
        setSelected(id) {
            selectedId = id || null;
            area.queue_draw();
        },
    };
}
