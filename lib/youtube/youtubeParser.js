// SPDX-License-Identifier: GPL-2.0-or-later
export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const ALLOWED_FEEDS = new Set(['subscriptions', 'home', 'watch_later']);

const AUTH_COOKIE_RE = /(?:^|;\s*)(?:__Secure-3PSID|SAPISID|SID|LOGIN_INFO)=/;
const INITIAL_DATA_MARKERS = ['var ytInitialData = ', 'var ytInitialData=', 'window["ytInitialData"] = ', 'window["ytInitialData"]='];
const INNERTUBE_KEY_RE = /"INNERTUBE_API_KEY":"([^"]+)"/;
const INNERTUBE_VER_RE = /"INNERTUBE_CLIENT_VERSION":"([^"]+)"/;
const WATCHED_THRESHOLD = 90;
const MAX_WALK_NODES = 40000;
const MAX_WALK_DEPTH = 32;
const MAX_TITLE_LEN = 96;
const MAX_CHANNEL_LEN = 48;
const MAX_META_LEN = 48;

export function isValidVideoId(id) {
    return typeof id === 'string' && VIDEO_ID_RE.test(id);
}

export function hasYouTubeAuthCookie(cookieHeader) {
    return typeof cookieHeader === 'string' && AUTH_COOKIE_RE.test(cookieHeader);
}

function readBalancedJsonObject(text, startIdx) {
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = startIdx; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        if (inStr) {
            if (escaped) escaped = false;
            else if (ch === 92) escaped = true;
            else if (ch === 34) inStr = false;
            continue;
        }
        if (ch === 34) inStr = true;
        else if (ch === 123) depth++;
        else if (ch === 125) {
            depth--;
            if (depth === 0) return text.slice(startIdx, i + 1);
        }
    }
    return null;
}

export function extractInnerTubeConfig(html) {
    if (typeof html !== 'string' || !html)
        return {apiKey: '', clientVersion: ''};
    return {
        apiKey: INNERTUBE_KEY_RE.exec(html)?.[1] || '',
        clientVersion: INNERTUBE_VER_RE.exec(html)?.[1] || '',
    };
}

export function extractYtInitialData(html) {
    if (typeof html !== 'string' || !html)
        return null;
    for (const marker of INITIAL_DATA_MARKERS) {
        const idx = html.indexOf(marker);
        if (idx === -1) continue;
        const brace = html.indexOf('{', idx + marker.length);
        if (brace === -1) continue;
        const slice = readBalancedJsonObject(html, brace);
        if (!slice) continue;
        try {
            return JSON.parse(slice);
        } catch (e) {
            console.warn(`[xeneon-edge] Invalid ytInitialData JSON: ${e.message}`);
            return null;
        }
    }
    return null;
}

function textOf(node) {
    if (!node) return '';
    if (typeof node === 'string') return node.trim();
    if (typeof node.simpleText === 'string') return node.simpleText.trim();
    if (typeof node.content === 'string') return node.content.trim();
    if (Array.isArray(node.runs)) return node.runs.map(r => r?.text || '').join('').trim();
    return '';
}

function parseLegacyRenderer(vr) {
    if (vr?.isPlayable === false) return null;
    const id = vr?.videoId;
    if (!isValidVideoId(id)) return null;
    const title = textOf(vr.title).slice(0, MAX_TITLE_LEN);
    if (!title) return null;
    const channel = (textOf(vr.ownerText) || textOf(vr.longBylineText) || textOf(vr.shortBylineText)).slice(0, MAX_CHANNEL_LEN);
    const infoTime = Array.isArray(vr.videoInfo?.runs) ? vr.videoInfo.runs.map(r => r?.text || '').find(t => /ago|streamed|premier/i.test(t)) : '';
    const meta = (textOf(vr.publishedTimeText) || infoTime || '').slice(0, MAX_META_LEN);
    const duration = textOf(vr.lengthText).slice(0, 16);
    const live = Array.isArray(vr.badges) && vr.badges.some(b => {
        const lbl = b?.metadataBadgeRenderer?.label || b?.metadataBadgeRenderer?.style || '';
        return /LIVE/i.test(lbl);
    });
    let watchedPercent = 0;
    let hasWatchedText = false;
    for (const ov of vr.thumbnailOverlays || []) {
        const pct = ov?.thumbnailOverlayResumePlaybackRenderer?.percentDurationWatched;
        if (Number.isFinite(pct))
            watchedPercent = Math.max(watchedPercent, Math.max(0, Math.min(100, Math.round(pct))));
        const statusTexts = ov?.thumbnailOverlayPlaybackStatusRenderer?.texts;
        if (Array.isArray(statusTexts) && statusTexts.some(t => /WATCHED/i.test(textOf(t))))
            hasWatchedText = true;
    }
    const watched = Boolean(hasWatchedText || watchedPercent >= WATCHED_THRESHOLD);
    return {id, title, channel, meta: live && !meta ? 'LIVE' : meta, duration: live ? '' : duration, live, watched, watchedPercent: watched ? 100 : watchedPercent};
}

