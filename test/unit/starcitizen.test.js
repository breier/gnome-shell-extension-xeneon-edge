// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {FLAG_ACK, FLAG_END_HEADERS, FLAG_END_STREAM, FRAME_DATA, FRAME_HEADERS, FRAME_SETTINGS, buildFrame, buildGrpcPayload, concatBytes} from '../../lib/starcitizen/h2cFrames.js';
import {decodeHeaderBlock, encodeGrpcHeaders} from '../../lib/starcitizen/hpack.js';
import {encodeHuffman} from '../../lib/starcitizen/hpackHuffman.js';
import {WIRE_32BIT, WIRE_64BIT, WIRE_BYTES, WIRE_VARINT, decodeListActionsResponse, decodeTriggerActionResponse, encodeTriggerActionRequest, writeString, writeTag, writeVarint} from '../../lib/starcitizen/protoWire.js';
import {StarCitizenService} from '../../lib/starcitizen/starCitizenService.js';
import {decodeTelemetryFrame} from '../../lib/starcitizen/telemetryDecoder.js';
import {groupActionCatalog, humanizeActionName, normalizeCatalog, parseBlockedActions, resolveModeButtons} from '../../web/widgets/starcitizen/actions.js';
import {esc, faceArcStyle, fmtAlt, fmtEta, hasCriticalTelemetry} from '../../web/widgets/starcitizen/views.js';
import {deriveContext, resolveMode} from '../../web/widgets/starcitizen/widget.js';
import {wait} from '../fixtures.js';
import {assert, assertEquals, test} from '../harness.js';

const encoder = new TextEncoder();

function msg(fn) {
    const out = [];
    fn(out);
    return new Uint8Array(out);
}
function writeBytes(out, fieldNo, bytes) {
    writeTag(out, fieldNo, WIRE_BYTES);
    writeVarint(out, bytes.length);
    for (let i = 0; i < bytes.length; i++)
        out.push(bytes[i]);
}
function writeFloat(out, fieldNo, val) {
    writeTag(out, fieldNo, WIRE_32BIT);
    const ab = new ArrayBuffer(4);
    new DataView(ab).setFloat32(0, val, true);
    new Uint8Array(ab).forEach(b => out.push(b));
}
function writeDouble(out, fieldNo, val) {
    writeTag(out, fieldNo, WIRE_64BIT);
    const ab = new ArrayBuffer(8);
    new DataView(ab).setFloat64(0, val, true);
    new Uint8Array(ab).forEach(b => out.push(b));
}
function writeBool(out, fieldNo, val) {
    writeTag(out, fieldNo, WIRE_VARINT);
    writeVarint(out, val ? 1 : 0);
}
function writeEnum(out, fieldNo, val) {
    writeTag(out, fieldNo, WIRE_VARINT);
    writeVarint(out, val);
}
function writePackedFloats(out, fieldNo, vals) {
    const ab = new ArrayBuffer(vals.length * 4);
    const dv = new DataView(ab);
    vals.forEach((v, i) => dv.setFloat32(i * 4, v, true));
    writeBytes(out, fieldNo, new Uint8Array(ab));
}

