// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isValidVideoId} from './youtubeParser.js';

const MAX_STORE_BYTES = 16384;
export const MAX_WATCHED_OVERRIDES = 256;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

function queryRegularSize(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.query_info_async(
            'standard::type,standard::size',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (f, res) => {
                try {
                    const info = f.query_info_finish(res);
                    if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_STORE_BYTES)
                        resolve(-1);
                    else
                        resolve(info.get_size());
                } catch (e) {
                    if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ||
                        e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        resolve(-1);
                    else
                        reject(e);
                }
            }
        );
    });
}

function loadBytesAsync(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (f, res) => {
            try {
                const [ok, bytes] = f.load_contents_finish(res);
                resolve(ok ? bytes : null);
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ||
                    e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    resolve(null);
                else
                    reject(e);
            }
        });
    });
}

function replaceContentsAsync(file, json) {
    return new Promise((resolve, reject) => {
        file.replace_contents_async(
            GLib.Bytes.new(encoder.encode(json)),
            null,
            false,
            Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
            null,
            (f, res) => {
                try {
                    f.replace_contents_finish(res);
                    resolve(true);
                } catch (e) {
                    reject(e);
                }
            }
        );
    });
}

export async function loadWatchedOverrides(storePath, cancellable = null) {
    const out = new Map();
    if (!storePath) return out;
    const file = Gio.File.new_for_path(storePath);
    try {
        const size = await queryRegularSize(file, cancellable);
        if (size <= 0) return out;
        const bytes = await loadBytesAsync(file, cancellable);
        if (!bytes) return out;
        const parsed = JSON.parse(decoder.decode(bytes));
        const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.overrides : null;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
        for (const [id, val] of Object.entries(raw)) {
            if (out.size >= MAX_WATCHED_OVERRIDES) break;
            if (isValidVideoId(id) && typeof val === 'boolean')
                out.set(id, val);
        }
    } catch (e) {
        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            console.warn(`[xeneon-edge] Failed loading watched overrides: ${e.message}`);
    }
    return out;
}

function isSymlinkAsync(file) {
    return new Promise((resolve, reject) => {
        file.query_info_async(
            'standard::type',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_DEFAULT,
            null,
            (f, res) => {
                try {
                    const info = f.query_info_finish(res);
                    resolve(info.get_file_type() === Gio.FileType.SYMBOLIC_LINK);
                } catch (e) {
                    if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                        resolve(false);
                    else
                        reject(e);
                }
            }
        );
    });
}

export function createWatchedSaver(storePath) {
    let activeFlush = null;
    let pending = null;

    const flush = async () => {
        const file = Gio.File.new_for_path(storePath);
        try {
            while (pending !== null) {
                const snapshot = pending;
                pending = null;
                if (await isSymlinkAsync(file))
                    return;
                GLib.mkdir_with_parents(GLib.path_get_dirname(storePath), 0o700);
                await replaceContentsAsync(file, JSON.stringify(snapshot));
            }
        } catch (e) {
            console.warn(`[xeneon-edge] Failed saving watched overrides: ${e.message}`);
        } finally {
            activeFlush = null;
        }
    };

    return {
        save(overridesMap) {
            if (!storePath) return Promise.resolve();
            const overrides = {};
            for (const [id, val] of overridesMap.entries()) {
                if (isValidVideoId(id) && typeof val === 'boolean')
                    overrides[id] = val;
            }
            pending = {version: 1, overrides};
            if (!activeFlush)
                activeFlush = flush();
            return activeFlush;
        },
    };
}
