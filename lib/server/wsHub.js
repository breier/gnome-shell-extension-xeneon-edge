// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup?version=3.0';

const MAX_WS_CLIENTS = 8;
const MAX_WS_FRAME_BYTES = 4096;
const VOLUME_THROTTLE_MS = 25;
const MEDIA_THROTTLE_MS = 100;
const MUTE_THROTTLE_MS = 100;
const SC_ACTION_THROTTLE_MS = 100;
const MEDIA_COMMANDS = new Set(['playpause', 'next', 'previous', 'stop']);
const decoder = new TextDecoder('utf-8');

export class WsHub {
    constructor({onMediaCommand, onVolume, onMute, onScAction, onClientCountChanged}) {
        this._onMediaCommand = onMediaCommand;
        this._onVolume = onVolume;
        this._onMute = onMute;
        this._onScAction = onScAction;
        this._onClientCountChanged = onClientCountChanged;
        this._clients = new Set();
        this._signals = new Map();
        this._lastVolTs = 0;
        this._lastMediaTs = 0;
        this._lastMuteTs = 0;
        this._lastScTs = 0;
    }

    get size() {
        return this._clients.size;
    }

    get isFull() {
        return this._clients.size >= MAX_WS_CLIENTS;
    }

    addClient(conn, initialPayloads) {
        if (this.isFull) {
            conn.close(1008, 'Too many clients');
            return;
        }
        conn.set_keepalive_interval(20);
        this._clients.add(conn);
        const msgId = conn.connect('message', (_c, type, gbytes) => {
            if (type === Soup.WebsocketDataType.TEXT && gbytes.get_size() <= MAX_WS_FRAME_BYTES)
                this._handleMessage(decoder.decode(gbytes.toArray()));
        });
        const closeId = conn.connect('closed', () => this.removeClient(conn));
        this._signals.set(conn, [msgId, closeId]);

        for (const payload of initialPayloads) {
            if (payload)
                conn.send_text(JSON.stringify(payload));
        }
        this._onClientCountChanged?.(this._clients.size);
    }

    removeClient(conn) {
        const ids = this._signals.get(conn);
        if (ids) {
            for (const id of ids) {
                if (GObject.signal_handler_is_connected(conn, id))
                    conn.disconnect(id);
            }
            this._signals.delete(conn);
        }
        if (this._clients.delete(conn))
            this._onClientCountChanged?.(this._clients.size);
    }

    broadcast(obj) {
        if (!this._clients.size)
            return;
        const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
        for (const client of this._clients) {
            if (client.get_state() === Soup.WebsocketState.OPEN)
                client.send_text(text);
        }
    }

    closeAll() {
        for (const conn of Array.from(this._clients)) {
            this.removeClient(conn);
            if (conn.get_state() === Soup.WebsocketState.OPEN)
                conn.close(1000, null);
        }
        this._clients.clear();
    }

    _handleMessage(raw) {
        let msg;
        try {
            msg = JSON.parse(raw);
        } catch (e) {
            console.warn(`[xeneon-edge] Invalid WS frame: ${e.message}`);
            return;
        }
        if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string')
            return;

        const now = GLib.get_monotonic_time() / 1000;
        if (msg.t === 'media' && typeof msg.cmd === 'string' && MEDIA_COMMANDS.has(msg.cmd)) {
            if (now - this._lastMediaTs >= MEDIA_THROTTLE_MS) {
                this._lastMediaTs = now;
                this._onMediaCommand?.(msg.cmd);
            }
        } else if (msg.t === 'volume' && typeof msg.value === 'number' && Number.isFinite(msg.value)) {
            if (now - this._lastVolTs >= VOLUME_THROTTLE_MS) {
                this._lastVolTs = now;
                this._onVolume?.(msg.value);
            }
        } else if (msg.t === 'mute') {
            if (now - this._lastMuteTs >= MUTE_THROTTLE_MS) {
                this._lastMuteTs = now;
                this._onMute?.();
            }
        } else if (msg.t === 'sc_action' && typeof msg.action === 'string') {
            if (now - this._lastScTs >= SC_ACTION_THROTTLE_MS) {
                this._lastScTs = now;
                const holdMs = typeof msg.holdMs === 'number' && Number.isFinite(msg.holdMs) ? msg.holdMs : 0;
                this._onScAction?.(msg.action, holdMs);
            }
        }
    }
}
