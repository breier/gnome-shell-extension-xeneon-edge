// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MAX_DIR_ENTRIES = 128;
const MAX_SYSFS_BYTES = 4096;
const decoder = new TextDecoder('utf-8');

export function readTextSync(path) {
    try {
        const file = Gio.File.new_for_path(path);
        const [ok, bytes] = file.load_contents(null);
        if (!ok || bytes.length > MAX_SYSFS_BYTES)
            return null;
        return decoder.decode(bytes).trim();
    } catch (e) {
        if (
            !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) &&
            !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.INVALID_ARGUMENT) &&
            !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED) &&
            !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.IO_ERROR)
        )
            console.warn(`[xeneon-edge] Failed reading ${path}: ${e.message}`);
        return null;
    }
}

export function readTextAsync(path, cancellable) {
    return new Promise(resolve => {
        const file = Gio.File.new_for_path(path);
        file.load_contents_async(cancellable, (obj, res) => {
            try {
                const [ok, bytes] = obj.load_contents_finish(res);
                resolve(ok && bytes.length <= MAX_SYSFS_BYTES ? decoder.decode(bytes).trim() : null);
            } catch (e) {
                if (
                    !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) &&
                    !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) &&
                    !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.INVALID_ARGUMENT) &&
                    !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED) &&
                    !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.IO_ERROR)
                )
                    console.warn(`[xeneon-edge] Failed reading ${path}: ${e.message}`);
                resolve(null);
            }
        });
    });
}

export async function readNumberAsync(path, cancellable) {
    const text = await readTextAsync(path, cancellable);
    if (text === null || text === '')
        return null;
    const num = Number(text);
    return Number.isFinite(num) ? num : null;
}

export function listDirNames(path) {
    const dir = Gio.File.new_for_path(path);
    if (!dir.query_exists(null))
        return [];
    const names = [];
    try {
        const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while (names.length < MAX_DIR_ENTRIES && (info = en.next_file(null)) !== null)
            names.push(info.get_name());
        en.close(null);
    } catch (e) {
        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            console.warn(`[xeneon-edge] Failed listing ${path}: ${e.message}`);
    }
    return names.sort((a, b) => a.localeCompare(b));
}

export function resolveSymlink(path) {
    const queue = String(path || '').split('/').filter(Boolean);
    if (!path || !queue.length)
        return path === '/' ? '/' : null;
    let cur = path.startsWith('/') ? '/' : GLib.get_current_dir();
    let hops = 0;

    while (queue.length > 0) {
        const seg = queue.shift();
        if (!seg || seg === '.')
            continue;
        if (seg === '..') {
            cur = GLib.path_get_dirname(cur);
            continue;
        }
        const candidate = cur === '/' ? `/${seg}` : `${cur}/${seg}`;
        const file = Gio.File.new_for_path(candidate);
        let info;
        try {
            info = file.query_info(
                'standard::is-symlink,standard::symlink-target',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                null
            );
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                console.warn(`[xeneon-edge] Stat failed for ${candidate}: ${e.message}`);
            return null;
        }
        if (!info.get_is_symlink()) {
            cur = candidate;
            continue;
        }
        if (++hops > 16)
            return null;
        const target = info.get_symlink_target();
        if (!target)
            return null;
        if (target.startsWith('/'))
            cur = '/';
        queue.unshift(...target.split('/').filter(Boolean));
    }
    return cur;
}
