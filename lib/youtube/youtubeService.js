// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {loadValidatedArt} from '../media/artLoader.js';
import {MAX_WATCHED_OVERRIDES, createWatchedSaver, loadWatchedOverrides} from './watchedStore.js';
import {editWatchLater, fetchYouTubeHtml, readCookieHeader} from './youtubeApi.js';
import {ALLOWED_FEEDS, extractInnerTubeConfig, extractYtInitialData, hasYouTubeAuthCookie, isValidVideoId, parseYouTubePageVideos} from './youtubeParser.js';

export {readCookieHeader} from './youtubeApi.js';

const POLL_INTERVAL_SEC = 900;
const MAX_THUMB_CACHE = 48;
const MIN_REFRESH_MS = 5000;
const FEED_URLS = {
    subscriptions: 'https://www.youtube.com/feed/subscriptions',
    home: 'https://www.youtube.com/',
    watch_later: 'https://www.youtube.com/playlist?list=WL',
};

export class YouTubeService {
    constructor({httpSession = null, cookieDbPath = null, watchedStorePath = null, onState}) {
        this._ownsSession = !httpSession; this._session = httpSession || new Soup.Session({timeout: 10});
        this._cookieDbPath = cookieDbPath; this._saver = watchedStorePath ? createWatchedSaver(watchedStorePath) : null;
        this._onState = onState; this._cancellable = new Gio.Cancellable();
        this._cfg = {enabled: false, maxItems: 16}; this._activeFeed = 'subscriptions'; this._signedIn = this._fetching = false;
        this._feeds = {subscriptions: {items: [], updatedAt: 0}, home: {items: [], updatedAt: 0}, watch_later: {items: [], updatedAt: 0}};
        this._innerTube = {apiKey: '', clientVersion: ''}; this._watchLaterIds = new Set(); this._watchedOverrides = new Map(); this._thumbCache = new Map();
        this._hasClients = false; this._timerId = 0; this._error = ''; this._lastFetchMs = {subscriptions: 0, home: 0, watch_later: 0};
        this._loadPromise = watchedStorePath ? this._loadOverrides(watchedStorePath) : Promise.resolve();
    }

    configure({enabled, maxItems = 16}) {
        const nextEnabled = Boolean(enabled), nextMax = Math.max(6, Math.min(30, Math.round(Number(maxItems) || 16)));
        if (nextEnabled === this._cfg.enabled && nextMax === this._cfg.maxItems) return;
        this._cfg = {enabled: nextEnabled, maxItems: nextMax};
        this._syncTimer(); this._emit();
        if (this._cfg.enabled && this._hasClients) this.refresh(false);
    }

    setFeed(feed) {
        if (!ALLOWED_FEEDS.has(feed) || feed === this._activeFeed) return;
        this._activeFeed = feed; this._error = ''; this._emit(); this._refreshIfStale(feed);
    }

    setClientsConnected(hasClients) {
        const next = Boolean(hasClients);
        if (next === this._hasClients) return;
        this._hasClients = next; this._syncTimer(); this._refreshIfStale(this._activeFeed);
    }

    snapshot() {
        const entry = this._feeds[this._activeFeed], isWl = this._activeFeed === 'watch_later';
        return {activeFeed: this._activeFeed, signedIn: this._signedIn, loading: this._fetching, error: this._error, items: entry.items.map(i => this._enrich(i, isWl)), updatedAt: entry.updatedAt};
    }

    async refresh(force = false) {
        if (!this._cfg.enabled || !this._hasClients || this._fetching) return;
        await this._loadPromise;
        if (this._cancellable.is_cancelled()) return;
        const feed = this._activeFeed, url = FEED_URLS[feed];
        const cookieHeader = readCookieHeader(this._cookieDbPath, url);
        if (!hasYouTubeAuthCookie(cookieHeader)) {
            this._signedIn = false; this._error = ''; this._watchLaterIds.clear();
            for (const k of ALLOWED_FEEDS) this._feeds[k] = {items: [], updatedAt: 0};
            this._emit(); return;
        }
        const now = GLib.get_monotonic_time() / 1000;
        if (!force && this._lastFetchMs[feed] && now - this._lastFetchMs[feed] < MIN_REFRESH_MS) return;
        this._signedIn = true; this._lastFetchMs[feed] = now; this._fetching = true; this._error = ''; this._emit();
        try {
            const html = await fetchYouTubeHtml(this._session, url, cookieHeader, this._cancellable);
            if (this._cancellable.is_cancelled()) return;
            const cfg = extractInnerTubeConfig(html);
            if (cfg.apiKey) this._innerTube = cfg;
            const data = extractYtInitialData(html);
            if (!data) { this._error = 'Could not read YouTube feed data'; return; }
            const items = parseYouTubePageVideos(data, this._cfg.maxItems);
            this._feeds[feed] = {items, updatedAt: Date.now()};
            if (feed === 'watch_later') this._watchLaterIds = new Set(items.map(i => i.id));
            else if (!this._feeds.watch_later.updatedAt) this._syncWatchLater(cookieHeader);
            this._error = items.length ? '' : 'No videos returned';
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
            this._error = e.message;
        } finally {
            this._fetching = false;
            if (!this._cancellable.is_cancelled()) this._emit();
        }
    }

