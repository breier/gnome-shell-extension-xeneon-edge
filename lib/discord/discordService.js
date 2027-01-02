// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

import {CdpClient} from './cdpClient.js';
import {BINDING_NAME, buildBridgeScript} from './discordBridgeScript.js';

const DEFAULT_CDP_PORT = 9222;
const MIN_BACKOFF_MS = 2000;
const MAX_BACKOFF_MS = 10000;
const ACTION_COOLDOWN_MS = 100;
const MAX_INFLIGHT_ACTIONS = 4;
const MAX_PAYLOAD_BYTES = 262144;
const MAX_FRAME_BYTES = 196608;
const ID_STR_RE = /^[\w:.-]{1,128}$/;
const ALLOWED_ACTIONS = new Set([
    'toggle_self_mute', 'toggle_self_deaf', 'toggle_user_mute',
    'watch_stream', 'hide_stream', 'stop_stream', 'disconnect_voice',
    'read_notification', 'dismiss_notification', 'dismiss_all_notifications',
]);

export function validateDiscordAction(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const action = typeof raw.action === 'string' ? raw.action : (typeof raw.t === 'string' ? raw.t : '');
    if (!ALLOWED_ACTIONS.has(action)) return null;
    const out = {t: action};
    if (action === 'toggle_user_mute') {
        if (typeof raw.userId !== 'string' || !ID_STR_RE.test(raw.userId)) return null;
        out.userId = raw.userId;
    } else if (action === 'watch_stream') {
        if (typeof raw.streamKey !== 'string' || !ID_STR_RE.test(raw.streamKey)) return null;
        out.streamKey = raw.streamKey;
    } else if (action === 'read_notification' || action === 'dismiss_notification') {
        if (typeof raw.id !== 'string' || !ID_STR_RE.test(raw.id)) return null;
        out.id = raw.id;
    }
    return out;
}

const offlineState = () => ({
    connected: false, demo: false, self: {id: '', name: 'You', muted: false, deafened: false},
    channel: null, members: [], streams: [], activeStreamKey: null, watchedStreamKey: null, notifications: [],
});

export class DiscordService {
    constructor({onState, onNotification = null, onFrame = null, httpSession = null, clientFactory = null}) {
        this._onState = onState;
        this._onNotification = onNotification;
        this._onFrame = onFrame;
        this._clientFactory = clientFactory || (opts => new CdpClient({...opts, httpSession}));
        this._cfg = {enabled: false, cdpPort: DEFAULT_CDP_PORT, demoMode: true, maxNotifications: 20};
        this._hasClients = false;
        this._client = null;
        this._state = offlineState();
        this._backoffMs = MIN_BACKOFF_MS;
        this._reconnectId = 0;
        this._gen = 0;
        this._inflight = 0;
        this._lastActionMs = 0;
        this._offlineLogged = false;
    }

    configure({enabled, cdpPort, demoMode, maxNotifications}) {
        const port = Number.isInteger(cdpPort) && cdpPort >= 1024 && cdpPort <= 65535 ? cdpPort : DEFAULT_CDP_PORT;
        const maxNotifs = Number.isInteger(maxNotifications) ? Math.max(5, Math.min(50, maxNotifications)) : 20;
        const next = {enabled: Boolean(enabled), cdpPort: port, demoMode: Boolean(demoMode), maxNotifications: maxNotifs};
        const prev = this._cfg;
        if (next.enabled === prev.enabled && next.cdpPort === prev.cdpPort && next.demoMode === prev.demoMode && next.maxNotifications === prev.maxNotifications)
            return;
        this._cfg = next;
        this._backoffMs = MIN_BACKOFF_MS;
        this._offlineLogged = false;
        this._syncConnection();
    }

    setClientsConnected(hasClients) {
        const next = Boolean(hasClients);
        if (next === this._hasClients) return;
        this._hasClients = next;
        this._syncConnection();
    }

    snapshot() { return this._state; }

    async handleAction(rawCmd) {
        const cmd = validateDiscordAction(rawCmd);
        if (!cmd || !this._client || !this._state.connected) return false;
        const now = GLib.get_monotonic_time() / 1000;
        if (this._inflight >= MAX_INFLIGHT_ACTIONS || now - this._lastActionMs < ACTION_COOLDOWN_MS) return false;
        this._lastActionMs = now;
        this._inflight++;
        try {
            await this._client.call('Runtime.evaluate', {expression: `window.__xeDiscordBridge?.handleAction(${JSON.stringify(cmd)})`, returnByValue: true});
            return true;
        } catch (e) {
            console.warn(`[xeneon-edge] Discord action failed: ${e.message}`);
            return false;
        } finally {
            this._inflight = Math.max(0, this._inflight - 1);
        }
    }

