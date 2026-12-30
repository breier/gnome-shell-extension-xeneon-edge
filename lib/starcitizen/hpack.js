// SPDX-License-Identifier: GPL-2.0-or-later
import {decodeHuffman} from './hpackHuffman.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');
const MAX_HEADERS = 64;
const MAX_HEADER_LEN = 4096;

const STATIC_TABLE = [
    null,
    [':authority', ''], [':method', 'GET'], [':method', 'POST'], [':path', '/'], [':path', '/index.html'],
    [':scheme', 'http'], [':scheme', 'https'], [':status', '200'], [':status', '204'], [':status', '206'],
    [':status', '304'], [':status', '400'], [':status', '404'], [':status', '500'], ['accept-charset', ''],
    ['accept-encoding', 'gzip, deflate'], ['accept-language', ''], ['accept-ranges', ''], ['accept', ''],
    ['access-control-allow-origin', ''], ['age', ''], ['allow', ''], ['authorization', ''],
    ['cache-control', ''], ['content-disposition', ''], ['content-encoding', ''], ['content-language', ''],
    ['content-length', ''], ['content-location', ''], ['content-range', ''], ['content-type', ''],
    ['cookie', ''], ['date', ''], ['etag', ''], ['expect', ''], ['expires', ''], ['from', ''],
    ['host', ''], ['if-match', ''], ['if-modified-since', ''], ['if-none-match', ''], ['if-range', ''],
    ['if-unmodified-since', ''], ['last-modified', ''], ['link', ''], ['location', ''], ['max-forwards', ''],
    ['proxy-authenticate', ''], ['proxy-authorization', ''], ['range', ''], ['referer', ''], ['refresh', ''],
    ['retry-after', ''], ['server', ''], ['set-cookie', ''], ['strict-transport-security', ''],
    ['transfer-encoding', ''], ['user-agent', ''], ['vary', ''], ['via', ''], ['www-authenticate', ''],
];

function writeInt(out, value, prefixBits, mask) {
    const maxPrefix = (1 << prefixBits) - 1;
    if (value < maxPrefix) {
        out.push(mask | value);
        return;
    }
    out.push(mask | maxPrefix);
    let rem = value - maxPrefix;
    while (rem >= 128) {
        out.push((rem & 0x7f) | 0x80);
        rem >>>= 7;
    }
    out.push(rem);
}

function writeString(out, str) {
    const raw = encoder.encode(str);
    writeInt(out, raw.length, 7, 0x00);
    for (let i = 0; i < raw.length; i++)
        out.push(raw[i]);
}

function readInt(buf, pos, prefixBits) {
    const maxPrefix = (1 << prefixBits) - 1;
    let value = buf[pos++] & maxPrefix;
    if (value < maxPrefix)
        return {value, pos};
    let shift = 0;
    while (pos < buf.length && shift < 28) {
        const b = buf[pos++];
        value += (b & 0x7f) << shift;
        if ((b & 0x80) === 0)
            return {value, pos};
        shift += 7;
    }
    throw new Error('Truncated HPACK integer');
}

function readString(buf, pos) {
    if (pos >= buf.length)
        throw new Error('Truncated HPACK string');
    const huffman = (buf[pos] & 0x80) !== 0;
    const lenRes = readInt(buf, pos, 7);
    pos = lenRes.pos;
    if (lenRes.value > MAX_HEADER_LEN || pos + lenRes.value > buf.length)
        throw new Error('Invalid or oversized HPACK string');
    const raw = buf.subarray(pos, pos + lenRes.value);
    const bytes = huffman ? new Uint8Array(decodeHuffman(raw)) : raw;
    return {value: decoder.decode(bytes), pos: pos + lenRes.value};
}

export function encodeGrpcHeaders({authority, path, passphrase = ''}) {
    const out = [0x83, 0x86]; // :method: POST, :scheme: http
    writeInt(out, 4, 4, 0x00); // :path
    writeString(out, path);
    writeInt(out, 1, 4, 0x00); // :authority
    writeString(out, authority);
    writeInt(out, 31, 4, 0x00); // content-type: application/grpc
    writeString(out, 'application/grpc');
    out.push(0x00); // te: trailers
    writeString(out, 'te');
    writeString(out, 'trailers');
    if (passphrase) {
        writeInt(out, 23, 4, 0x10); // never-indexed authorization
        writeString(out, `Bearer ${passphrase}`);
    }
    return new Uint8Array(out);
}

export function decodeHeaderBlock(buf) {
    const headers = Object.create(null);
    let pos = 0;
    let count = 0;
    while (pos < buf.length) {
        if (++count > MAX_HEADERS)
            throw new Error('Too many HPACK headers');
        const first = buf[pos];
        if (first & 0x80) {
            const idx = readInt(buf, pos, 7);
            pos = idx.pos;
            const entry = STATIC_TABLE[idx.value];
            if (entry)
                headers[entry[0]] = entry[1];
        } else if ((first & 0xc0) === 0x40) {
            const idx = readInt(buf, pos, 6);
            pos = idx.pos;
            let name = STATIC_TABLE[idx.value]?.[0] || '';
            if (idx.value === 0) {
                const n = readString(buf, pos);
                name = n.value.toLowerCase();
                pos = n.pos;
            }
            const v = readString(buf, pos);
            pos = v.pos;
            if (name)
                headers[name] = v.value;
        } else if ((first & 0xe0) === 0x20) {
            pos = readInt(buf, pos, 5).pos;
        } else {
            const idx = readInt(buf, pos, 4);
            pos = idx.pos;
            let name = STATIC_TABLE[idx.value]?.[0] || '';
            if (idx.value === 0) {
                const n = readString(buf, pos);
                name = n.value.toLowerCase();
                pos = n.pos;
            }
            const v = readString(buf, pos);
            pos = v.pos;
            if (name)
                headers[name] = v.value;
        }
    }
    return headers;
}