    async toggleWatchLater(videoId) {
        if (!isValidVideoId(videoId) || !this._signedIn) return false;
        const add = !this._watchLaterIds.has(videoId);
        const prevIds = new Set(this._watchLaterIds), prevWl = this._feeds.watch_later.items;
        this._applyWatchLaterLocal(videoId, add); this._emit();
        const ok = await this._editWl(videoId, add);
        if (!ok && !this._cancellable.is_cancelled()) {
            this._watchLaterIds = prevIds; this._feeds.watch_later.items = prevWl; this._emit();
        }
        return ok;
    }

    async toggleWatched(videoId) {
        if (!isValidVideoId(videoId)) return false;
        await this._loadPromise;
        if (this._cancellable.is_cancelled()) return false;
        const next = !(this._watchedOverrides.has(videoId) ? this._watchedOverrides.get(videoId) : Boolean(this._findItem(videoId)?.watched));
        if (this._watchedOverrides.size >= MAX_WATCHED_OVERRIDES && !this._watchedOverrides.has(videoId))
            this._watchedOverrides.delete(this._watchedOverrides.keys().next().value);
        this._watchedOverrides.set(videoId, next);
        const wasInWl = next && this._watchLaterIds.has(videoId);
        if (wasInWl) this._applyWatchLaterLocal(videoId, false);
        this._emit();
        const saveDone = this._saver?.save(this._watchedOverrides);
        if (wasInWl && this._signedIn && this._innerTube.apiKey) await this._editWl(videoId, false);
        await saveDone; return true;
    }

    async readThumb(videoId, soupMod = Soup) {
        if (!isValidVideoId(videoId)) return null;
        if (this._thumbCache.has(videoId)) {
            const cached = this._thumbCache.get(videoId);
            this._thumbCache.delete(videoId); this._thumbCache.set(videoId, cached); return cached;
        }
        const art = await loadValidatedArt({artUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`, httpSession: this._session, cancellable: this._cancellable, Soup: soupMod});
        if (!art || this._cancellable.is_cancelled()) return null;
        if (this._thumbCache.size >= MAX_THUMB_CACHE) this._thumbCache.delete(this._thumbCache.keys().next().value);
        this._thumbCache.set(videoId, art); return art;
    }

    stop() { if (this._timerId) { GLib.Source.remove(this._timerId); this._timerId = 0; } }
    destroy() {
        this._cancellable.cancel(); this.stop(); this._thumbCache.clear(); this._watchLaterIds.clear(); this._watchedOverrides.clear(); this._onState = null;
        if (this._ownsSession) this._session.abort();
    }
    async _loadOverrides(path) {
        const loaded = await loadWatchedOverrides(path, this._cancellable);
        if (this._cancellable.is_cancelled() || !loaded.size) return;
        const merged = new Map(loaded);
        for (const [k, v] of this._watchedOverrides) merged.set(k, v);
        while (merged.size > MAX_WATCHED_OVERRIDES) merged.delete(merged.keys().next().value);
        this._watchedOverrides = merged; this._emit();
    }
    _refreshIfStale(feed) {
        const e = this._feeds[feed];
        if (this._cfg.enabled && this._hasClients && (!e.updatedAt || Date.now() - e.updatedAt > POLL_INTERVAL_SEC * 1000)) this.refresh(false);
    }
    _editWl(videoId, add) {
        const cookieHeader = readCookieHeader(this._cookieDbPath, FEED_URLS.watch_later);
        return editWatchLater({session: this._session, ...this._innerTube, cookieHeader, videoId, add, cancellable: this._cancellable});
    }
    _enrich(item, isWl) {
        const watched = this._watchedOverrides.has(item.id) ? this._watchedOverrides.get(item.id) : Boolean(item.watched);
        return {...item, watched, watchedPercent: watched ? 100 : (item.watchedPercent || 0), inWatchLater: isWl || this._watchLaterIds.has(item.id)};
    }
    _findItem(id) {
        for (const k of ALLOWED_FEEDS) { const hit = this._feeds[k].items.find(i => i.id === id); if (hit) return hit; }
        return null;
    }

    _applyWatchLaterLocal(id, add) {
        if (!add) {
            this._watchLaterIds.delete(id);
            this._feeds.watch_later.items = this._feeds.watch_later.items.filter(i => i.id !== id);
            return;
        }
        this._watchLaterIds.add(id);
        const item = this._findItem(id);
        if (item && !this._feeds.watch_later.items.some(i => i.id === id))
            this._feeds.watch_later.items = [item, ...this._feeds.watch_later.items].slice(0, this._cfg.maxItems);
    }

    async _syncWatchLater(cookieHeader) {
        try {
            const html = await fetchYouTubeHtml(this._session, FEED_URLS.watch_later, cookieHeader, this._cancellable);
            if (this._cancellable.is_cancelled()) return;
            const data = extractYtInitialData(html);
            if (!data) return;
            const items = parseYouTubePageVideos(data, this._cfg.maxItems);
            this._feeds.watch_later = {items, updatedAt: Date.now()};
            this._watchLaterIds = new Set(items.map(i => i.id));
            this._emit();
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`[xeneon-edge] Watch Later sync failed: ${e.message}`);
        }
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
