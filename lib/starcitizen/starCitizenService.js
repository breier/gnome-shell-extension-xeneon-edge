// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

import {H2cGrpcClient} from './h2cGrpcClient.js';
import {decodeListActionsResponse, decodeTriggerActionResponse, encodeTriggerActionRequest} from './protoWire.js';
import {decodeTelemetryFrame} from './telemetryDecoder.js';

const SERVICE_PREFIX = '/sc.game.telemetry.v1.GameTelemetryService/';
const THROTTLE_MS = 200;
const MIN_BACKOFF_MS = 2000;
const MAX_BACKOFF_MS = 10000;
const AUTH_BACKOFF_MS = 10000;
const ACTION_RE = /^[A-Za-z0-9_]{1,64}$/;
const MAX_HOLD_MS = 10000;
const MAX_INFLIGHT_ACTIONS = 4;
const MAX_CATALOG_ACTIONS = 256;
const ACTION_COOLDOWN_MS = 150;
const ACTION_STATUS = ['UNSPECIFIED', 'OK', 'UNKNOWN_ACTION', 'MAP_INACTIVE', 'RATE_LIMITED', 'FAILED', 'HOLD_NOT_ALLOWED', 'FILTERED'];
const contextKey = f => `${f?.game?.state || ''}|${f?.vehicle?.name || ''}|${f?.actor?.state?.locomotion || ''}|${f?.actor?.state?.operatorMode || ''}|${f?.vehicle?.quantum?.state || ''}`;

export class StarCitizenService {
    constructor({onState, onActionResult, clientFactory = null}) {
        this._onState = onState;
        this._onActionResult = onActionResult;
        this._clientFactory = clientFactory || (({port, passphrase, onDisconnect}) => new H2cGrpcClient({host: '127.0.0.1', port, passphrase, onDisconnect}));
        this._cfg = {enabled: false, port: 2942, passphrase: ''};
        this._hasClients = false;
        this._client = null;
        this._status = 'disabled';
        this._error = '';
        this._frame = null;
        this._actionsEnabled = false;
        this._allowedActions = new Set();
        this._actionCatalog = [];
        this._backoffMs = MIN_BACKOFF_MS;
        this._reconnectId = 0;
        this._lastEmitMs = 0;
        this._lastCtxKey = '';
        this._gen = 0;
        this._inflightActions = 0;
        this._lastActionTs = new Map();
    }

    configure({enabled, port, passphrase}) {
        const nextPort = Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 2942;
        const nextPass = typeof passphrase === 'string' ? passphrase.trim() : '';
        const nextEnabled = Boolean(enabled);
        if (nextEnabled === this._cfg.enabled && nextPort === this._cfg.port && nextPass === this._cfg.passphrase) return;
        this._cfg = {enabled: nextEnabled, port: nextPort, passphrase: nextPass};
        this._backoffMs = MIN_BACKOFF_MS;
        this._syncConnection();
    }

    setClientsConnected(hasClients) {
        const next = Boolean(hasClients);
        if (next === this._hasClients) return;
        this._hasClients = next;
        this._syncConnection();
    }

    snapshot() {
        return {status: this._status, error: this._error, frame: this._frame, actionsEnabled: this._actionsEnabled, actions: Array.from(this._allowedActions), actionCatalog: this._actionCatalog};
    }

    async triggerAction(actionName, holdMs = 0) {
        const name = String(actionName || '');
        if (!ACTION_RE.test(name))
            return this._emitAction('', false, 'INVALID', 'Invalid action name');
        if (!this._client || this._status !== 'connected')
            return this._emitAction(name, false, 'OFFLINE', 'Telemetry offline');
        if (this._allowedActions.size > 0 && !this._allowedActions.has(name))
            return this._emitAction(name, false, 'UNKNOWN_ACTION', 'Action unavailable');
        const now = GLib.get_monotonic_time() / 1000;
        if (this._inflightActions >= MAX_INFLIGHT_ACTIONS || now - (this._lastActionTs.get(name) || 0) < ACTION_COOLDOWN_MS)
            return this._emitAction(name, false, 'RATE_LIMITED', 'Too many actions');
        this._lastActionTs.set(name, now);
        if (this._lastActionTs.size > 64)
            this._lastActionTs.clear();
        const ms = Math.max(0, Math.min(MAX_HOLD_MS, Math.round(Number(holdMs) || 0)));
        this._inflightActions++;
        try {
            const res = await this._client.unaryCall(`${SERVICE_PREFIX}TriggerGameAction`, encodeTriggerActionRequest(name, ms), 4000);
            if (res.grpcStatus !== 0 || !res.messages.length) return this._emitAction(name, false, `GRPC_${res.grpcStatus}`, res.grpcMessage || 'Action failed');
            const decoded = decodeTriggerActionResponse(res.messages[0]);
            this._emitAction(name, decoded.status === 1, ACTION_STATUS[decoded.status] || `STATUS_${decoded.status}`, decoded.message);
        } catch (e) { this._emitAction(name, false, 'ERROR', e.message); }
        finally { this._inflightActions = Math.max(0, this._inflightActions - 1); }
    }

