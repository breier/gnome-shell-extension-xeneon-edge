// SPDX-License-Identifier: GPL-2.0-or-later
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

export const WIRE_VARINT = 0;
export const WIRE_64BIT = 1;
export const WIRE_BYTES = 2;
export const WIRE_32BIT = 5;

export function readVarint(buf, offset) {
    let result = 0n;
    let shift = 0n;
    let pos = offset;
    while (pos < buf.length && shift < 70n) {
        const byte = buf[pos++];
        result |= BigInt(byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) {
            const num = result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : Number(result & 0xfffffffffffffn);
            return {value: num, bigValue: result, nextOffset: pos};
        }
        shift += 7n;
    }
    throw new Error('Truncated or invalid protobuf varint');
}

export function writeVarint(out, value) {
    let v = BigInt.asUintN(64, BigInt(value));
    while (v >= 0x80n) {
        out.push(Number((v & 0x7fn) | 0x80n));
        v >>= 7n;
    }
    out.push(Number(v));
}

export function readFloat32(buf, offset) {
    if (offset + 4 > buf.length)
        throw new Error('Truncated float32');
    return new DataView(buf.buffer, buf.byteOffset + offset, 4).getFloat32(0, true);
}

export function readFloat64(buf, offset) {
    if (offset + 8 > buf.length)
        throw new Error('Truncated float64');
    return new DataView(buf.buffer, buf.byteOffset + offset, 8).getFloat64(0, true);
}

export function decodeString(bytes) {
    return decoder.decode(bytes);
}

export function decodeFields(buf, onField) {
    if (!(buf instanceof Uint8Array) || buf.length === 0)
        return;
    let pos = 0;
    while (pos < buf.length) {
        const tag = readVarint(buf, pos);
        pos = tag.nextOffset;
        const fieldNo = Number(tag.bigValue >> 3n);
        const wireType = Number(tag.bigValue & 7n);
        if (fieldNo <= 0)
            throw new Error(`Invalid protobuf field number: ${fieldNo}`);

        if (wireType === WIRE_VARINT) {
            const v = readVarint(buf, pos);
            pos = v.nextOffset;
            onField(fieldNo, wireType, v.value);
        } else if (wireType === WIRE_64BIT) {
            if (pos + 8 > buf.length)
                throw new Error('Truncated 64-bit field');
            onField(fieldNo, wireType, buf.subarray(pos, pos + 8));
            pos += 8;
        } else if (wireType === WIRE_BYTES) {
            const len = readVarint(buf, pos);
            pos = len.nextOffset;
            if (len.value < 0 || pos + len.value > buf.length)
                throw new Error('Truncated length-delimited field');
            onField(fieldNo, wireType, buf.subarray(pos, pos + len.value));
            pos += len.value;
        } else if (wireType === WIRE_32BIT) {
            if (pos + 4 > buf.length)
                throw new Error('Truncated 32-bit field');
            onField(fieldNo, wireType, buf.subarray(pos, pos + 4));
            pos += 4;
        } else {
            throw new Error(`Unsupported protobuf wire type: ${wireType}`);
        }
    }
}

export function decodePackedFloats(bytes) {
    const out = [];
    for (let i = 0; i + 4 <= bytes.length; i += 4)
        out.push(readFloat32(bytes, i));
    return out;
}

export function writeTag(out, fieldNo, wireType) {
    writeVarint(out, (fieldNo << 3) | wireType);
}

export function writeString(out, fieldNo, str) {
    const raw = encoder.encode(String(str));
    writeTag(out, fieldNo, WIRE_BYTES);
    writeVarint(out, raw.length);
    for (let i = 0; i < raw.length; i++)
        out.push(raw[i]);
}

export function encodeTriggerActionRequest(actionName, holdMs = 0) {
    const out = [];
    writeString(out, 1, actionName);
    const ms = Math.max(0, Math.min(10000, Math.round(Number(holdMs) || 0)));
    if (ms > 0) {
        writeTag(out, 2, WIRE_VARINT);
        writeVarint(out, ms);
    }
    return new Uint8Array(out);
}

export function decodeTriggerActionResponse(buf) {
    let status = 0;
    let message = '';
    decodeFields(buf, (fieldNo, wireType, val) => {
        if (fieldNo === 1 && wireType === WIRE_VARINT)
            status = val;
        else if (fieldNo === 2 && wireType === WIRE_BYTES)
            message = decodeString(val);
    });
    return {status, message};
}

export function decodeListActionsResponse(buf) {
    const actions = [];
    decodeFields(buf, (fieldNo, wireType, val) => {
        if (fieldNo !== 1 || wireType !== WIRE_BYTES)
            return;
        const action = {name: '', category: '', holdable: false};
        decodeFields(val, (f, wt, v) => {
            if (f === 1 && wt === WIRE_BYTES)
                action.name = decodeString(v);
            else if (f === 2 && wt === WIRE_BYTES)
                action.category = decodeString(v);
            else if (f === 3 && wt === WIRE_VARINT)
                action.holdable = v !== 0;
        });
        if (action.name)
            actions.push(action);
    });
    return actions;
}
