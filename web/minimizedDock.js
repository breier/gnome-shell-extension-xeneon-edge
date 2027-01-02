// SPDX-License-Identifier: GPL-2.0-or-later
import {widgetIconSvg} from './widgetIcons.js';

const MIN_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg>';

function setPillLabel(btn, id, name) {
    btn.setAttribute('aria-label', `Expand ${name}`);
    btn.title = name;
    const svg = widgetIconSvg(id, 18);
    if (svg) {
        if (!btn.querySelector('svg')) btn.innerHTML = svg;
    } else {
        btn.textContent = (name || id).slice(0, 2).toUpperCase();
    }
}

export function createMinimizeButton(spec, onClick, signal) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'panel-min-btn';
    btn.dataset.noScroll = '';
    btn.setAttribute('aria-label', `Minimize ${spec.name || spec.id}`);
    btn.title = 'Minimize';
    btn.innerHTML = MIN_ICON;
    btn.hidden = true;
    btn.addEventListener('click', () => onClick(btn), {signal});
    return btn;
}

export function createMinimizedDock({gridEl, onExpand}) {
    const pills = new Map();
    const onClick = ev => {
        const btn = ev.target.closest('button[data-widget-pill]');
        if (btn) onExpand(btn.dataset.widgetPill, btn);
    };
    gridEl.addEventListener('click', onClick);

    return {
        sync(items) {
            const list = items || [];
            const activeIds = new Set(list.map(i => i.id));
            for (const [id, rec] of Array.from(pills.entries())) {
                if (!activeIds.has(id)) {
                    rec.btn.remove();
                    pills.delete(id);
                }
            }
            for (const item of list) {
                let rec = pills.get(item.id);
                if (!rec) {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'minimized-pill';
                    btn.dataset.widgetPill = item.id;
                    btn.dataset.noScroll = '';
                    setPillLabel(btn, item.id, item.name);
                    gridEl.appendChild(btn);
                    rec = {btn, name: item.name};
                    pills.set(item.id, rec);
                } else if (rec.name !== item.name) {
                    rec.name = item.name;
                    setPillLabel(rec.btn, item.id, item.name);
                }
                rec.btn.style.gridColumn = `${item.x + 1} / span 1`;
                rec.btn.style.gridRow = `${item.y + 1} / span 1`;
                rec.btn.style.setProperty('--pill-dx', String(item.dx || 0));
                rec.btn.style.setProperty('--pill-dy', String(item.dy || 0));
                if (item.x === 0) rec.btn.style.setProperty('--pill-ox', 'calc(-1 * var(--grid-pad))');
                else rec.btn.style.removeProperty('--pill-ox');
                if (item.y === 0) rec.btn.style.setProperty('--pill-oy', 'calc(-1 * var(--grid-pad))');
                else rec.btn.style.removeProperty('--pill-oy');
            }
        },
        entries() {
            return Array.from(pills.entries(), ([id, rec]) => [id, rec.btn]);
        },
        getButton(id) {
            return pills.get(id)?.btn || null;
        },
        destroy() {
            gridEl.removeEventListener('click', onClick);
            for (const rec of pills.values()) rec.btn.remove();
            pills.clear();
        },
    };
}