    stop() {
        this._gen++;
        if (this._reconnectId) { GLib.Source.remove(this._reconnectId); this._reconnectId = 0; }
        const client = this._client; this._client = null; client?.close();
    }

    destroy() { this._hasClients = false; this.stop(); this._onState = null; this._onActionResult = null; }

    _emitAction(action, ok, status, message) { this._onActionResult?.({action, ok, status, message}); }

    _syncConnection() {
        this.stop();
        if (!this._cfg.enabled)
            return this._setStatus('disabled', '', null);
        if (!this._cfg.passphrase)
            return this._setStatus('no_passphrase', 'Enter telemetry passphrase in Preferences → Widgets', null);
        if (this._hasClients)
            this._connectAttempt();
    }

    async _connectAttempt() {
        if (!this._cfg.enabled || !this._cfg.passphrase || !this._hasClients)
            return;
        const gen = ++this._gen;
        this._setStatus('connecting', '');
        const client = this._clientFactory({
            port: this._cfg.port,
            passphrase: this._cfg.passphrase,
            onDisconnect: () => { if (gen === this._gen) this._scheduleRetry(false, 'Connection closed'); },
        });
        this._client = client;
        try {
            await client.connect();
        } catch (e) {
            if (gen === this._gen)
                this._scheduleRetry(false, e.message);
            return;
        }
        if (gen !== this._gen)
            return client.close();
        await this._fetchActions(client, gen);
        if (gen !== this._gen)
            return;
        client.openServerStream(`${SERVICE_PREFIX}TelemetryStream`, new Uint8Array(0), {
            onMessage: bytes => this._handleTelemetryBytes(gen, bytes),
            onClose: ({grpcStatus, grpcMessage}) => {
                if (gen !== this._gen)
                    return;
                const authFail = grpcStatus === 16 || grpcStatus === 8;
                this._scheduleRetry(authFail, grpcMessage || (authFail ? 'Invalid passphrase' : 'Stream closed'));
            },
        });
    }

    async _fetchActions(client, gen) {
        try {
            const res = await client.unaryCall(`${SERVICE_PREFIX}ListTriggerableActions`, new Uint8Array(0), 2500);
            if (gen === this._gen && res.grpcStatus === 0 && res.messages.length) {
                const actions = decodeListActionsResponse(res.messages[0]).slice(0, MAX_CATALOG_ACTIONS);
                this._actionCatalog = actions;
                this._allowedActions = new Set(actions.map(a => a.name));
                this._actionsEnabled = actions.length > 0;
            }
        } catch (e) {
            if (gen === this._gen) this._actionsEnabled = false;
            console.warn(`[xeneon-edge] SC ListTriggerableActions failed: ${e.message}`);
        }
    }

    _handleTelemetryBytes(gen, bytes) {
        if (gen !== this._gen) return;
        let frame;
        try { frame = decodeTelemetryFrame(bytes); } catch (e) {
            console.warn(`[xeneon-edge] SC telemetry decode failed: ${e.message}`);
            return;
        }
        this._backoffMs = MIN_BACKOFF_MS;
        this._frame = frame;
        const now = GLib.get_monotonic_time() / 1000;
        const key = contextKey(frame);
        const becameConnected = this._status !== 'connected';
        this._status = 'connected';
        this._error = '';
        if (becameConnected || key !== this._lastCtxKey || now - this._lastEmitMs >= THROTTLE_MS) {
            this._lastCtxKey = key;
            this._lastEmitMs = now;
            this._onState?.(this.snapshot());
        }
    }

    _scheduleRetry(isAuthError, message) {
        this.stop();
        if (!this._cfg.enabled || !this._cfg.passphrase || !this._hasClients)
            return;
        const delay = isAuthError ? AUTH_BACKOFF_MS : this._backoffMs;
        if (!isAuthError)
            this._backoffMs = Math.min(MAX_BACKOFF_MS, this._backoffMs * 2);
        this._setStatus(isAuthError ? 'auth_error' : 'offline', message || '');
        if (this._reconnectId) { GLib.Source.remove(this._reconnectId); this._reconnectId = 0; }
        this._reconnectId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._reconnectId = 0;
            this._connectAttempt();
            return GLib.SOURCE_REMOVE;
        });
    }

    _setStatus(status, error, frame = this._frame) {
        this._status = status;
        this._error = error || '';
        this._frame = frame;
        this._onState?.(this.snapshot());
    }
}
