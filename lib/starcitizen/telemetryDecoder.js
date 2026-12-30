// SPDX-License-Identifier: GPL-2.0-or-later
import {WIRE_32BIT, WIRE_BYTES, WIRE_VARINT, decodeFields, decodeString, readFloat32} from './protoWire.js';
import {decodeGauge, decodeLocationName, decodeVehicle} from './vehicleDecoder.js';

const LOCOMOTION = ['', 'on_foot', 'eva', 'seated'];
const GAME_STATES = ['', 'front_end', 'loading', 'in_game'];
const OP_MODES = ['', 'inactive', 'flight', 'combat', 'turret', 'missile', 'scanning', 'mining', 'quantum', 'refuel', '', 'salvage'];

const asFloat = (wt, val) => (wt === WIRE_32BIT ? readFloat32(val, 0) : 0);

function decodeActor(bytes) {
    const actor = {vitals: null, state: null, env: null};
    decodeFields(bytes, (f, wt, v) => {
        if (wt !== WIRE_BYTES)
            return;
        if (f === 1) {
            const vit = {health: null, oxygen: null, hunger: null, thirst: null, bodyTemp: null, heartRate: 0, gravity: 0};
            decodeFields(v, (vf, vwt, vv) => {
                if (vf === 1 && vwt === WIRE_BYTES)
                    vit.health = decodeGauge(vv);
                else if (vf === 2 && vwt === WIRE_BYTES)
                    vit.oxygen = decodeGauge(vv);
                else if (vf === 3 && vwt === WIRE_BYTES)
                    vit.hunger = decodeGauge(vv);
                else if (vf === 4 && vwt === WIRE_BYTES)
                    vit.thirst = decodeGauge(vv);
                else if (vf === 5 && vwt === WIRE_BYTES)
                    vit.bodyTemp = decodeGauge(vv);
                else if (vf === 7)
                    vit.heartRate = asFloat(vwt, vv);
                else if (vf === 8)
                    vit.gravity = asFloat(vwt, vv);
            });
            actor.vitals = vit;
        } else if (f === 2) {
            const st = {locomotion: '', operatorMode: '', location: '', armistice: false, crimeStat: 0, playerName: ''};
            decodeFields(v, (sf, swt, sv) => {
                if (sf === 1 && swt === WIRE_VARINT)
                    st.locomotion = LOCOMOTION[sv] || '';
                else if (sf === 5 && swt === WIRE_VARINT)
                    st.operatorMode = OP_MODES[sv] || '';
                else if (sf === 6 && swt === WIRE_BYTES) {
                    const parts = [];
                    decodeFields(sv, (lf, lwt, lv) => {
                        if (lf === 1 && lwt === WIRE_BYTES) {
                            const name = decodeLocationName(lv);
                            if (name)
                                parts.push(name);
                        } else if (lf === 3 && lwt === WIRE_VARINT) {
                            st.armistice = lv !== 0;
                        }
                    });
                    st.location = parts.length ? parts[parts.length - 1] : '';
                } else if (sf === 8 && swt === WIRE_VARINT)
                    st.crimeStat = sv;
                else if (sf === 9 && swt === WIRE_BYTES)
                    st.playerName = decodeString(sv);
            });
            actor.state = st;
        } else if (f === 3) {
            const env = {extTemp: null, breathable: true};
            decodeFields(v, (ef, ewt, ev) => {
                if (ef === 1)
                    env.extTemp = asFloat(ewt, ev);
                else if (ef === 3 && ewt === WIRE_VARINT)
                    env.breathable = ev !== 0;
            });
            actor.env = env;
        }
    });
    return actor;
}

export function decodeTelemetryFrame(bytes) {
    const frame = {seq: 0, game: null, vehicle: null, actor: null, turret: false};
    decodeFields(bytes, (f, wt, v) => {
        if (wt !== WIRE_BYTES)
            return;
        if (f === 1) {
            decodeFields(v, (hf, hwt, hv) => {
                if (hf === 1 && hwt === WIRE_VARINT)
                    frame.seq = hv;
            });
        } else if (f === 3) {
            frame.vehicle = decodeVehicle(v);
        } else if (f === 6) {
            frame.actor = decodeActor(v);
        } else if (f === 8) {
            frame.turret = true;
        } else if (f === 9) {
            const g = {state: '', menuOpen: false, gameMode: ''};
            decodeFields(v, (gf, gwt, gv) => {
                if (gf === 1 && gwt === WIRE_VARINT)
                    g.state = GAME_STATES[gv] || '';
                else if (gf === 2 && gwt === WIRE_VARINT)
                    g.menuOpen = gv !== 0;
                else if (gf === 3 && gwt === WIRE_BYTES)
                    g.gameMode = decodeString(gv);
            });
            frame.game = g;
        }
    });
    return frame;
}
