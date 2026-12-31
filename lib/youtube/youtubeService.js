// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {loadValidatedArt} from '../media/artLoader.js';
import {ALLOWED_FEEDS, extractYtInitialData, hasYouTubeAuthCookie, isValidVideoId, parseYouTubePageVideos} from './youtubeParser.js';

const POLL_INTERVAL_SEC = 900;
const MAX_PAGE_BYTES = 6291456;
const MAX_THUMB_CACHE = 48;
const MIN_REFRESH_MS = 5000;
const COOKIE_FILES = ['', '-wal', '-shm'];
const YT_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0';
const FEED_URLS = {
    subscriptions: 'https://www.youtube.com/feed/subscriptions',
    home: 'https://www.youtube.com/',
    watch_later: 'https://www.youtube.com/playlist?list=WL',
};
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
                Gio.File.new_for_path(srcPath).copy(Gio.File.new_for_path(`${tmpDb}${suffix}`), Gio.FileCopyFlags.OVERWRITE, null, null);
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

function fetchHtmlAsync(session, url, cookieHeader, cancellable) {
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

export class YouTubeService {
    constructor({httpSession = null, cookieDbPath = null, onState}) {
        this._ownsSession = !httpSession;
        this._session = httpSession || new Soup.Session({timeout: 10});
        this._cookieDbPath = cookieDbPath;
        this._onState = onState;
        this._cancellable = new Gio.Cancellable();
        this._cfg = {enabled: false, maxItems: 16};
        this._activeFeed = 'subscriptions';
        this._signedIn = false;
        this._feeds = {subscriptions: {items: [], updatedAt: 0}, home: {items: [], updatedAt: 0}, watch_later: {items: [], updatedAt: 0}};
        this._thumbCache = new Map();
        this._hasClients = false;
        this._timerId = 0;
        this._lastFetchMs = {subscriptions: 0, home: 0, watch_later: 0};
        this._error = '';
        this._fetching = false;
    }

    configure({enabled, maxItems = 16}) {
        const nextEnabled = Boolean(enabled);
        const nextMax = Math.max(6, Math.min(30, Math.round(Number(maxItems) || 16)));
        if (nextEnabled === this._cfg.enabled && nextMax === this._cfg.maxItems)
            return;
        this._cfg = {enabled: nextEnabled, maxItems: nextMax};
        this._syncTimer();
        this._emit();
        if (this._cfg.enabled && this._hasClients)
            this.refresh(false);
    }

    setFeed(feed) {
        if (!ALLOWED_FEEDS.has(feed) || feed === this._activeFeed)
            return;
        this._activeFeed = feed;
        this._error = '';
        this._emit();
        const entry = this._feeds[feed];
        if (this._cfg.enabled && this._hasClients && (!entry.updatedAt || Date.now() - entry.updatedAt > POLL_INTERVAL_SEC * 1000))
            this.refresh(false);
    }

    setClientsConnected(hasClients) {
        const next = Boolean(hasClients);
        if (next === this._hasClients)
            return;
        this._hasClients = next;
        this._syncTimer();
        const entry = this._feeds[this._activeFeed];
        if (this._cfg.enabled && this._hasClients && (!entry.updatedAt || Date.now() - entry.updatedAt > POLL_INTERVAL_SEC * 1000))
            this.refresh(false);
    }

    snapshot() {
        const entry = this._feeds[this._activeFeed];
        return {activeFeed: this._activeFeed, signedIn: this._signedIn, loading: this._fetching, error: this._error, items: entry.items, updatedAt: entry.updatedAt};
    }

    async refresh(force = false) {
        if (!this._cfg.enabled || !this._hasClients || this._fetching)
            return;
        const feed = this._activeFeed;
        const url = FEED_URLS[feed];
        const cookieHeader = readCookieHeader(this._cookieDbPath, url);
        if (!hasYouTubeAuthCookie(cookieHeader)) {
            this._signedIn = false; this._error = '';
            for (const k of ALLOWED_FEEDS) this._feeds[k] = {items: [], updatedAt: 0};
            this._emit(); return;
        }
        const now = GLib.get_monotonic_time() / 1000;
        if (!force && this._lastFetchMs[feed] && now - this._lastFetchMs[feed] < MIN_REFRESH_MS) return;
        this._signedIn = true; this._lastFetchMs[feed] = now; this._fetching = true; this._error = ''; this._emit();
        try {
            const html = await fetchHtmlAsync(this._session, url, cookieHeader, this._cancellable);
            if (this._cancellable.is_cancelled()) return;
            const data = extractYtInitialData(html);
            if (!data) { this._error = 'Could not read YouTube feed data'; return; }
            const items = parseYouTubePageVideos(data, this._cfg.maxItems);
            this._feeds[feed] = {items, updatedAt: Date.now()};
            this._error = items.length ? '' : 'No videos returned';
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
            this._error = e.message;
        } finally {
            this._fetching = false;
            if (!this._cancellable.is_cancelled())
                this._emit();
        }
    }

    async readThumb(videoId, soupMod = Soup) {
        if (!isValidVideoId(videoId)) return null;
        if (this._thumbCache.has(videoId)) {
            const cached = this._thumbCache.get(videoId);
            this._thumbCache.delete(videoId);
            this._thumbCache.set(videoId, cached);
            return cached;
        }
        const art = await loadValidatedArt({
            artUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
            httpSession: this._session,
            cancellable: this._cancellable,
            Soup: soupMod,
        });
        if (!art || this._cancellable.is_cancelled()) return null;
        if (this._thumbCache.size >= MAX_THUMB_CACHE)
            this._thumbCache.delete(this._thumbCache.keys().next().value);
        this._thumbCache.set(videoId, art);
        return art;
    }

    stop() { if (this._timerId) { GLib.Source.remove(this._timerId); this._timerId = 0; } }

    destroy() {
        this._cancellable.cancel(); this.stop(); this._thumbCache.clear(); this._onState = null;
        if (this._ownsSession) this._session.abort();
    }

    _syncTimer() {
        if (this._timerId) { GLib.Source.remove(this._timerId); this._timerId = 0; }
        if (!this._cfg.enabled || !this._hasClients) return;
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, POLL_INTERVAL_SEC, () => {
            if (this._cfg.enabled && this._hasClients) this.refresh(false);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _emit() { this._onState?.(this.snapshot()); }
}
