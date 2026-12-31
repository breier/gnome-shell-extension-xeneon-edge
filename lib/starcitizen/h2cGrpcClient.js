// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    CLIENT_PREFACE, FLAG_ACK, FLAG_END_HEADERS, FLAG_END_STREAM,
    FRAME_CONTINUATION, FRAME_DATA, FRAME_GOAWAY, FRAME_HEADERS,
    FRAME_PING, FRAME_RST_STREAM, FRAME_SETTINGS, MAX_FRAME_LEN, MAX_GRPC_MSG_BYTES,
    buildFrame, buildGrpcPayload, buildSettingsFrame, buildWindowUpdate,
    concatBytes, drainGrpcMessages, drainHttp2Frames, stripPadding,
} from './h2cFrames.js';
import {decodeHeaderBlock, encodeGrpcHeaders} from './hpack.js';

const MAX_STREAMS = 16;
const MAX_HEADER_BLOCK_BYTES = 65536;

export class H2cGrpcClient {
    constructor({host = '127.0.0.1', port, passphrase = '', onDisconnect = null}) {
        this._host = host; this._port = port; this._passphrase = passphrase; this._onDisconnect = onDisconnect;
        this._cancellable = new Gio.Cancellable();
        this._conn = this._in = this._out = this._pendingHdr = null;
        this._nextStreamId = 1;
        this._streams = new Map();
        this._rxBuf = new Uint8Array(0);
    }