function encodeSampleTelemetry() {
    const gauge = (c, m) => msg(o => { writeFloat(o, 1, c); writeFloat(o, 2, m); });
    const avail = (e, a) => msg(o => { writeBool(o, 1, e); writeBool(o, 2, a); });
    const loc = name => msg(o => writeString(o, 2, name));
    const flight = msg(o => {
        writeBytes(o, 1, msg(s => { writeBool(s, 1, false); writeEnum(s, 2, 3); writeEnum(s, 3, 1); }));
        writeBytes(o, 2, msg(s => writeBytes(s, 1, avail(true, true))));
        writeBytes(o, 3, msg(i => {
            writeFloat(i, 1, 210);
            writeFloat(i, 2, 0.75);
            writeFloat(i, 3, 0.5);
            writeBytes(i, 4, gauge(2.5, 5.0));
            writeBytes(i, 5, msg(b => { writeBool(b, 1, true); writeFloat(b, 2, 0.6); writeFloat(b, 3, 0.85); }));
            writeFloat(i, 6, 1200);
            writeFloat(i, 10, 180);
        }));
    });
    const vehicleState = msg(o => {
        writeString(o, 1, 'RSI Zeus Mk II');
        writeBool(o, 5, true);
        writeBytes(o, 6, msg(d => { writeEnum(d, 1, 2); writeEnum(d, 2, 2); }));
        writeBytes(o, 7, msg(a => writeEnum(a, 4, 5))); // SHLD major
        writeBytes(o, 8, flight);
        writeBytes(o, 9, msg(p => { writeBool(p, 1, true); writeBool(p, 2, true); writeBool(p, 8, true); }));
        writeBytes(o, 10, msg(s => { writeFloat(s, 1, 0.8); writePackedFloats(s, 2, [0.9, 0.7, 0.8, 0.8]); }));
        writeFloat(o, 11, 0.92);
        writeBytes(o, 12, msg(m => { writeEnum(m, 1, 2); writeBool(m, 2, true); }));
        writeBytes(o, 13, msg(q => { writeEnum(q, 1, 4); writeFloat(q, 2, 1); writeBytes(q, 4, loc('Area18')); writeFloat(q, 5, 33); writeDouble(q, 6, 5e8); }));
    });
    const actor = msg(o => {
        writeBytes(o, 1, msg(v => { writeBytes(v, 1, gauge(95, 100)); writeBytes(v, 2, gauge(88, 100)); writeFloat(v, 7, 82); }));
        writeBytes(o, 2, msg(s => { writeEnum(s, 1, 3); writeEnum(s, 5, 2); writeBytes(s, 6, msg(l => { writeBytes(l, 1, loc('Stanton')); writeBool(l, 3, true); })); writeEnum(s, 8, 2); writeString(s, 9, 'PilotX'); }));
        writeBytes(o, 3, msg(e => { writeFloat(e, 1, -15); writeBool(e, 3, true); }));
    });
    return msg(o => {
        writeBytes(o, 1, msg(h => writeEnum(h, 1, 42)));
        writeBytes(o, 3, msg(vf => writeBytes(vf, 2, vehicleState)));
        writeBytes(o, 6, actor);
        writeBytes(o, 9, msg(g => { writeEnum(g, 1, 3); writeBool(g, 2, false); writeString(g, 3, 'SC_Default'); }));
    });
}

function encodeLiteralHeader(name, value, huffman = false) {
    const out = [0x00];
    const enc = s => (huffman ? encodeHuffman(s) : encoder.encode(s));
    const n = enc(name);
    const v = enc(value);
    out.push((huffman ? 0x80 : 0) | n.length, ...n);
    out.push((huffman ? 0x80 : 0) | v.length, ...v);
    return new Uint8Array(out);
}

test('starcitizen: protoWire encodes/decodes action messages cleanly', () => {
    const req = encodeTriggerActionRequest('v_toggle_landing_system', 500);
    assert(req.length > 5, 'request encoded');
    const resp = decodeTriggerActionResponse(msg(o => { writeEnum(o, 1, 1); writeString(o, 2, 'done'); }));
    assertEquals(resp, {status: 1, message: 'done'}, 'trigger response decoded');
    const list = decodeListActionsResponse(msg(o => {
        writeBytes(o, 1, msg(a => { writeString(a, 1, 'v_lights'); writeString(a, 2, 'lights'); writeBool(a, 3, false); }));
        writeBytes(o, 1, msg(a => { writeString(a, 1, 'v_invoke_ping'); writeString(a, 2, 'radar'); writeBool(a, 3, true); }));
    }));
    assertEquals(list.length, 2, 'two actions decoded');
    assertEquals(list[1], {name: 'v_invoke_ping', category: 'radar', holdable: true}, 'holdable flag decoded');
});

