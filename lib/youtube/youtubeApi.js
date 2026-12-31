// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {isValidVideoId} from './youtubeParser.js';

const MAX_PAGE_BYTES = 6291456;
const COOKIE_FILES = ['', '-wal', '-shm'];
const SAPISID_RE = /(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/;
const YT_ORIGIN = 'https://www.youtube.com';
const YT_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

export function readCookieHeader(cookieDbPath, url) {
    if (!cookieDbPath || GLib.file_test(cookieDbPath, GLib.FileTest.IS_SYMLINK) || !GLib.file_test(cookieDbPath, GLib.FileTest.IS_REGULAR))
        return '';
    let tmpDir = '';
    try {
        tmpDir = GLib.dir_make_tmp('xeneon-yt-cookies-XXXXXX');
        const tmpDb = GLib.build_filenamev([tmpDir, 'cookies.sqlite']);
        for (const suffix of COOKIE_FILES) {
            const srcPath = `${cookieDbPath}${suffix}`;
            if (!GLib.file_test(srcPath, GLib.FileTest.IS_SYMLINK) && GLib.file_test(srcPath, GLib.FileTest.IS_REGULAR))
                Gio.File.new_for_path(srcPath).copy(Gio.File.new_for_path(`${tmpDb}${suffix}`), Gio.FileCopyFlags.OVERWRITE | Gio.FileCopyFlags.NOFOLLOW_SYMLINKS, null, null);
        }
        const jar = Soup.CookieJarDB.new(tmpDb, false);
        return jar.get_cookies(GLib.Uri.parse(url, GLib.UriFlags.NONE), true) || '';
    } catch (e) {
        console.warn(`[xeneon-edge] Failed reading Firefox cookies: ${e.message}`);
        return '';
    } finally {
        if (tmpDir) {
            const base = GLib.build_filenamev([tmpDir, 'cookies.sqlite']);
            for (const suffix of [...COOKIE_FILES, '-journal']) GLib.unlink(`${base}${suffix}`);
            GLib.rmdir(tmpDir);
        }
    }
}

export function buildSapisidHash(cookieHeader, origin = YT_ORIGIN, nowSec = Math.floor(Date.now() / 1000)) {
    if (typeof cookieHeader !== 'string' || !cookieHeader)
        return '';
    const match = SAPISID_RE.exec(cookieHeader);
    if (!match || !match[1])
        return '';
    const checksum = GLib.Checksum.new(GLib.ChecksumType.SHA1);
    checksum.update(encoder.encode(`${nowSec} ${match[1].trim()} ${origin}`));
    return `SAPISIDHASH ${nowSec}_${checksum.get_string()}`;
}

export function fetchYouTubeHtml(session, url, cookieHeader, cancellable) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        if (!msg) { reject(new Error('Invalid URL')); return; }
        const hdrs = msg.get_request_headers();
        hdrs.replace('User-Agent', YT_UA);
        hdrs.replace('Accept', 'text/html,application/xhtml+xml');
        hdrs.replace('Accept-Language', 'en-US,en;q=0.9');
        if (cookieHeader) hdrs.replace('Cookie', cookieHeader);
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                const bytes = s.send_and_read_finish(res);
                if (msg.get_status() !== 200) { reject(new Error(`HTTP ${msg.get_status()}`)); return; }
                const arr = bytes?.toArray();
                if (!arr || arr.length > MAX_PAGE_BYTES) { reject(new Error('YouTube response too large')); return; }
                resolve(decoder.decode(arr));
            } catch (e) {
                reject(e);
            }
        });
    });
}

export function editWatchLater({session, apiKey, clientVersion, cookieHeader, videoId, add, cancellable}) {
    if (!session || !isValidVideoId(videoId) || !apiKey || !cookieHeader)
        return Promise.resolve(false);
    const auth = buildSapisidHash(cookieHeader);
    if (!auth)
        return Promise.resolve(false);
    const url = `${YT_ORIGIN}/youtubei/v1/browse/edit_playlist?key=${encodeURIComponent(apiKey)}`;
    const body = {
        context: {client: {clientName: 'WEB', clientVersion: clientVersion || '2.20260101.00.00'}},
        playlistId: 'WL',
        actions: [add
            ? {addedVideoId: videoId, action: 'ACTION_ADD_VIDEO'}
            : {removedVideoId: videoId, action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID'}],
    };
    return new Promise(resolve => {
        const msg = Soup.Message.new('POST', url);
        if (!msg) { resolve(false); return; }
        const hdrs = msg.get_request_headers();
        hdrs.replace('User-Agent', YT_UA);
        hdrs.replace('Origin', YT_ORIGIN);
        hdrs.replace('X-Origin', YT_ORIGIN);
        hdrs.replace('Authorization', auth);
        hdrs.replace('Cookie', cookieHeader);
        msg.set_request_body_from_bytes('application/json', GLib.Bytes.new(encoder.encode(JSON.stringify(body))));
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                s.send_and_read_finish(res);
                const status = msg.get_status();
                if (status === 200) { resolve(true); return; }
                console.warn(`[xeneon-edge] YouTube Watch Later update failed: HTTP ${status}`);
                resolve(false);
            } catch (e) {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.warn(`[xeneon-edge] YouTube Watch Later request error: ${e.message}`);
                resolve(false);
            }
        });
    });
}
