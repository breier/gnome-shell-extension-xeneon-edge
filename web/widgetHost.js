// SPDX-License-Identifier: GPL-2.0-or-later
import {computeMinimizedAnchors, packWidgets} from './gridPack.js';
import {createGridTransition} from './gridTransition.js';
import {createMinimizeButton, createMinimizedDock} from './minimizedDock.js';
import {widgetIconSvg} from './widgetIcons.js';

const DEFAULT_GRID = {landscape: {cols: 24, rows: 8}, portrait: {cols: 4, rows: 16}};

function applyPlacement(el, rect) {
    el.style.gridColumn = `${rect.x + 1} / span ${rect.w}`;
    el.style.gridRow = `${rect.y + 1} / span ${rect.h}`;
}

export class WidgetHost {
    constructor(gridEl, bus, initialConfig, onLayoutChanged = null) {
        this._grid = gridEl; this._bus = bus; this._config = initialConfig; this._onLayoutChanged = onLayoutChanged;
        this._mounted = new Map();
        this._dock = createMinimizedDock({gridEl, onExpand: (id, btn) => this._setUserExpanded(id, true, btn)});
        this._transition = createGridTransition();
        this._hasLaidOut = false;
        this._portraitQuery = window.matchMedia('(orientation: portrait)');
        this._onOrientationChange = () => this._applyLayout();
        this._portraitQuery.addEventListener('change', this._onOrientationChange);
    }

    reconcile(nextConfig) {
        this._config = nextConfig;
        const enabled = (nextConfig.widgets || []).filter(w => w.enabled);
        const enabledById = new Map(enabled.map(w => [w.id, w]));

        for (const [id, entry] of Array.from(this._mounted.entries())) {
            const spec = enabledById.get(id);
            if (!spec || spec.rev !== entry.rev) this._unmount(id);
        }

        const orientation = this._orientation();
        for (const spec of enabled) {
            const existing = this._mounted.get(spec.id);
            if (!existing) { this._mount(spec, nextConfig, orientation); continue; }
            const prevMin = Boolean(existing.spec.settings?.minimizeWhenUnavailable);
            const nextMin = Boolean(spec.settings?.minimizeWhenUnavailable);
            if (!prevMin && nextMin) existing.userExpanded = false;
            existing.spec = spec;
            const settingsJson = JSON.stringify(spec.settings || {});
            if (settingsJson !== existing.settingsJson) {
                existing.settingsJson = settingsJson;
                for (const fn of existing.settingsListeners) this._safeCall(spec.id, () => fn({...spec.settings}));
            }
            for (const fn of existing.configListeners) this._safeCall(spec.id, () => fn(nextConfig));
        }
        this._applyLayout();
    }

    destroy() {
        this._portraitQuery.removeEventListener('change', this._onOrientationChange);
        this._transition.destroy();
        this._dock.destroy();
        for (const id of Array.from(this._mounted.keys())) this._unmount(id);
    }

    _orientation() { return this._portraitQuery.matches ? 'portrait' : 'landscape'; }

    _setUserExpanded(id, expanded, triggerEl) {
        const entry = this._mounted.get(id);
        if (!entry) return;
        entry.userExpanded = expanded;
        const focusTarget = triggerEl && document.activeElement === triggerEl
            ? {type: expanded ? 'panel' : 'pill', id} : null;
        this._applyLayout({animate: true, morphIds: [id], focusTarget});
    }

    _setAvailable(id, entry, isAvail) {
        if (!entry.active || this._mounted.get(id) !== entry || entry.available === isAvail) return;
        const wasUnavailable = !entry.available;
        entry.available = isAvail;
        if (wasUnavailable && isAvail) entry.userExpanded = false;
        if (!entry.spec.settings?.minimizeWhenUnavailable) return;
        const animate = this._hasLaidOut && (performance.now() - entry.mountedAt) > 400;
        this._applyLayout({animate, morphIds: [id]});
    }

    _updateGridBounds(rects, orientation) {
        const minCols = this._config.grid?.[orientation]?.cols ?? DEFAULT_GRID[orientation].cols;
        const minRows = this._config.grid?.[orientation]?.rows ?? DEFAULT_GRID[orientation].rows;
        const cols = Math.max(minCols, rects.reduce((m, r) => Math.max(m, (r?.x || 0) + (r?.w || 1)), minCols));
        const rows = Math.max(minRows, rects.reduce((m, r) => Math.max(m, (r?.y || 0) + (r?.h || 1)), minRows));
        this._grid.style.setProperty('--grid-cols', String(cols));
        this._grid.style.setProperty('--grid-rows', String(rows));
        return {cols, rows};
    }

    _applyLayout(opts = {}) {
        this._transition.run({mounted: this._mounted, dock: this._dock, apply: () => this._commitLayout(), ...opts});
    }

