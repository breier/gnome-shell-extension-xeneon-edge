// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {hasSymlinkSegment} from '../widgets/widgetScanner.js';

const MAX_URL_LENGTH = 2048;
const MAX_STATIC_BYTES = 1048576;
const WIDGET_PATH_RE = /^\/widgets\/([^/]+)\/(.+)$/;
const BLOCKED_WIDGET_EXTS = new Set(['.html', '.htm']);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
};

function extname(filePath) {
    const idx = filePath.lastIndexOf('.');
    return idx >= 0 ? filePath.slice(idx).toLowerCase() : '';
}

function applySecurityHeaders(headers, port, connectOrigins = [], isSvg = false) {
    const extra = connectOrigins.length ? ` ${connectOrigins.join(' ')}` : '';
    headers.replace('Cache-Control', 'no-store');
    headers.replace('X-Content-Type-Options', 'nosniff');
    headers.replace('X-Frame-Options', 'DENY');
    headers.replace('Referrer-Policy', 'no-referrer');
    headers.replace(
        'Content-Security-Policy',
        isSvg
            ? "default-src 'none'; sandbox"
            : `default-src 'self'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}${extra}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`
    );
}

export function respondHttp(msg, port, status, contentType, payload, connectOrigins = [], isSvg = false) {
    applySecurityHeaders(msg.get_response_headers(), port, connectOrigins, isSvg);
    msg.set_status(status, null);
    const body = typeof payload === 'string' ? encoder.encode(payload) : payload;
    msg.set_response(contentType, Soup.MemoryUse.COPY, body);
}

export class StaticHttpHandler {
    constructor({webDir, getPublicConfig, getMediaClient, getYouTubeService = null, widgetRegistry = null, getConnectOrigins = null, cancellable}) {
        this._rootDir = webDir.endsWith('/') ? webDir : `${webDir}/`; this._webDir = webDir;
        this._getPublicConfig = getPublicConfig; this._getMediaClient = getMediaClient;
        this._getYouTubeService = getYouTubeService; this._widgetRegistry = widgetRegistry;
        this._getConnectOrigins = getConnectOrigins; this._cancellable = cancellable;
    }