    connect() {
        return new Promise((resolve, reject) => {
            const client = new Gio.SocketClient({timeout: 5});
            client.connect_to_host_async(this._host, this._port, this._cancellable, (c, res) => {
                try {
                    const conn = c.connect_to_host_finish(res);
                    if (this._cancellable.is_cancelled()) {
                        conn.close(null);
                        reject(new Error('Client closed'));
                        return;
                    }
                    this._conn = conn;
                    this._in = conn.get_input_stream();
                    this._out = conn.get_output_stream();
                    this._writeRaw(CLIENT_PREFACE);
                    this._writeRaw(buildSettingsFrame());
                    this._readLoop();
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    openServerStream(path, payloadBytes, {onMessage, onClose}) {
        if (this._cancellable.is_cancelled() || !this._out || this._streams.size >= MAX_STREAMS) {
            onClose?.({grpcStatus: this._streams.size >= MAX_STREAMS ? 8 : 14, grpcMessage: 'Unavailable'});
            return null;
        }
        const id = this._nextStreamId;
        this._nextStreamId += 2;
        this._streams.set(id, {id, buf: new Uint8Array(0), grpcStatus: null, grpcMessage: '', onMessage, onClose, done: false});
        const hdrBlock = encodeGrpcHeaders({authority: `${this._host}:${this._port}`, path, passphrase: this._passphrase});
        const ok = this._writeRaw(buildFrame(FRAME_HEADERS, FLAG_END_HEADERS, id, hdrBlock)) &&
            this._writeRaw(buildFrame(FRAME_DATA, FLAG_END_STREAM, id, buildGrpcPayload(payloadBytes)));
        return ok && this._streams.has(id) ? id : null;
    }

    unaryCall(path, payloadBytes, timeoutMs = 4000) {
        return new Promise((resolve, reject) => {
            let timerId = 0, settled = false;
            const messages = [];
            const finish = (err, res) => {
                if (settled) return;
                settled = true;
                if (timerId) GLib.Source.remove(timerId);
                timerId = 0;
                err ? reject(err) : resolve(res);
            };
            const id = this.openServerStream(path, payloadBytes, {onMessage: m => messages.push(m), onClose: info => finish(null, {messages, ...info})});
            if (!id) return finish(new Error('Disconnected'));
            if (settled) return;
            timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
                timerId = 0;
                this._closeStream(id, {grpcStatus: 4, grpcMessage: 'Deadline exceeded'});
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    close() {
        if (this._cancellable.is_cancelled()) return;
        this._cancellable.cancel();
        this._pendingHdr = null;
        for (const id of Array.from(this._streams.keys()))
            this._closeStream(id, {grpcStatus: 14, grpcMessage: 'Closed'});
        try { this._conn?.close(null); } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CLOSED))
                console.warn(`[xeneon-edge] SC socket close failed: ${e.message}`);
        }
        this._conn = this._in = this._out = null;
    }

    _writeRaw(bytes) {
        if (this._cancellable.is_cancelled() || !this._out) return false;
        try { this._out.write_all(bytes, this._cancellable); return true; } catch (e) {
            if (!this._cancellable.is_cancelled()) this._handleDisconnect(e.message);
            return false;
        }
    }

    _readLoop() {
        if (this._cancellable.is_cancelled() || !this._in)
            return;
        this._in.read_bytes_async(16384, GLib.PRIORITY_DEFAULT, this._cancellable, (ins, res) => {
            try {
                const gbytes = ins.read_bytes_finish(res);
                if (!gbytes || gbytes.get_size() === 0)
                    return this._handleDisconnect('EOF');
                const nextRx = concatBytes(this._rxBuf, gbytes.toArray());
                if (nextRx.length > MAX_FRAME_LEN * 2)
                    return this._handleDisconnect('RX buffer overflow');
                this._rxBuf = drainHttp2Frames(nextRx, (t, f, id, p) => this._dispatchFrame(t, f, id, p), msg => this._handleDisconnect(msg));
                this._readLoop();
            } catch (e) {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) && !this._cancellable.is_cancelled())
                    this._handleDisconnect(e.message);
            }
        });
    }

    _dispatchFrame(type, flags, streamId, payload) {
        if (this._pendingHdr && (type !== FRAME_CONTINUATION || this._pendingHdr.streamId !== streamId))
            return this._handleDisconnect('Protocol error');
        if (type === FRAME_SETTINGS && !(flags & FLAG_ACK)) {
            this._writeRaw(buildFrame(FRAME_SETTINGS, FLAG_ACK, 0));
        } else if (type === FRAME_PING && !(flags & FLAG_ACK) && payload.length === 8) {
            this._writeRaw(buildFrame(FRAME_PING, FLAG_ACK, 0, payload));
        } else if (type === FRAME_HEADERS) {
            const block = stripPadding(flags, payload, true);
            if (block.length > MAX_HEADER_BLOCK_BYTES)
                return this._handleDisconnect('Header block too large');
            if (flags & FLAG_END_HEADERS)
                this._applyHeaderBlock(streamId, block, Boolean(flags & FLAG_END_STREAM));
            else
                this._pendingHdr = {streamId, block, endStream: Boolean(flags & FLAG_END_STREAM)};
        } else if (type === FRAME_CONTINUATION && this._pendingHdr?.streamId === streamId) {
            const block = concatBytes(this._pendingHdr.block, payload);
            if (block.length > MAX_HEADER_BLOCK_BYTES)
                return this._handleDisconnect('Header block too large');
            this._pendingHdr.block = block;
            if (flags & FLAG_END_HEADERS) {
                const {endStream} = this._pendingHdr;
                this._pendingHdr = null;
                this._applyHeaderBlock(streamId, block, endStream);
            }
        } else if (type === FRAME_DATA) {
            if (payload.length > 0) {
                this._writeRaw(buildWindowUpdate(0, payload.length));
                this._writeRaw(buildWindowUpdate(streamId, payload.length));
            }
            const stream = this._streams.get(streamId);
            if (!stream)
                return;
            const nextBuf = concatBytes(stream.buf, stripPadding(flags, payload));
            if (nextBuf.length > MAX_GRPC_MSG_BYTES + 16)
                return this._closeStream(stream.id, {grpcStatus: 8, grpcMessage: 'Stream buffer overflow'});
            stream.buf = nextBuf;
            drainGrpcMessages(stream, stream.onMessage, msg => this._closeStream(stream.id, {grpcStatus: 13, grpcMessage: msg}));
            if (flags & FLAG_END_STREAM)
                this._closeStream(streamId, {grpcStatus: stream.grpcStatus ?? 0, grpcMessage: stream.grpcMessage});
        } else if (type === FRAME_RST_STREAM) {
            const code = payload.length >= 4 ? (payload[3] | (payload[2] << 8)) : 0;
            this._closeStream(streamId, {grpcStatus: code === 0 ? 1 : 14, grpcMessage: `RST_STREAM(${code})`});
        } else if (type === FRAME_GOAWAY) {
            this._handleDisconnect('GOAWAY');
        }
    }

    _applyHeaderBlock(streamId, block, endStream) {
        const stream = this._streams.get(streamId);
        if (!stream) return;
        let headers;
        try { headers = decodeHeaderBlock(block); } catch (e) {
            return this._closeStream(streamId, {grpcStatus: 13, grpcMessage: `HPACK error: ${e.message}`});
        }
        if (headers['grpc-status'] !== undefined) stream.grpcStatus = Number.parseInt(headers['grpc-status'], 10);
        if (headers['grpc-message'] !== undefined) stream.grpcMessage = headers['grpc-message'];
        if (endStream) this._closeStream(streamId, {grpcStatus: stream.grpcStatus ?? 0, grpcMessage: stream.grpcMessage});
    }

    _closeStream(streamId, info) {
        const stream = this._streams.get(streamId);
        if (!stream || stream.done) return;
        stream.done = true;
        this._streams.delete(streamId);
        stream.onClose?.(info);
    }

    _handleDisconnect(reason) {
        if (this._cancellable.is_cancelled()) return;
        this.close();
        this._onDisconnect?.(reason);
    }
}