function parseLockupViewModel(vm) {
    if (vm?.contentType && vm.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
    const id = vm?.contentId;
    if (!isValidVideoId(id)) return null;
    const metaVm = vm?.metadata?.lockupMetadataViewModel;
    const title = textOf(metaVm?.title).slice(0, MAX_TITLE_LEN);
    if (!title) return null;
    const rows = metaVm?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const parts = [];
    for (const row of rows) {
        for (const p of row?.metadataParts || []) {
            const t = textOf(p?.text);
            if (t) parts.push(t);
        }
    }
    const channel = (parts[0] || '').slice(0, MAX_CHANNEL_LEN);
    const meta = (parts.slice(1).find(p => /ago|streamed|premier/i.test(p)) || parts[1] || '').slice(0, MAX_META_LEN);
    let duration = '';
    let live = false;
    let watchedPercent = 0;
    let hasWatchedText = false;
    const overlays = vm?.contentImage?.thumbnailViewModel?.overlays || [];
    for (const ov of overlays) {
        const p = ov?.thumbnailBottomOverlayViewModel?.progressBar?.thumbnailOverlayProgressBarViewModel?.startPercent
            ?? ov?.thumbnailOverlayProgressBarViewModel?.startPercent;
        if (Number.isFinite(p))
            watchedPercent = Math.max(watchedPercent, Math.max(0, Math.min(100, Math.round(p))));
        const sources = [
            ov?.thumbnailOverlayTimeStatusViewModel,
            ov?.thumbnailBottomOverlayViewModel?.badges,
            ov?.thumbnailOverlayBadgeViewModel?.thumbnailBadges,
        ];
        for (const src of sources) {
            const list = Array.isArray(src) ? src : (src ? [src] : []);
            for (const b of list) {
                const badge = b?.thumbnailBadgeViewModel || b;
                const txt = textOf(badge?.text);
                if (/^WATCHED$/i.test(txt)) hasWatchedText = true;
                else if (/LIVE/i.test(txt) || /LIVE/i.test(badge?.badgeStyle || '')) live = true;
                else if (txt && !duration) duration = txt.slice(0, 16);
            }
        }
    }
    const watched = Boolean(hasWatchedText || watchedPercent >= WATCHED_THRESHOLD);
    return {id, title, channel, meta: live && !meta ? 'LIVE' : meta, duration: live ? '' : duration, live, watched, watchedPercent: watched ? 100 : watchedPercent};
}

export function parseYouTubePageVideos(data, limit = 16) {
    if (!data || typeof data !== 'object')
        return [];
    const cap = Math.max(1, Math.min(30, Number(limit) || 16));
    const out = [];
    const seen = new Set();
    const stack = [{node: data.contents || data, depth: 0}];
    let visited = 0;

    while (stack.length && visited < MAX_WALK_NODES && out.length < cap) {
        const {node, depth} = stack.pop();
        if (!node || typeof node !== 'object' || depth > MAX_WALK_DEPTH)
            continue;
        visited++;
        if (Array.isArray(node)) {
            for (let i = node.length - 1; i >= 0; i--)
                stack.push({node: node[i], depth: depth + 1});
            continue;
        }
        const legacy = node.videoRenderer || node.gridVideoRenderer || node.compactVideoRenderer || node.playlistVideoRenderer;
        if (legacy) {
            const item = parseLegacyRenderer(legacy);
            if (item && !seen.has(item.id)) { seen.add(item.id); out.push(item); }
            continue;
        }
        if (node.lockupViewModel) {
            const item = parseLockupViewModel(node.lockupViewModel);
            if (item && !seen.has(item.id)) { seen.add(item.id); out.push(item); }
            continue;
        }
        const keys = Object.keys(node);
        for (let i = keys.length - 1; i >= 0; i--)
            stack.push({node: node[keys[i]], depth: depth + 1});
    }
    return out;
}
