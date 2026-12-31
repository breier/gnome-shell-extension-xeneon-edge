// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup?version=3.0';

const CDP_CALL_TIMEOUT_MS = 4000;
const MAX_PENDING_CALLS = 32;
const MAX_TARGET_BYTES = 131072;
const MAX_WS_MSG_BYTES = 524288;
const LOOPBACK_WS_RE = /^ws:\/\/(127\.0\.0\.1|localhost):(\d+)(\/[A-Za-z0-9_./-]+)$/;
const decoder = new TextDecoder('utf-8');

export function selectDiscordTarget(targets, port) {
    if (!Array.isArray(targets))
        return null;
    const valid = targets.filter(t => {
        if (!t || typeof t !== 'object' || t.type !== 'page' || typeof t.webSocketDebuggerUrl !== 'string')
            return false;
        const m = LOOPBACK_WS_RE.exec(t.webSocketDebuggerUrl);
        return Boolean(m && Number(m[2]) === port);
    });
    if (!valid.length)
        return null;
    const discord = valid.find(t => typeof t.url === 'string' && /discord(?:app)?\.com/i.test(t.url));
    return discord || valid[0];
}

function readJsonAsync(session, url, cancellable) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        if (!msg) { reject(new Error('Invalid CDP URL')); return; }
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                const bytes = s.send_and_read_finish(res);
                if (msg.get_status() !== 200) { reject(new Error(`CDP HTTP ${msg.get_status()}`)); return; }
                const data = bytes?.toArray();
                if (!data || data.length > MAX_TARGET_BYTES) { reject(new Error('Invalid CDP target list size')); return; }
                resolve(JSON.parse(decoder.decode(data)));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function connectWsAsync(session, url, cancellable) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        if (!msg) { reject(new Error('Invalid CDP WebSocket URL')); return; }
        session.websocket_connect_async(msg, null, [], GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                resolve(s.websocket_connect_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

export class CdpClient {
    constructor({port, httpSession = null, onEvent, onDisconnect}) {
        this._port = port;
        this._ownsSession = !httpSession;
        this._session = httpSession || new Soup.Session({timeout: 5});
        this._onEvent = onEvent;
        this._onDisconnect = onDisconnect;
        this._cancellable = new Gio.Cancellable();
        this._ws = null;
        this._sigIds = [];
        this._nextId = 1;
        this._pending = new Map();
    }

    async connect() {
        const targets = await readJsonAsync(this._session, `http://127.0.0.1:${this._port}/json`, this._cancellable);
        const target = selectDiscordTarget(targets, this._port);
        if (!target)
            throw new Error(`No Discord CDP page target on 127.0.0.1:${this._port}`);
        const ws = await connectWsAsync(this._session, target.webSocketDebuggerUrl, this._cancellable);
        if (this._cancellable.is_cancelled()) {
            if (ws.get_state() === Soup.WebsocketState.OPEN) ws.close(1000, null);
            throw new Error('CDP client closed');
        }
        ws.set_keepalive_interval(20);
        ws.set_max_incoming_payload_size(MAX_WS_MSG_BYTES);
        this._ws = ws;
        const msgId = ws.connect('message', (_c, type, gbytes) => {
            if (type !== Soup.WebsocketDataType.TEXT || gbytes.get_size() > MAX_WS_MSG_BYTES)
                return;
            this._handleMessage(decoder.decode(gbytes.toArray()));
        });
        const closeId = ws.connect('closed', () => this._handleClosed());
        this._sigIds = [msgId, closeId];
        return target;
    }

    call(method, params = {}, timeoutMs = CDP_CALL_TIMEOUT_MS) {
        if (this._cancellable.is_cancelled() || !this._ws || this._ws.get_state() !== Soup.WebsocketState.OPEN)
            return Promise.reject(new Error('CDP not connected'));
        if (this._pending.size >= MAX_PENDING_CALLS)
            return Promise.reject(new Error('Too many pending CDP calls'));
        const id = this._nextId++;
        return new Promise((resolve, reject) => {
            const timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
                this._pending.delete(id);
                reject(new Error(`CDP timeout: ${method}`));
                return GLib.SOURCE_REMOVE;
            });
            this._pending.set(id, {resolve, reject, timerId});
            this._ws.send_text(JSON.stringify({id, method, params}));
        });
    }

    close() {
        if (this._cancellable.is_cancelled())
            return;
        this._cancellable.cancel();
        this._onEvent = this._onDisconnect = null;
        this._rejectAll('CDP client closed');
        this._disconnectWs();
        if (this._ownsSession)
            this._session.abort();
    }

    _handleMessage(raw) {
        let msg;
        try {
            msg = JSON.parse(raw);
        } catch (e) {
            console.warn(`[xeneon-edge] Invalid CDP JSON: ${e.message}`);
            return;
        }
        if (!msg || typeof msg !== 'object')
            return;
        if (typeof msg.id === 'number') {
            const entry = this._pending.get(msg.id);
            if (!entry) return;
            this._pending.delete(msg.id);
            GLib.Source.remove(entry.timerId);
            if (msg.error) entry.reject(new Error(msg.error.message || `CDP error ${msg.error.code}`));
            else entry.resolve(msg.result);
            return;
        }
        if (typeof msg.method === 'string')
            this._onEvent?.(msg.method, msg.params || {});
    }

    _handleClosed() {
        if (this._cancellable.is_cancelled())
            return;
        const onDisconnect = this._onDisconnect;
        this._cancellable.cancel();
        this._onEvent = this._onDisconnect = null;
        this._rejectAll('CDP disconnected');
        this._disconnectWs();
        if (this._ownsSession)
            this._session.abort();
        onDisconnect?.();
    }

    _disconnectWs() {
        if (!this._ws)
            return;
        const ws = this._ws;
        this._ws = null;
        for (const id of this._sigIds) {
            if (GObject.signal_handler_is_connected(ws, id))
                ws.disconnect(id);
        }
        this._sigIds = [];
        if (ws.get_state() === Soup.WebsocketState.OPEN)
            ws.close(1000, null);
    }

    _rejectAll(reason) {
        for (const entry of this._pending.values()) {
            GLib.Source.remove(entry.timerId);
            entry.reject(new Error(reason));
        }
        this._pending.clear();
    }
}
