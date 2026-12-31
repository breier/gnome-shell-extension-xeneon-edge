// SPDX-License-Identifier: GPL-2.0-or-later
const DEFAULT_GRID = {landscape: {cols: 24, rows: 8}, portrait: {cols: 4, rows: 16}};

function applyPlacement(el, rect) {
    el.style.gridColumn = `${rect.x + 1} / span ${rect.w}`;
    el.style.gridRow = `${rect.y + 1} / span ${rect.h}`;
}

export class WidgetHost {
    constructor(gridEl, bus, initialConfig) {
        this._grid = gridEl;
        this._bus = bus;
        this._config = initialConfig;
        this._mounted = new Map();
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
            if (!spec || spec.rev !== entry.rev)
                this._unmount(id);
        }

        const orientation = this._orientation();
        this._updateGridBounds(enabled, orientation);

        for (const spec of enabled) {
            const existing = this._mounted.get(spec.id);
            if (!existing) {
                this._mount(spec, nextConfig, orientation);
                continue;
            }
            applyPlacement(existing.el, spec[orientation] || spec.landscape);
            existing.spec = spec;
            const settingsJson = JSON.stringify(spec.settings || {});
            if (settingsJson !== existing.settingsJson) {
                existing.settingsJson = settingsJson;
                for (const fn of existing.settingsListeners)
                    this._safeCall(spec.id, () => fn({...spec.settings}));
            }
            for (const fn of existing.configListeners)
                this._safeCall(spec.id, () => fn(nextConfig));
        }
    }

    destroy() {
        this._portraitQuery.removeEventListener('change', this._onOrientationChange);
        for (const id of Array.from(this._mounted.keys()))
            this._unmount(id);
    }

    _orientation() {
        return this._portraitQuery.matches ? 'portrait' : 'landscape';
    }

    _updateGridBounds(enabled, orientation) {
        const minCols = this._config.grid?.[orientation]?.cols ?? DEFAULT_GRID[orientation].cols;
        const minRows = this._config.grid?.[orientation]?.rows ?? DEFAULT_GRID[orientation].rows;
        const maxRight = enabled.reduce((m, w) => { const r = w[orientation] || w.landscape; return Math.max(m, (r?.x || 0) + (r?.w || 1)); }, minCols);
        const maxBottom = enabled.reduce((m, w) => { const r = w[orientation] || w.landscape; return Math.max(m, (r?.y || 0) + (r?.h || 1)); }, minRows);
        this._grid.style.setProperty('--grid-cols', String(Math.max(minCols, maxRight)));
        this._grid.style.setProperty('--grid-rows', String(Math.max(minRows, maxBottom)));
    }

    _applyLayout() {
        const orientation = this._orientation();
        const enabled = (this._config.widgets || []).filter(w => w.enabled);
        this._updateGridBounds(enabled, orientation);
        for (const entry of this._mounted.values()) {
            const rect = entry.spec[orientation] || entry.spec.landscape;
            if (rect)
                applyPlacement(entry.el, rect);
        }
    }

    _safeCall(id, fn) {
        try {
            fn();
        } catch (err) {
            console.warn(`[widget:${id}] callback failed: ${err.message}`);
        }
    }

    _renderError(el, id, message) {
        el.replaceChildren();
        const heading = document.createElement('h2');
        heading.textContent = id;
        const body = document.createElement('div');
        body.className = 'widget-error';
        body.textContent = message;
        el.append(heading, body);
    }

    _mount(spec, config, orientation) {
        const panel = document.createElement('section');
        panel.className = 'panel';
        panel.id = `w-${spec.id}`;
        panel.dataset.widget = spec.id;
        applyPlacement(panel, spec[orientation] || spec.landscape);
        this._grid.appendChild(panel);

        let styleLink = null;
        if (spec.style) {
            styleLink = document.createElement('link');
            styleLink.rel = 'stylesheet';
            styleLink.dataset.widgetStyle = spec.id;
            styleLink.href = `/widgets/${encodeURIComponent(spec.id)}/${spec.style}?rev=${encodeURIComponent(spec.rev)}`;
            document.head.appendChild(styleLink);
        }

        const abort = new AbortController();
        const unsubs = [];
        const settingsListeners = new Set();
        const configListeners = new Set();
        const scopedBus = {
            on: (type, fn) => {
                if (!entry.active) return () => {};
                const off = this._bus.on(type, fn);
                unsubs.push(off);
                return off;
            },
            send: obj => { if (entry.active) this._bus.send(obj); },
        };
        const entry = {
            id: spec.id,
            rev: spec.rev,
            spec,
            el: panel,
            styleLink,
            abort,
            unsubs,
            settingsListeners,
            configListeners,
            settingsJson: JSON.stringify(spec.settings || {}),
            cleanup: null,
            active: true,
        };
        this._mounted.set(spec.id, entry);

        const ctx = {
            id: spec.id,
            config,
            settings: {...(spec.settings || {})},
            bus: scopedBus,
            signal: abort.signal,
            assetUrl: rel => `/widgets/${encodeURIComponent(spec.id)}/${String(rel).replace(/^\/+/, '')}?rev=${encodeURIComponent(spec.rev)}`,
            onSettings: fn => { if (!entry.active) return () => {}; settingsListeners.add(fn); return () => settingsListeners.delete(fn); },
            onConfig: fn => { if (!entry.active) return () => {}; configListeners.add(fn); return () => configListeners.delete(fn); },
        };

        const moduleUrl = `/widgets/${encodeURIComponent(spec.id)}/${spec.entry}?rev=${encodeURIComponent(spec.rev)}`;
        import(moduleUrl).then(async mod => {
            if (!entry.active || this._mounted.get(spec.id) !== entry)
                return;
            if (typeof mod.mount !== 'function')
                throw new Error(`Widget "${spec.id}" must export mount(el, ctx)`);
            const cleanup = await mod.mount(panel, ctx);
            if (!entry.active || this._mounted.get(spec.id) !== entry) {
                for (const off of entry.unsubs.splice(0))
                    this._safeCall(spec.id, off);
                if (typeof cleanup === 'function')
                    this._safeCall(spec.id, cleanup);
                return;
            }
            if (typeof cleanup === 'function')
                entry.cleanup = cleanup;
        }).catch(err => {
            if (!entry.active || this._mounted.get(spec.id) !== entry)
                return;
            console.warn(`[widget:${spec.id}] failed to load: ${err.message}`);
            this._renderError(panel, spec.name || spec.id, `Widget error: ${err.message}`);
        });
    }

    _unmount(id) {
        const entry = this._mounted.get(id);
        if (!entry)
            return;
        entry.active = false;
        this._mounted.delete(id);
        entry.abort.abort();
        for (const off of entry.unsubs)
            this._safeCall(id, off);
        if (typeof entry.cleanup === 'function')
            this._safeCall(id, entry.cleanup);
        entry.settingsListeners.clear();
        entry.configListeners.clear();
        entry.styleLink?.remove();
        entry.el.remove();
    }
}
