// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {MAX_MANIFEST_BYTES, isSafeRelativePath, validateManifest} from './widgetManifest.js';

export const MAX_WIDGETS = 32;
const MAX_DIR_FILES = 32;
const MAX_WALK_DEPTH = 4;
const decoder = new TextDecoder('utf-8');

export function queryInfo(path, attrs) {
    try {
        return Gio.File.new_for_path(path).query_info(attrs, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    } catch (e) {
        if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            return null;
        throw e;
    }
}

export function hasSymlinkSegment(rootDir, relPath) {
    const clean = String(relPath || '').replace(/^\/+/, '');
    if (!clean)
        return false;
    let cur = rootDir;
    for (const seg of clean.split('/')) {
        if (!seg || seg === '.')
            continue;
        if (seg === '..')
            return true;
        cur = GLib.build_filenamev([cur, seg]);
        const info = queryInfo(cur, 'standard::is-symlink');
        if (!info)
            return false;
        if (info.get_is_symlink())
            return true;
    }
    return false;
}

export function listChildren(dirPath) {
    const dir = Gio.File.new_for_path(dirPath);
    if (!dir.query_exists(null))
        return [];
    const out = [];
    const enumerator = dir.enumerate_children('standard::name,standard::type,standard::size,time::modified', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    try {
        let info;
        while ((info = enumerator.next_file(null)) !== null && out.length < MAX_WIDGETS * 2)
            out.push({name: info.get_name(), type: info.get_file_type(), size: info.get_size(), mtime: info.get_attribute_uint64('time::modified')});
    } finally {
        enumerator.close(null);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

function computeDirRev(dirPath) {
    const parts = [];
    const walk = (base, prefix, depth) => {
        if (parts.length >= MAX_DIR_FILES || depth > MAX_WALK_DEPTH)
            return;
        let items;
        try { items = listChildren(base); } catch (e) {
            console.warn(`[xeneon-edge] Unable to hash dir ${base}: ${e.message}`);
            return;
        }
        for (const item of items) {
            if (parts.length >= MAX_DIR_FILES)
                return;
            const rel = prefix ? `${prefix}/${item.name}` : item.name;
            if (item.type === Gio.FileType.DIRECTORY)
                walk(GLib.build_filenamev([base, item.name]), rel, depth + 1);
            else if (item.type === Gio.FileType.REGULAR)
                parts.push(`${rel}:${item.size}:${item.mtime}`);
        }
    };
    walk(dirPath, '', 0);
    let hash = 2166136261;
    const text = parts.join('|');
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash.toString(36);
}

function loadFileTextAsync(path, cancellable = null) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).load_contents_async(cancellable, (obj, res) => {
            try {
                const [ok, raw] = obj.load_contents_finish(res);
                if (!ok)
                    reject(new Error('Failed to load manifest.json'));
                else if (raw.length > MAX_MANIFEST_BYTES)
                    reject(new Error(`manifest.json exceeds ${MAX_MANIFEST_BYTES} bytes`));
                else
                    resolve(decoder.decode(raw));
            } catch (e) {
                reject(e);
            }
        });
    });
}

export async function loadWidgetDir(dirPath, dirName, source, existingById, cancellable = null) {
    if (existingById.has(dirName)) {
        const owner = existingById.get(dirName);
        return {ok: false, error: owner.source === 'builtin' ? `Conflicts with built-in widget "${dirName}"` : `Duplicate widget id "${dirName}"`};
    }
    const manifestPath = GLib.build_filenamev([dirPath, 'manifest.json']);
    let info;
    try {
        info = queryInfo(manifestPath, 'standard::type,standard::size');
    } catch (e) {
        return {ok: false, error: `Cannot read manifest.json: ${e.message}`};
    }
    if (!info)
        return {ok: false, error: 'Missing manifest.json'};
    if (info.get_file_type() !== Gio.FileType.REGULAR)
        return {ok: false, error: 'manifest.json must be a regular file'};
    if (info.get_size() > MAX_MANIFEST_BYTES)
        return {ok: false, error: `manifest.json exceeds ${MAX_MANIFEST_BYTES} bytes`};

    let parsed;
    try {
        parsed = JSON.parse(await loadFileTextAsync(manifestPath, cancellable));
    } catch (e) {
        return {ok: false, error: `Invalid manifest.json: ${e.message}`};
    }

    const rootPrefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
    const hasFile = rel => {
        if (!isSafeRelativePath(rel))
            return false;
        const resolved = GLib.canonicalize_filename(rel, dirPath);
        if (!resolved.startsWith(rootPrefix))
            return false;
        try {
            if (hasSymlinkSegment(dirPath, rel))
                return false;
            const fInfo = queryInfo(resolved, 'standard::type');
            return Boolean(fInfo && fInfo.get_file_type() === Gio.FileType.REGULAR);
        } catch (e) {
            console.warn(`[xeneon-edge] File check failed for ${resolved}: ${e.message}`);
            return false;
        }
    };

    const res = validateManifest(parsed, {dirName, hasFile});
    if (!res.ok)
        return res;
    return {ok: true, widget: {...res.manifest, source, dir: dirPath, rev: computeDirRev(dirPath)}};
}