    stop() {
        this._gen++;
        if (this._reconnectId) { GLib.Source.remove(this._reconnectId); this._reconnectId = 0; }
        if (this._client) { const c = this._client; this._client = null; c.close(); }
        if (this._state.connected) { this._state = offlineState(); this._onState?.(this._state); }
    }

    destroy() { this._cfg.enabled = false; this._hasClients = false; this.stop(); this._onState = this._onNotification = this._onFrame = null; }

    _syncConnection() {
        this.stop();
        if (!this._cfg.enabled || this._cfg.demoMode || !this._hasClients)
            return;
        this._connect(this._gen);
    }

    _failConnect(client, gen) {
        client.close();
        if (this._client === client) this._client = null;
        this._state = offlineState();
        this._onState?.(this._state);
        this._scheduleReconnect(gen);
    }

    async _connect(gen) {
        const client = this._clientFactory({
            port: this._cfg.cdpPort,
            onEvent: (method, params) => this._onCdpEvent(gen, method, params),
            onDisconnect: () => {
                if (gen !== this._gen) return;
                this._client = null;
                this._state = offlineState();
                this._onState?.(this._state);
                this._scheduleReconnect(gen);
            },
        });
        this._client = client;
        try {
            await client.connect();
            if (gen !== this._gen) { client.close(); return; }
            await client.call('Runtime.enable');
            await client.call('Runtime.addBinding', {name: BINDING_NAME});
            const evalRes = await client.call('Runtime.evaluate', {
                expression: buildBridgeScript(this._cfg.maxNotifications),
                returnByValue: true,
            });
            if (gen !== this._gen) { client.close(); return; }
            const val = evalRes?.result?.value;
            if (val && val.ok === false) {
                const list = Array.isArray(val.missing) ? val.missing.join(', ') : 'unknown';
                if (!this._offlineLogged) { console.warn(`[xeneon-edge] Discord bridge missing stores: ${list}`); this._offlineLogged = true; }
                this._failConnect(client, gen);
                return;
            }
            this._backoffMs = MIN_BACKOFF_MS;
            this._offlineLogged = false;
        } catch (e) {
            if (gen !== this._gen) return;
            if (!this._offlineLogged) { console.warn(`[xeneon-edge] Discord CDP connect failed: ${e.message}`); this._offlineLogged = true; }
            this._failConnect(client, gen);
        }
    }

    _onCdpEvent(gen, method, params) {
        if (gen !== this._gen)
            return;
        if (method === 'Runtime.executionContextDestroyed') {
            this._syncConnection();
            return;
        }
        if (method !== 'Runtime.bindingCalled' || params?.name !== BINDING_NAME)
            return;
        const payload = params.payload;
        if (typeof payload !== 'string' || payload.length > MAX_PAYLOAD_BYTES)
            return;
        let msg;
        try {
            msg = JSON.parse(payload);
        } catch (e) {
            console.warn(`[xeneon-edge] Invalid Discord bridge payload: ${e.message}`);
            return;
        }
        if (msg?.type === 'state' && msg.state && typeof msg.state === 'object') {
            this._state = {...msg.state, connected: true, demo: false}; this._onState?.(this._state);
        } else if (msg?.type === 'notification' && msg.item && typeof msg.item === 'object') {
            this._state = {...this._state, notifications: [msg.item, ...(this._state.notifications || []).filter(n => n.id !== msg.item.id)].slice(0, this._cfg.maxNotifications)};
            this._onNotification?.(msg.item);
        } else if (msg?.type === 'frame' && typeof msg.data === 'string' && msg.data.startsWith('data:image/jpeg;base64,') && msg.data.length <= MAX_FRAME_BYTES) {
            this._onFrame?.(msg.data);
        }
    }

    _scheduleReconnect(gen) {
        if (this._reconnectId) { GLib.Source.remove(this._reconnectId); this._reconnectId = 0; }
        const delay = this._backoffMs;
        this._backoffMs = Math.min(MAX_BACKOFF_MS, this._backoffMs * 2);
        this._reconnectId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._reconnectId = 0;
            if (gen === this._gen) this._connect(gen);
            return GLib.SOURCE_REMOVE;
        });
    }
}
