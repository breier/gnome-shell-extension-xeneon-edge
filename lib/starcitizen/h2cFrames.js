// SPDX-License-Identifier: GPL-2.0-or-later
export const CLIENT_PREFACE = new TextEncoder().encode('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n');
export const FRAME_DATA = 0x0;
export const FRAME_HEADERS = 0x1;
export const FRAME_RST_STREAM = 0x3;
export const FRAME_SETTINGS = 0x4;
export const FRAME_PING = 0x6;
export const FRAME_GOAWAY = 0x7;
export const FRAME_WINDOW_UPDATE = 0x8;
export const FRAME_CONTINUATION = 0x9;

export const FLAG_END_STREAM = 0x1;
export const FLAG_ACK = 0x1;
export const FLAG_END_HEADERS = 0x4;
export const FLAG_PADDED = 0x8;
export const FLAG_PRIORITY = 0x20;

export const WINDOW_SIZE = 262144;
export const MAX_FRAME_LEN = 1048576;
export const MAX_GRPC_MSG_BYTES = 1048576;

export function buildFrame(type, flags, streamId, payload) {
    const body = payload || new Uint8Array(0);
    const out = new Uint8Array(9 + body.length);
    out[0] = (body.length >>> 16) & 0xff;
    out[1] = (body.length >>> 8) & 0xff;
    out[2] = body.length & 0xff;
    out[3] = type;
    out[4] = flags;
    out[5] = (streamId >>> 24) & 0x7f;
    out[6] = (streamId >>> 16) & 0xff;
    out[7] = (streamId >>> 8) & 0xff;
    out[8] = streamId & 0xff;
    out.set(body, 9);
    return out;
}

export function buildGrpcPayload(msgBytes) {
    const out = new Uint8Array(5 + msgBytes.length);
    out[0] = 0;
    const len = msgBytes.length;
    out[1] = (len >>> 24) & 0xff;
    out[2] = (len >>> 16) & 0xff;
    out[3] = (len >>> 8) & 0xff;
    out[4] = len & 0xff;
    out.set(msgBytes, 5);
    return out;
}

export function buildSettingsFrame() {
    const p = new Uint8Array(12);
    // HEADER_TABLE_SIZE (1) = 0, INITIAL_WINDOW_SIZE (4) = WINDOW_SIZE
    p[1] = 1;
    p[7] = 4;
    p[8] = (WINDOW_SIZE >>> 24) & 0xff;
    p[9] = (WINDOW_SIZE >>> 16) & 0xff;
    p[10] = (WINDOW_SIZE >>> 8) & 0xff;
    p[11] = WINDOW_SIZE & 0xff;
    return buildFrame(FRAME_SETTINGS, 0, 0, p);
}

export function buildWindowUpdate(streamId, inc) {
    const p = new Uint8Array(4);
    p[0] = (inc >>> 24) & 0x7f;
    p[1] = (inc >>> 16) & 0xff;
    p[2] = (inc >>> 8) & 0xff;
    p[3] = inc & 0xff;
    return buildFrame(FRAME_WINDOW_UPDATE, 0, streamId, p);
}

export function concatBytes(a, b) {
    if (!a.length)
        return b;
    if (!b.length)
        return a;
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
}

export function stripPadding(flags, payload, allowPriority = false) {
    let start = 0;
    let end = payload.length;
    if (flags & FLAG_PADDED) {
        const pad = payload[0] || 0;
        start = 1;
        end = Math.max(start, end - pad);
    }
    if (allowPriority && (flags & FLAG_PRIORITY))
        start = Math.min(end, start + 5);
    return payload.subarray(start, end);
}

export function drainHttp2Frames(rxBuf, onFrame, onError) {
    let buf = rxBuf;
    while (buf.length >= 9) {
        const len = (buf[0] << 16) | (buf[1] << 8) | buf[2];
        if (len > MAX_FRAME_LEN) {
            onError('HTTP/2 frame too large');
            return new Uint8Array(0);
        }
        if (buf.length < 9 + len)
            return buf;
        const type = buf[3];
        const flags = buf[4];
        const streamId = ((buf[5] & 0x7f) << 24) | (buf[6] << 16) | (buf[7] << 8) | buf[8];
        const payload = buf.subarray(9, 9 + len);
        buf = buf.subarray(9 + len);
        onFrame(type, flags, streamId, payload);
    }
    return buf;
}

export function drainGrpcMessages(stream, onMessage, onError) {
    while (stream.buf.length >= 5) {
        const len = ((stream.buf[1] << 24) >>> 0) + (stream.buf[2] << 16) + (stream.buf[3] << 8) + stream.buf[4];
        if (stream.buf[0] !== 0 || len > MAX_GRPC_MSG_BYTES) {
            onError('Unsupported gRPC frame');
            return;
        }
        if (stream.buf.length < 5 + len)
            return;
        const msg = stream.buf.subarray(5, 5 + len);
        stream.buf = stream.buf.subarray(5 + len);
        onMessage?.(msg);
    }
}