    _commitLayout() {
        const orientation = this._orientation();
        const visible = [], minimized = [];
        for (const entry of this._mounted.values()) {
            const canMin = Boolean(entry.spec.settings?.minimizeWhenUnavailable) && !entry.available;
            const isMin = canMin && !entry.userExpanded;
            entry.el.classList.toggle('is-minimized', isMin);
            entry.el.classList.toggle('has-min-btn', canMin && entry.userExpanded);
            entry.minBtn.hidden = !(canMin && entry.userExpanded);
            if (isMin) minimized.push(entry);
            else visible.push(entry);
        }
        const toItem = e => ({id: e.id, rect: e.spec[orientation] || e.spec.landscape, minSize: e.spec.minSize});
        const visibleItems = visible.map(toItem);
        const packed = packWidgets(visibleItems, orientation, this._config.grid);
        const rects = [];
        for (const entry of visible) {
            const rect = packed.get(entry.id) || entry.spec[orientation] || entry.spec.landscape;
            if (rect) { applyPlacement(entry.el, rect); rects.push(rect); }
        }
        const {cols, rows} = this._updateGridBounds(rects, orientation);
        const anchors = computeMinimizedAnchors({
            visibleItems, minimizedItems: minimized.map(toItem), orientation,
            gridSpec: this._config.grid, gridCols: cols, gridRows: rows,
        });
        this._dock.sync(anchors.map(a => ({...a, name: this._mounted.get(a.id)?.spec.name || a.id})));
        this._hasLaidOut = true;
        this._onLayoutChanged?.();
    }

    _safeCall(id, fn) {
        try { fn(); } catch (err) { console.warn(`[widget:${id}] callback failed: ${err.message}`); }
    }

    _renderError(el, id, message) {
        el.replaceChildren();
        const heading = document.createElement('h2'); heading.textContent = id;
        const body = document.createElement('div'); body.className = 'widget-error'; body.textContent = message;
        el.append(heading, body);
    }

    _mount(spec, config, orientation) {
        const abort = new AbortController();
        const panel = document.createElement('section');
        panel.className = 'panel'; panel.id = `w-${spec.id}`; panel.dataset.widget = spec.id;
        applyPlacement(panel, spec[orientation] || spec.landscape);
        const minBtn = createMinimizeButton(spec, btn => this._setUserExpanded(spec.id, false, btn), abort.signal);
        panel.appendChild(minBtn);
        this._grid.appendChild(panel);

        let styleLink = null;
        if (spec.style) {
            styleLink = document.createElement('link');
            styleLink.rel = 'stylesheet'; styleLink.dataset.widgetStyle = spec.id;
            styleLink.href = `/widgets/${encodeURIComponent(spec.id)}/${spec.style}?rev=${encodeURIComponent(spec.rev)}`;
            document.head.appendChild(styleLink);
        }

        const unsubs = [], settingsListeners = new Set(), configListeners = new Set();
        const entry = {
            id: spec.id, rev: spec.rev, spec, el: panel, minBtn, styleLink, abort, unsubs,
            settingsListeners, configListeners, settingsJson: JSON.stringify(spec.settings || {}),
            cleanup: null, active: true, available: true, userExpanded: false, mountedAt: performance.now(),
        };
        const scopedBus = {
            on: (type, fn) => { if (!entry.active) return () => {}; const off = this._bus.on(type, fn); unsubs.push(off); return off; },
            send: obj => { if (entry.active) this._bus.send(obj); },
        };
        this._mounted.set(spec.id, entry);

        const ctx = {
            id: spec.id, config, settings: {...(spec.settings || {})}, bus: scopedBus, signal: abort.signal,
            iconSvg: size => widgetIconSvg(spec.id, size),
            assetUrl: rel => `/widgets/${encodeURIComponent(spec.id)}/${String(rel).replace(/^\/+/, '')}?rev=${encodeURIComponent(spec.rev)}`,
            setAvailable: isAvail => this._setAvailable(spec.id, entry, Boolean(isAvail)),
            onSettings: fn => { if (!entry.active) return () => {}; settingsListeners.add(fn); return () => settingsListeners.delete(fn); },
            onConfig: fn => { if (!entry.active) return () => {}; configListeners.add(fn); return () => configListeners.delete(fn); },
        };

        const moduleUrl = `/widgets/${encodeURIComponent(spec.id)}/${spec.entry}?rev=${encodeURIComponent(spec.rev)}`;
        import(moduleUrl).then(async mod => {
            if (!entry.active || this._mounted.get(spec.id) !== entry) return;
            if (typeof mod.mount !== 'function') throw new Error(`Widget "${spec.id}" must export mount(el, ctx)`);
            const cleanup = await mod.mount(panel, ctx);
            if (!entry.active || this._mounted.get(spec.id) !== entry) {
                for (const off of entry.unsubs.splice(0)) this._safeCall(spec.id, off);
                if (typeof cleanup === 'function') this._safeCall(spec.id, cleanup);
                return;
            }
            if (typeof cleanup === 'function') entry.cleanup = cleanup;
            if (!panel.contains(minBtn)) panel.appendChild(minBtn);
        }).catch(err => {
            if (!entry.active || this._mounted.get(spec.id) !== entry) return;
            console.warn(`[widget:${spec.id}] failed to load: ${err.message}`);
            this._renderError(panel, spec.name || spec.id, `Widget error: ${err.message}`);
            panel.appendChild(minBtn);
        });
    }

    _unmount(id) {
        const entry = this._mounted.get(id);
        if (!entry) return;
        entry.active = false; this._mounted.delete(id); entry.abort.abort();
        for (const off of entry.unsubs) this._safeCall(id, off);
        if (typeof entry.cleanup === 'function') this._safeCall(id, entry.cleanup);
        entry.settingsListeners.clear(); entry.configListeners.clear();
        entry.styleLink?.remove(); entry.el.remove();
    }
}
