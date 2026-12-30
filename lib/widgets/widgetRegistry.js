// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {ID_RE, isSafeRelativePath} from './widgetManifest.js';
import {MAX_WIDGETS, hasSymlinkSegment, listChildren, loadWidgetDir, queryInfo} from './widgetScanner.js';

export {MAX_WIDGETS} from './widgetScanner.js';
export const MAX_ASSET_BYTES = 524288;
const MAX_MONITORS = 64;
const WATCH_DEBOUNCE_MS = 250;

export class WidgetRegistry {
    constructor({builtInDir, userDir = null, ensureUserDir = true}) {
        this._builtInDir = builtInDir; this._userDir = userDir; this._ensureUserDir = ensureUserDir;
        this._valid = []; this._invalid = []; this._byId = new Map(); this._monitors = [];
        this._debounceId = this._scanGen = 0;
        this._signature = '';
        this._onChange = this._scanPromise = null;
        this._scanned = false;
        this._cancellable = new Gio.Cancellable();
    }

    get userDir() { return this._userDir; }
    get valid() { return this._valid; }
    get invalid() { return this._invalid; }
    get isReady() { return this._scanned; }
    ensureReady() { return this._scanned ? Promise.resolve() : (this._scanPromise || this.scan()); }

    scan() {
        const gen = ++this._scanGen;
        const promise = this._runScan(gen);
        this._scanPromise = promise;
        return promise;
    }

    async _runScan(gen) {
        if (this._ensureUserDir && this._userDir)
            GLib.mkdir_with_parents(this._userDir, 0o755);
        const valid = [];
        const invalid = [];
        const byId = new Map();
        let scanned = 0;
        const scanRoot = async (rootDir, source) => {
            if (!rootDir) return;
            let entries;
            try { entries = listChildren(rootDir); } catch (e) {
                console.warn(`[xeneon-edge] Unable to scan widgets dir ${rootDir}: ${e.message}`);
                return;
            }
            for (const entry of entries) {
                if (scanned >= MAX_WIDGETS || this._cancellable.is_cancelled()) break;
                if (entry.type !== Gio.FileType.DIRECTORY) continue;
                scanned++;
                const dirPath = GLib.build_filenamev([rootDir, entry.name]);
                const result = await loadWidgetDir(dirPath, entry.name, source, byId, this._cancellable);
                if (result.ok) {
                    valid.push(result.widget);
                    byId.set(result.widget.id, result.widget);
                } else {
                    invalid.push({id: entry.name, dir: dirPath, source, error: result.error});
                }
            }
        };
        await scanRoot(this._builtInDir, 'builtin');
        await scanRoot(this._userDir, 'user');
        if (gen !== this._scanGen || this._cancellable.is_cancelled())
            return this._signature;
        this._valid = valid;
        this._invalid = invalid;
        this._byId = byId;
        this._scanned = true;
        this._signature = JSON.stringify({v: valid.map(w => [w.id, w.rev, w.source]), i: invalid.map(w => [w.id, w.error])});
        return this._signature;
    }

    resolveAssetPath(widgetId, relPath) {
        if (!ID_RE.test(widgetId))
            return {error: 404};
        const widget = this._byId.get(widgetId);
        if (!widget)
            return {error: 404};
        if (!isSafeRelativePath(relPath))
            return {error: 403};
        const rootPrefix = widget.dir.endsWith('/') ? widget.dir : `${widget.dir}/`;
        const resolved = GLib.canonicalize_filename(relPath, widget.dir);
        if (!resolved.startsWith(rootPrefix))
            return {error: 403};
        let info;
        try {
            if (hasSymlinkSegment(widget.dir, relPath))
                return {error: 403};
            info = queryInfo(resolved, 'standard::type,standard::size');
        } catch (e) {
            console.warn(`[xeneon-edge] Asset stat failed for ${resolved}: ${e.message}`);
            return {error: 403};
        }
        if (!info)
            return {error: 404};
        if (info.get_file_type() !== Gio.FileType.REGULAR)
            return {error: widget.source === 'user' ? 403 : 404};
        if (info.get_size() > MAX_ASSET_BYTES)
            return {error: 413};
        return {path: resolved};
    }

    async refresh() {
        const sig = await this.scan();
        if (this._onChange && !this._cancellable.is_cancelled())
            this._refreshMonitors();
        return sig;
    }

    startWatching(onChange) {
        this.stopWatching();
        this._onChange = onChange;
        this._attachMonitors();
    }

    stopWatching() {
        if (this._debounceId) {
            GLib.Source.remove(this._debounceId);
            this._debounceId = 0;
        }
        for (const {monitor, sigId} of this._monitors) {
            monitor.disconnect(sigId);
            monitor.cancel();
        }
        this._monitors = [];
    }

    destroy() {
        this._cancellable.cancel();
        this.stopWatching();
        this._onChange = null;
    }

    _attachMonitors() {
        const roots = [this._builtInDir, this._userDir].filter(Boolean);
        const dirs = [];
        for (const root of roots) {
            dirs.push(root);
            try {
                for (const item of listChildren(root)) {
                    if (item.type === Gio.FileType.DIRECTORY)
                        dirs.push(GLib.build_filenamev([root, item.name]));
                }
            } catch (e) {
                console.warn(`[xeneon-edge] Unable to enumerate widgets dir ${root} for watching: ${e.message}`);
            }
        }
        for (const dirPath of dirs.slice(0, MAX_MONITORS)) {
            try {
                const monitor = Gio.File.new_for_path(dirPath).monitor_directory(Gio.FileMonitorFlags.NONE, null);
                const sigId = monitor.connect('changed', () => this._scheduleRescan());
                this._monitors.push({monitor, sigId});
            } catch (e) {
                console.warn(`[xeneon-edge] Failed to watch ${dirPath}: ${e.message}`);
            }
        }
    }

    _scheduleRescan() {
        if (this._debounceId)
            GLib.Source.remove(this._debounceId);
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WATCH_DEBOUNCE_MS, () => {
            this._debounceId = 0;
            const prevSig = this._signature;
            this.scan().then(nextSig => {
                if (this._cancellable.is_cancelled())
                    return;
                this._refreshMonitors();
                if (nextSig !== prevSig)
                    this._onChange?.();
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    _refreshMonitors() {
        for (const {monitor, sigId} of this._monitors) {
            monitor.disconnect(sigId);
            monitor.cancel();
        }
        this._monitors = [];
        this._attachMonitors();
    }
}
