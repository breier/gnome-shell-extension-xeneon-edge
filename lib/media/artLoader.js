// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MAX_ART_BYTES = 8 * 1024 * 1024;
const MAX_ART_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_REMOTE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const CANONICAL_IPV4_RE = /^(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})$/;

const ART_MIMES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
};

export function isCancelled(err) {
    return Boolean(err?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED));
}

function isBlockedIpv4Bytes(a, b) {
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 198 && (b === 18 || b === 19));
}

function isBlockedInetAddress(addr) {
    if (!addr)
        return false;
    if (addr.get_is_loopback() || addr.get_is_link_local() || addr.get_is_site_local() || addr.get_is_multicast() || addr.get_is_any())
        return true;
    const canon = addr.to_string().toLowerCase();
    const v4 = CANONICAL_IPV4_RE.exec(canon);
    if (v4) {
        const parts = canon.split('.').map(Number);
        return isBlockedIpv4Bytes(parts[0], parts[1]);
    }
    if (canon === '::' || canon === '::1')
        return true;
    const mapped = /^::(?:ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(canon);
    if (mapped) {
        const parts = mapped[1].split('.').map(Number);
        return isBlockedIpv4Bytes(parts[0], parts[1]);
    }
    const firstHextet = parseInt(canon.split(':')[0] || '0', 16);
    if ((firstHextet & 0xfe00) === 0xfc00 || (firstHextet & 0xffc0) === 0xfe80)
        return true;
    return false;
}

export function isPrivateOrLocalHost(rawHost) {
    const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0].replace(/\.+$/, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
        return true;
    if (/^[0-9a-fx.]+$/i.test(host) && !CANONICAL_IPV4_RE.test(host))
        return true;
    const addr = Gio.InetAddress.new_from_string(host);
    return addr ? isBlockedInetAddress(addr) : false;
}

export function hasValidImageMagic(bytes) {
    if (!bytes || bytes.length < 12)
        return false;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
        return true; // PNG
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
        return true; // JPEG
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38)
        return true; // GIF
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50)
        return true; // WebP
    return false;
}

export async function loadValidatedArt({artUrl, httpSession, cancellable, Soup}) {
    if (!artUrl || !GLib.Uri.peek_scheme(artUrl))
        return null;
    let uri;
    try {
        uri = GLib.Uri.parse(artUrl, GLib.UriFlags.NONE);
    } catch (e) {
        console.warn(`[xeneon-edge] Malformed art URI: ${e.message}`);
        return null;
    }

    const scheme = uri.get_scheme();
    if (scheme === 'file')
        return readLocalArt(artUrl, cancellable);
    if ((scheme === 'https' || scheme === 'http') && httpSession && Soup) {
        if (isPrivateOrLocalHost(uri.get_host()))
            return null;
        return readRemoteArt(artUrl, httpSession, cancellable, Soup);
    }
    return null;
}

function readLocalArt(artUri, cancellable) {
    const file = Gio.File.new_for_uri(artUri);
    return new Promise(resolve => {
        file.query_info_async('standard::type,standard::size', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, cancellable, (obj, res) => {
            let info;
            try {
                info = obj.query_info_finish(res);
            } catch (e) {
                if (!isCancelled(e) && !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                    console.warn(`[xeneon-edge] Local art stat failed: ${e.message}`);
                return resolve(null);
            }
            if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_ART_BYTES)
                return resolve(null);
            file.load_contents_async(cancellable, (fObj, fRes) => {
                try {
                    const [ok, bytes] = fObj.load_contents_finish(fRes);
                    if (!ok || bytes.length > MAX_ART_BYTES || !hasValidImageMagic(bytes))
                        return resolve(null);
                    const path = (file.get_path() || '').toLowerCase();
                    const dot = path.lastIndexOf('.');
                    const ext = dot >= 0 ? path.slice(dot) : '';
                    resolve({type: ART_MIMES[ext] || 'image/jpeg', bytes});
                } catch (e) {
                    if (!isCancelled(e) && !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                        console.warn(`[xeneon-edge] Local art read failed: ${e.message}`);
                    resolve(null);
                }
            });
        });
    });
}

function readBoundedStream(stream, maxBytes, cancellable) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        const done = (err, data) => { stream.close_async(GLib.PRIORITY_DEFAULT, null, null); err ? reject(err) : resolve(data); };
        const readNext = () => {
            stream.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
                try {
                    const gb = s.read_bytes_finish(res);
                    const sz = gb.get_size();
                    if (sz === 0) {
                        const out = new Uint8Array(total);
                        let off = 0;
                        for (const c of chunks) { out.set(c, off); off += c.length; }
                        return done(null, out);
                    }
                    total += sz;
                    if (total > maxBytes) return done(null, null);
                    chunks.push(gb.toArray());
                    readNext();
                } catch (e) { done(e); }
            });
        };
        readNext();
    });
}

function readRemoteArt(artUri, httpSession, cancellable, Soup, redirects = 0) {
    const msg = Soup.Message.new('GET', artUri);
    if (!msg) return Promise.resolve(null);
    msg.set_flags(Soup.MessageFlags.NO_REDIRECT);
    return new Promise(resolve => {
        httpSession.send_async(msg, GLib.PRIORITY_DEFAULT, cancellable, async (sess, res) => {
            let stream = null;
            try {
                stream = sess.send_finish(res);
                const status = msg.get_status(), hdrs = msg.get_response_headers();
                if (REDIRECT_STATUSES.has(status)) {
                    stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    if (redirects >= MAX_ART_REDIRECTS) return resolve(null);
                    const location = hdrs.get_one('Location');
                    if (!location) return resolve(null);
                    const nextUri = GLib.Uri.parse_relative(GLib.Uri.parse(artUri, GLib.UriFlags.NONE), location, GLib.UriFlags.NONE);
                    const scheme = nextUri.get_scheme();
                    if ((scheme !== 'https' && scheme !== 'http') || isPrivateOrLocalHost(nextUri.get_host())) return resolve(null);
                    return resolve(readRemoteArt(nextUri.to_string(), httpSession, cancellable, Soup, redirects + 1));
                }
                const type = (hdrs.get_content_type()[0] || '').toLowerCase();
                const contentLen = Number(hdrs.get_one('Content-Length') || 0);
                if (status !== 200 || !ALLOWED_REMOTE_MIMES.has(type) || contentLen > MAX_ART_BYTES) {
                    stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    return resolve(null);
                }
                const bytes = await readBoundedStream(stream, MAX_ART_BYTES, cancellable);
                resolve(bytes && hasValidImageMagic(bytes) ? {type, bytes} : null);
            } catch (e) {
                stream?.close_async(GLib.PRIORITY_DEFAULT, null, null);
                if (!isCancelled(e)) console.warn(`[xeneon-edge] Remote art fetch failed: ${e.message}`);
                resolve(null);
            }
        });
    });
}
