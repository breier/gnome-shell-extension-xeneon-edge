// SPDX-License-Identifier: GPL-2.0-or-later
import {hasValidImageMagic, isPrivateOrLocalHost} from '../../lib/media/artLoader.js';
import {decodeHeaderBlock} from '../../lib/starcitizen/hpack.js';
import {WIRE_BYTES, decodeFields, writeTag, writeVarint} from '../../lib/starcitizen/protoWire.js';
import {sanitizeWidgetSettings, validateSettingSchema} from '../../lib/widgets/widgetSettings.js';
import {assert, assertEquals, test} from '../harness.js';

test('security: artLoader blocks private/local SSRF hosts and validates image magic bytes', () => {
    for (const bad of [
        '127.0.0.1', '127.1', '0177.0.0.1', 'localhost', 'sub.localhost', 'foo.local', 'svc.internal',
        '169.254.169.254', '10.0.0.1', '172.16.5.4', '192.168.1.10', '224.0.0.1',
        '::1', '0:0:0:0:0:0:0:1', 'fc00::1', 'fe80::1', 'febf::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
        '2130706433', '0x7f000001',
    ])
        assert(isPrivateOrLocalHost(bad), `blocks ${bad}`);
    for (const ok of ['i.scdn.co', 'coverartarchive.org', 'fcdn.example.com', 'fdroid.org', '8.8.8.8'])
        assert(!isPrivateOrLocalHost(ok), `allows ${ok}`);

    assert(hasValidImageMagic(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'PNG accepted');
    assert(hasValidImageMagic(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'JPEG accepted');
    assert(hasValidImageMagic(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0])), 'GIF accepted');
    assert(hasValidImageMagic(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'WebP accepted');
    assert(!hasValidImageMagic(new TextEncoder().encode('<svg onload=alert(1)>')), 'SVG rejected');
    assert(!hasValidImageMagic(new TextEncoder().encode('-----BEGIN OPENSSH PRIVATE KEY-----')), 'SSH key rejected');
});

test('security: hpack rejects excessive header counts and returns null-prototype map', () => {
    const headers = decodeHeaderBlock(new Uint8Array([0x83]));
    assertEquals(Object.getPrototypeOf(headers), null, 'headers map has null prototype');
    const tooMany = new Uint8Array(70).fill(0x83);
    let threw = false;
    try {
        decodeHeaderBlock(tooMany);
    } catch (e) {
        threw = e.message.includes('Too many');
    }
    assert(threw, 'header count capped');
});

test('security: sensor setting validates safe IDs and rejects traversal', () => {
    const seen = new Set();
    const res = validateSettingSchema({key: 'gpuTemp', label: 'GPU Temp', type: 'sensor', kind: 'temp', default: 'auto'}, seen);
    assert(Boolean(res.setting), 'valid sensor schema accepted');
    assertEquals(sanitizeWidgetSettings([res.setting], {gpuTemp: 'amdgpu:0000:03:00.0:temp2'}), {gpuTemp: 'amdgpu:0000:03:00.0:temp2'}, 'valid sensor id kept');
    assertEquals(sanitizeWidgetSettings([res.setting], {gpuTemp: '../../etc/passwd'}), {gpuTemp: 'auto'}, 'traversal rejected to default');
    assertEquals(sanitizeWidgetSettings([res.setting], {gpuTemp: '/sys/class/hwmon/hwmon0/temp1_input'}), {gpuTemp: 'auto'}, 'raw path rejected to default');
    for (const badKey of [undefined, null, true, 123])
        assert(Boolean(validateSettingSchema({key: badKey, label: 'Bad', type: 'boolean', default: false}, new Set()).error), `rejects non-string key ${String(badKey)}`);
});

test('security: protoWire rejects >53-bit length-delimited varint wrap-around', () => {
    const out = [];
    writeTag(out, 1, WIRE_BYTES);
    writeVarint(out, 2n ** 53n);
    let threw = false;
    try { decodeFields(new Uint8Array(out), () => {}); } catch (e) { threw = e.message.includes('Truncated'); }
    assert(threw, 'rejects wrapped >53-bit length varint');
});