test('starcitizen: telemetryDecoder decodes Vehicle/Actor/Game frames and deriveContext', () => {
    const frame = decodeTelemetryFrame(encodeSampleTelemetry());
    assertEquals(frame.seq, 42, 'sequence');
    assertEquals(frame.vehicle.name, 'RSI Zeus Mk II', 'vehicle name');
    assertEquals(frame.vehicle.flight.gear, 'deployed', 'gear state');
    assertEquals(frame.vehicle.shields.faces.length, 4, 'packed shield faces');
    assertEquals(frame.vehicle.annunciators, [{id: 'SHLD', label: 'Shields', level: 'major'}], 'annunciator decoded with full label');
    assertEquals(frame.vehicle.quantum.destination, 'Area18', 'qt destination');
    assertEquals(frame.actor.state.crimeStat, 2, 'crimestat');
    assertEquals(frame.actor.state.location, 'Stanton', 'location');
    assertEquals(deriveContext(frame), 'QUANTUM', 'quantum context');
    assertEquals(deriveContext({...frame, vehicle: {...frame.vehicle, quantum: {state: 'IDLE'}}}), 'FLIGHT · SCM', 'flight context');
    assertEquals(deriveContext({...frame, vehicle: null, actor: {state: {locomotion: 'on_foot'}}}), 'ON FOOT', 'on foot context');
    assertEquals(deriveContext({...frame, vehicle: null, actor: {state: {locomotion: 'eva'}}}), 'EVA', 'eva context');
    for (const [op, mode, ctx] of [
        ['combat', 'combat', 'COMBAT'], ['missile', 'missile', 'MISSILE'], ['turret', 'turret', 'TURRET'],
        ['scanning', 'scanning', 'SCANNING'], ['mining', 'mining', 'MINING'], ['salvage', 'salvage', 'SALVAGE'],
        ['refuel', 'refuel', 'REFUEL'], ['quantum', 'quantum', 'QUANTUM'],
    ]) {
        const f = {...frame, vehicle: {...frame.vehicle, quantum: {state: 'IDLE'}}, actor: {state: {locomotion: 'seated', operatorMode: op}}};
        assertEquals(resolveMode(f), mode, `${op} mode`);
        assertEquals(deriveContext(f), ctx, `${op} context`);
    }
    const catalog = [
        {name: 'v_lights', category: 'flight', holdable: false},
        {name: 'v_quantum_custom_jump', category: 'quantum', holdable: true},
        {name: 'v_unlisted_gizmo', category: 'misc', holdable: false},
    ];
    assertEquals(humanizeActionName('v_quantum_custom_jump'), 'QUANTUM CUSTOM JUMP', 'humanizes and caps unknown action name');
    const qtBtns = resolveModeButtons('quantum', catalog);
    assert(qtBtns.some(b => b.name === 'v_quantum_custom_jump' && b.holdable), 'extra catalog action included in matching mode');
    const grouped = groupActionCatalog(catalog);
    assertEquals(grouped.all.length, 3, 'all-actions catalog keeps every triggerable action');
    assert(grouped.all.some(b => b.name === 'v_unlisted_gizmo'), 'unlisted action surfaced in all-actions catalog');

    const dupCatalog = [
        {name: 'v_lights', category: 'flight', holdable: false},
        {name: 'v_lights_on', category: 'flight', holdable: false},
        {name: 'v_lights_off', category: 'flight', holdable: false},
        {name: 'v_light_amplification_toggle', category: 'flight', holdable: false},
        {name: 'v_light_amplification_on', category: 'flight', holdable: false},
        {name: 'v_light_amplification_off', category: 'flight', holdable: false},
        {name: 'v_only_on', category: 'flight', holdable: false},
        {name: 'v_only_off', category: 'flight', holdable: false},
        {name: 'v_flightready', category: 'power', holdable: false},
        {name: 'v_mining_use_consumable1', category: 'mining', holdable: false},
        {name: 'v_advanced_hud_a', category: 'cockpit', holdable: false},
        {name: 'v_advanced_hud_b', category: 'cockpit', holdable: false},
        {name: 'toggleEquipHelmet', category: 'on_foot', holdable: false},
        {name: 'toggle_flashlight', category: 'on_foot', holdable: false},
        {name: 'toggle_flashlight', category: 'on_foot', holdable: false},
        {name: 'v_starmap', category: 'general', holdable: false},
    ];
    const normNames = normalizeCatalog(dupCatalog).map(a => a.name);
    assert(!normNames.includes('v_lights_on') && !normNames.includes('v_lights_off'), 'drops lights on/off when toggle exists');
    assert(!normNames.includes('v_light_amplification_on') && !normNames.includes('v_light_amplification_off'), 'drops light amp on/off when toggle exists');
    assert(normNames.includes('v_only_on') && normNames.includes('v_only_off'), 'keeps on/off when no toggle exists');
    assertEquals(normNames.filter(n => n === 'toggle_flashlight').length, 1, 'dedupes identical action names');
    const onFoot = resolveModeButtons('on_foot', dupCatalog).map(b => b.name);
    assert(onFoot.includes('toggleEquipHelmet') && onFoot.includes('toggle_flashlight') && onFoot.includes('v_starmap'), 'keeps on-foot preset actions');
    assert(!onFoot.includes('v_lights') && !onFoot.includes('v_flightready') && !onFoot.includes('v_mining_use_consumable1') && !onFoot.includes('v_advanced_hud_a'), 'excludes ship actions from on_foot');

    const blocked = parseBlockedActions(' EJECT , v_lights ; destruct ');
    assertEquals(Array.from(blocked.exact), ['eject', 'v_lights', 'destruct'], 'parses blocked exact actions case-insensitively');
    assertEquals(blocked.globs.length, 0, 'no globs when no wildcards');
    assert(!resolveModeButtons('flight', catalog, blocked).some(b => b.name === 'v_lights'), 'hides blocked action by ID with catalog');
    assert(!resolveModeButtons('flight', [], blocked).some(b => b.name === 'v_lights'), 'hides blocked action in preset fallback');
    const emergencyCatalog = [
        {name: 'v_eject', category: 'emergency', holdable: true},
        {name: 'v_self_destruct', category: 'emergency', holdable: true},
        {name: 'v_lights', category: 'flight', holdable: false},
        {name: 'v_vtol_toggle', category: 'flight', holdable: false},
    ];
    const filtered = groupActionCatalog(emergencyCatalog, blocked);
    assertEquals(filtered.all.map(b => b.name), ['v_vtol_toggle'], 'hides blocked actions by ID and label in drawer');
    assertEquals(filtered.categories.map(c => c.key), ['flight'], 'omits categories emptied by blocked actions');

    const globBlocked = parseBlockedActions('WEAPON PIP *, HEADTRACK *, v_aim_?, foo.bar');
    assertEquals(globBlocked.globs.length, 3, 'parses wildcard entries as globs');
    assertEquals(Array.from(globBlocked.exact), ['foo.bar'], 'keeps non-wildcard entries exact');
    const pipCatalog = [
        {name: 'v_weapon_pip_lead', category: 'combat', holdable: false},
        {name: 'v_headtrack_recenter', category: 'combat', holdable: false},
        {name: 'v_aim_1', category: 'combat', holdable: false},
        {name: 'v_aim_12', category: 'combat', holdable: false},
        {name: 'fooXbar', category: 'combat', holdable: false},
        {name: 'foo.bar', category: 'combat', holdable: false},
    ];
    const pipMode = resolveModeButtons('combat', pipCatalog, globBlocked).map(b => b.name);
    assert(!pipMode.includes('v_weapon_pip_lead') && !pipMode.includes('v_headtrack_recenter'), 'globs hide WEAPON PIP * and HEADTRACK * in mode');
    assert(!pipMode.includes('v_aim_1') && pipMode.includes('v_aim_12'), '? matches single character only');
    assert(pipMode.includes('fooXbar') && !pipMode.includes('foo.bar'), 'regex metacharacters like dot are escaped literally');
    const pipDrawer = groupActionCatalog(pipCatalog, globBlocked).all.map(b => b.name);
    assert(!pipDrawer.includes('v_weapon_pip_lead') && !pipDrawer.includes('v_headtrack_recenter') && pipDrawer.includes('v_aim_12') && pipDrawer.includes('fooXbar'), 'glob filtering applies to drawer catalog');

    const leakCatalog = [
        {name: 'v_lights', category: 'flight', holdable: false},
        {name: 'v_salvage_power', category: 'flight_salvage', holdable: false},
        {name: 'v_mining_laser_power', category: 'mining', holdable: false},
        {name: 'v_headtrack_recenter', category: 'general', holdable: false},
    ];
    const flightBtns = resolveModeButtons('flight', leakCatalog).map(b => b.name);
    assert(flightBtns.includes('v_lights') && !flightBtns.includes('v_salvage_power') && !flightBtns.includes('v_mining_laser_power'), 'flight excludes salvage/mining actions');
    const salvageBtns = resolveModeButtons('salvage', leakCatalog).map(b => b.name);
    assert(salvageBtns.includes('v_salvage_power') && !salvageBtns.includes('v_headtrack_recenter'), 'salvage keeps salvage actions and excludes headtrack');
    assert(resolveModeButtons('mining', leakCatalog).some(b => b.name === 'v_mining_laser_power'), 'mining mode keeps mining actions');
    assertEquals(esc(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;', 'esc escapes quotes as well as HTML chars');
    assertEquals(fmtAlt(null), 'EVA', 'null alt');
    assertEquals(fmtAlt(840), '840m', 'meters');
    assertEquals(fmtAlt(1420), '1.4km', 'km');
    assertEquals(fmtAlt(54321), '54km', 'tens of km');
    assertEquals(fmtAlt(12500000), '13Mm', 'megameters');
    assertEquals(fmtAlt(2400000000), '2.4Gm', 'gigameters');
    assertEquals(fmtAlt(-320), '-320m', 'negative alt');
    assertEquals(fmtAlt(5e12), '>99Gm', 'huge alt capped');
    assertEquals(fmtEta(0), '0s', 'zero eta');
    assertEquals(fmtEta(42), '42s', 'seconds eta');
    assertEquals(fmtEta(60), '1m 00s', 'one minute eta');
    assertEquals(fmtEta(125), '2m 05s', 'minutes and seconds eta');
    assertEquals(faceArcStyle(1, 30), {dash: 30, offset: 0, opacity: '1', cls: 'ok'}, 'full shield face arc');
    assertEquals(faceArcStyle(0.5, 30), {dash: 15, offset: -7.5, opacity: '1', cls: 'ok'}, 'half shield arc shrinks symmetrically');
    assertEquals(faceArcStyle(0.4, 30).cls, 'warn', 'mid shield face warns');
    assertEquals(faceArcStyle(0.2, 30), {dash: 6, offset: -12, opacity: '1', cls: 'bad'}, 'low shield face bad and centered');
    assertEquals(faceArcStyle(0, 30), {dash: 0, offset: -15, opacity: '0', cls: 'bad'}, 'depleted shield face hidden');
    assertEquals(hasCriticalTelemetry(null), false, 'null frame not critical');
    assertEquals(hasCriticalTelemetry({vehicle: {shields: {level: 0.8, faces: [0.9, 0.7, 0.8, 0.6]}, health: 0.9, flight: {h2Fuel: 0.6, qtFuel: null}}}), false, 'healthy vehicle not critical');
    assertEquals(hasCriticalTelemetry({vehicle: {shields: {level: 0.6, faces: [0.9, 0.18, 0.8, 0.7]}, health: 0.9, flight: {h2Fuel: 0.6}}}), true, 'single critical shield face triggers alert');
    assertEquals(hasCriticalTelemetry({vehicle: {flight: {h2Fuel: 0.2}}}), true, 'low hydrogen triggers alert');
    assertEquals(hasCriticalTelemetry({vehicle: {shields: {level: 0, faces: [0, 0, 0, 0]}, health: 1, quantum: {state: 'TRAVELING'}, flight: {h2Fuel: 0.8, qtFuel: 0.6}}}), false, 'quantum travel suppresses shield alert');
    assertEquals(hasCriticalTelemetry({vehicle: {shields: {level: 0, faces: [0, 0, 0, 0]}, health: 1, masterMode: {mode: 'NAV'}, flight: {h2Fuel: 0.8, qtFuel: 0.6}}}), false, 'NAV mode suppresses shield alert');
    assertEquals(hasCriticalTelemetry({vehicle: {shields: {level: 0, faces: [0, 0, 0, 0]}, health: 1, quantum: {state: 'TRAVELING'}, flight: {h2Fuel: 0.8, qtFuel: 0.15}}}), true, 'quantum travel still alerts on low QT fuel');
    const g = c => ({current: c, max: 100});
    assertEquals(hasCriticalTelemetry({vehicle: null, actor: {vitals: {health: g(80), oxygen: g(12), thirst: g(60), hunger: g(50)}}}), false, 'standby without locomotion not critical');
    assertEquals(hasCriticalTelemetry({game: {state: 'front_end'}, vehicle: null, actor: {state: {locomotion: 'on_foot'}, vitals: {health: g(0), oxygen: g(0)}}}), false, 'front_end not critical');
    assertEquals(hasCriticalTelemetry({game: {state: 'in_game'}, vehicle: null, actor: {state: {locomotion: 'on_foot'}, vitals: {health: {current: 0, max: 0}, oxygen: null}}}), false, 'missing vitals not critical');
    assertEquals(hasCriticalTelemetry({vehicle: null, actor: {state: {locomotion: 'on_foot'}, vitals: {health: g(80), oxygen: g(70), thirst: g(60), hunger: g(50)}}}), false, 'healthy actor not critical');
    assertEquals(hasCriticalTelemetry({vehicle: null, actor: {state: {locomotion: 'on_foot'}, vitals: {health: g(80), oxygen: g(12), thirst: g(60), hunger: g(50)}}}), true, 'low oxygen triggers alert');
});

test('starcitizen: hpack encodes never-indexed auth and decodes raw + Huffman headers', () => {
    const encoded = encodeGrpcHeaders({authority: '127.0.0.1:2942', path: '/test', passphrase: 'secret'});
    assert(encoded.includes(0x1f) && encoded.includes(0x08), 'never-indexed authorization header (index 23)');
    const decoded = decodeHeaderBlock(encoded);
    assertEquals(decoded[':method'], 'POST', 'method');
    assertEquals(decoded.authorization, 'Bearer secret', 'bearer token');

    const huff = concatBytes(
        encodeLiteralHeader('grpc-status', '16', true),
        encodeLiteralHeader('grpc-message', 'Bad passphrase', true)
    );
    assertEquals(decodeHeaderBlock(huff), {'grpc-status': '16', 'grpc-message': 'Bad passphrase'}, 'Huffman headers decoded');
});

test('starcitizen: loopback mock h2c gRPC handshake, stream, action, and auth error', async () => {
    const makeMockServer = ({authOk = true} = {}) => {
        const svc = new Gio.SocketService();
        const port = svc.add_any_inet_port(null);
        const seen = {auth: '', actions: [], conns: []};
        svc.connect('incoming', (_s, conn) => {
            seen.conns.push(conn);
            const ins = conn.get_input_stream();
            const outs = conn.get_output_stream();
            let buf = new Uint8Array(0);
            let prefaceDone = false;
            const send = bytes => { try { outs.write_all(bytes, null); } catch (_e) { /* closed */ } };
            const sendHeaders = (id, pairs, end = false) => {
                let block = new Uint8Array(0);
                for (const [k, v] of pairs)
                    block = concatBytes(block, encodeLiteralHeader(k, v, false));
                send(buildFrame(FRAME_HEADERS, FLAG_END_HEADERS | (end ? FLAG_END_STREAM : 0), id, block));
            };
            const handleFrame = (type, flags, id, payload) => {
                if (type === FRAME_SETTINGS && !(flags & FLAG_ACK))
                    send(buildFrame(FRAME_SETTINGS, FLAG_ACK, 0));
                if (type === FRAME_HEADERS) {
                    const hdrs = decodeHeaderBlock(payload);
                    seen.auth = hdrs.authorization || '';
                    if (!authOk) {
                        sendHeaders(id, [[':status', '200'], ['grpc-status', '16'], ['grpc-message', 'bad token']], true);
                        return;
                    }
                    if (hdrs[':path'].endsWith('ListTriggerableActions')) {
                        const body = msg(o => writeBytes(o, 1, msg(a => { writeString(a, 1, 'v_lights'); writeString(a, 2, 'lights'); writeBool(a, 3, false); })));
                        sendHeaders(id, [[':status', '200'], ['content-type', 'application/grpc']]);
                        send(buildFrame(FRAME_DATA, 0, id, buildGrpcPayload(body)));
                        sendHeaders(id, [['grpc-status', '0']], true);
                    } else if (hdrs[':path'].endsWith('TelemetryStream')) {
                        sendHeaders(id, [[':status', '200'], ['content-type', 'application/grpc']]);
                        send(buildFrame(FRAME_DATA, 0, id, buildGrpcPayload(encodeSampleTelemetry())));
                    } else if (hdrs[':path'].endsWith('TriggerGameAction')) {
                        seen.actions.push(hdrs[':path']);
                        const body = msg(o => { writeEnum(o, 1, 1); writeString(o, 2, 'ok'); });
                        sendHeaders(id, [[':status', '200'], ['content-type', 'application/grpc']]);
                        send(buildFrame(FRAME_DATA, 0, id, buildGrpcPayload(body)));
                        sendHeaders(id, [['grpc-status', '0']], true);
                    }
                }
            };
            const loop = () => {
                ins.read_bytes_async(8192, GLib.PRIORITY_DEFAULT, null, (i, r) => {
                    let gb;
                    try { gb = i.read_bytes_finish(r); } catch (_e) { return; }
                    if (!gb || gb.get_size() === 0)
                        return;
                    buf = concatBytes(buf, gb.toArray());
                    if (!prefaceDone) {
                        if (buf.length < 24)
                            return loop();
                        prefaceDone = true;
                        buf = buf.subarray(24);
                    }
                    while (buf.length >= 9) {
                        const len = (buf[0] << 16) | (buf[1] << 8) | buf[2];
                        if (buf.length < 9 + len)
                            break;
                        const type = buf[3], flags = buf[4];
                        const id = ((buf[5] & 0x7f) << 24) | (buf[6] << 16) | (buf[7] << 8) | buf[8];
                        const payload = buf.subarray(9, 9 + len);
                        buf = buf.subarray(9 + len);
                        handleFrame(type, flags, id, payload);
                    }
                    loop();
                });
            };
            loop();
        });
        svc.start();
        return {svc, port, seen, close: () => { seen.conns.forEach(c => { try { c.close(null); } catch (_e) { /* closed */ } }); svc.stop(); }};
    };

    const states = [];
    const results = [];
    const okSrv = makeMockServer({authOk: true});
    const sc = new StarCitizenService({onState: s => states.push(s), onActionResult: r => results.push(r)});
    try {
        sc.configure({enabled: true, port: okSrv.port, passphrase: 'test-pass'});
        sc.setClientsConnected(true);
        await wait(200);
        assertEquals(okSrv.seen.auth, 'Bearer test-pass', 'sent Bearer passphrase header');
        assert(states.some(s => s.status === 'connected' && s.frame?.vehicle?.name === 'RSI Zeus Mk II'), 'streamed decoded frame');
        assertEquals(states.find(s => s.actionCatalog?.length)?.actionCatalog, [{name: 'v_lights', category: 'lights', holdable: false}], 'action catalog exposed in snapshot');
        await sc.triggerAction('v_lights');
        assertEquals(results[0], {action: 'v_lights', ok: true, status: 'OK', message: 'ok'}, 'triggered action OK');
    } finally {
        sc.destroy();
        okSrv.close();
    }

    const badStates = [];
    const badSrv = makeMockServer({authOk: false});
    const badSc = new StarCitizenService({onState: s => badStates.push(s)});
    try {
        badSc.configure({enabled: true, port: badSrv.port, passphrase: 'wrong'});
        badSc.setClientsConnected(true);
        await wait(200);
        assert(badStates.some(s => s.status === 'auth_error'), 'grpc-status 16 sets auth_error');
    } finally {
        badSc.destroy();
        badSrv.close();
    }
});