    handle({server, port, msg, path, query, allowedHosts}) {
        const origins = this._connectOrigins();
        const host = msg.get_request_headers().get_one('Host') || '';
        if (!allowedHosts.has(host)) { respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins); return; }
        if (msg.get_method() !== 'GET') { respondHttp(msg, port, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', origins); return; }
        if (!path || path.length > MAX_URL_LENGTH) { respondHttp(msg, port, 414, 'text/plain; charset=utf-8', 'URI Too Long', origins); return; }
        if (path === '/api/config') { respondHttp(msg, port, 200, MIME['.json'], JSON.stringify(this._getPublicConfig()), origins); return; }
        if (path === '/api/widgets') {
            const payload = this._widgetRegistry
                ? {
                    valid: this._widgetRegistry.valid.map(w => ({
                        id: w.id, name: w.name, version: w.version, description: w.description, author: w.author,
                        source: w.source, entry: w.entry, style: w.style, rev: w.rev, permissions: w.permissions, settings: w.settings,
                    })),
                    invalid: this._widgetRegistry.invalid.map(({id, source, error}) => ({id, source, error})),
                }
                : {valid: [], invalid: []};
            respondHttp(msg, port, 200, MIME['.json'], JSON.stringify(payload), origins);
            return;
        }
        if (path === '/api/art') { this._serveArt(server, port, msg, query, origins); return; }
        if (path === '/api/yt-thumb') { this._serveThumb(server, port, msg, query, origins); return; }
        this._serveFile(server, port, msg, path, origins);
    }

    _connectOrigins() { return this._getConnectOrigins ? this._getConnectOrigins() : []; }

    _serveThumb(server, port, msg, query, origins) {
        const id = query ? query.id : null;
        const yt = this._getYouTubeService?.();
        if (typeof id !== 'string' || !id || !yt) { respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'No thumb', origins); return; }
        server.pause_message(msg);
        yt.readThumb(id, Soup).then(art => {
            if (this._cancellable.is_cancelled()) return;
            if (!art) respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'No thumb', origins);
            else respondHttp(msg, port, 200, art.type, art.bytes, origins);
            server.unpause_message(msg);
        }).catch(e => {
            if (this._cancellable.is_cancelled()) return;
            console.warn(`[xeneon-edge] Thumb serve failed: ${e.message}`);
            respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'No thumb', origins);
            server.unpause_message(msg);
        });
    }

    _serveArt(server, port, msg, query, origins) {
        const target = query ? query.t : null;
        const media = this._getMediaClient();
        if (typeof target !== 'string' || !target || target.length > MAX_URL_LENGTH || !media) {
            respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'No art', origins);
            return;
        }
        server.pause_message(msg);
        media.readCurrentArt(target, Soup).then(art => {
            if (this._cancellable.is_cancelled()) return;
            if (!art) respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'No art', origins);
            else respondHttp(msg, port, 200, art.type, art.bytes, origins);
            server.unpause_message(msg);
        }).catch(e => {
            if (this._cancellable.is_cancelled()) return;
            console.warn(`[xeneon-edge] Art serve failed: ${e.message}`);
            respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'No art', origins);
            server.unpause_message(msg);
        });
    }

    _serveFile(server, port, msg, rawPath, origins) {
        let rel = rawPath === '/' ? '/index.html' : rawPath;
        try {
            rel = decodeURIComponent(rel);
        } catch (e) {
            console.warn(`[xeneon-edge] Malformed URI "${rawPath}": ${e.message}`);
            respondHttp(msg, port, 400, 'text/plain; charset=utf-8', 'Bad Request', origins);
            return;
        }
        if (rel.includes('\0')) {
            respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins);
            return;
        }

        const widgetMatch = this._widgetRegistry && WIDGET_PATH_RE.exec(rel);
        let resolved;
        if (widgetMatch) {
            if (BLOCKED_WIDGET_EXTS.has(extname(widgetMatch[2]))) {
                respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins);
                return;
            }
            const lookup = this._widgetRegistry.resolveAssetPath(widgetMatch[1], widgetMatch[2]);
            if (lookup.error) {
                respondHttp(msg, port, lookup.error, 'text/plain; charset=utf-8', lookup.error === 403 ? 'Forbidden' : lookup.error === 413 ? 'Payload Too Large' : 'Not found', origins);
                return;
            }
            resolved = lookup.path;
        } else {
            const relPath = rel.replace(/^\/+/, '');
            resolved = GLib.canonicalize_filename(relPath, this._webDir);
            if (!resolved.startsWith(this._rootDir)) {
                respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins);
                return;
            }
            try {
                if (hasSymlinkSegment(this._webDir, relPath)) {
                    respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins);
                    return;
                }
            } catch (e) {
                console.warn(`[xeneon-edge] Symlink check failed for ${relPath}: ${e.message}`);
                respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins);
                return;
            }
        }

        const file = Gio.File.new_for_path(resolved);
        try {
            const info = file.query_info('standard::type,standard::size', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            if (info.get_file_type() !== Gio.FileType.REGULAR) return respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins);
            if (info.get_size() > MAX_STATIC_BYTES) return respondHttp(msg, port, 413, 'text/plain; charset=utf-8', 'Payload Too Large', origins);
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) return respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'Not found', origins);
            console.warn(`[xeneon-edge] Stat failed for ${resolved}: ${e.message}`);
            return respondHttp(msg, port, 403, 'text/plain; charset=utf-8', 'Forbidden', origins);
        }

        const ext = extname(resolved);
        server.pause_message(msg);
        file.load_contents_async(this._cancellable, (obj, res) => {
            try {
                const [ok, raw] = obj.load_contents_finish(res);
                if (!ok) { respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'Not found', origins); }
                else if (rel === '/index.html') {
                    const json = JSON.stringify(this._getPublicConfig()).replace(/</g, '\\u003c');
                    respondHttp(msg, port, 200, MIME['.html'], decoder.decode(raw).replace('<!--CONFIG-->', () => json), origins);
                } else {
                    respondHttp(msg, port, 200, MIME[ext] || 'application/octet-stream', raw, origins, ext === '.svg');
                }
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) console.warn(`[xeneon-edge] Failed serving ${resolved}: ${e.message}`);
                respondHttp(msg, port, 404, 'text/plain; charset=utf-8', 'Not found', origins);
            }
            server.unpause_message(msg);
        });
    }
}
