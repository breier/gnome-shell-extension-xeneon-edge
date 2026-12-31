// SPDX-License-Identifier: GPL-2.0-or-later
import {WIRE_32BIT, WIRE_64BIT, WIRE_BYTES, WIRE_VARINT, decodeFields, decodePackedFloats, decodeString, readFloat32, readFloat64} from './protoWire.js';

const DEPLOY_STATES = ['', 'retracted', 'deploying', 'deployed', 'retracting'];
const MASTER_MODES = ['', 'NAV', 'SCM', 'STEALTH'];
const QT_STATES = ['', 'OFF', 'IDLE', 'ALIGNING', 'TRAVELING', 'COOLDOWN'];
const ANNUNCIATOR_NAMES = ['', 'PWR', 'WPN', 'THR', 'SHLD', 'COOL', 'QDRV', 'RADR', 'PROX', 'HIT', 'MISL'];
const ANNUNCIATOR_LABELS = ['', 'Power', 'Weapons', 'Thrusters', 'Shields', 'Coolers', 'Quantum Drive', 'Radar', 'Proximity', 'Hull Impact', 'Missile Lock'];

const asFloat = (wt, val) => (wt === WIRE_32BIT ? readFloat32(val, 0) : 0);
const asDouble = (wt, val) => (wt === WIRE_64BIT ? readFloat64(val, 0) : 0);

function decodeAvailability(bytes) {
    const out = {enabled: false, active: false};
    decodeFields(bytes, (f, wt, v) => {
        if (wt === WIRE_VARINT && f === 1)
            out.enabled = v !== 0;
        else if (wt === WIRE_VARINT && f === 2)
            out.active = v !== 0;
    });
    return out;
}

export function decodeGauge(bytes) {
    const out = {current: 0, max: 0};
    decodeFields(bytes, (f, wt, v) => {
        if (wt === WIRE_32BIT && f === 1)
            out.current = readFloat32(v, 0);
        else if (wt === WIRE_32BIT && f === 2)
            out.max = readFloat32(v, 0);
    });
    return out;
}

export function decodeLocationName(bytes) {
    let name = '';
    decodeFields(bytes, (f, wt, v) => {
        if (f === 2 && wt === WIRE_BYTES)
            name = decodeString(v);
    });
    return name;
}

function decodeFlight(bytes) {
    const flight = {
        landed: false, gear: '', vtol: '',
        coupled: null, gSafe: null, cruise: null, speedLimiter: null,
        speed: 0, h2Fuel: 0, qtFuel: null, gForce: null,
        boost: null, altitude: null, radarAlt: 0, heading: 0,
    };
    decodeFields(bytes, (f, wt, v) => {
        if (wt !== WIRE_BYTES)
            return;
        if (f === 1) {
            decodeFields(v, (sf, swt, sv) => {
                if (swt === WIRE_VARINT && sf === 1)
                    flight.landed = sv !== 0;
                else if (swt === WIRE_VARINT && sf === 2)
                    flight.gear = DEPLOY_STATES[sv] || '';
                else if (swt === WIRE_VARINT && sf === 3)
                    flight.vtol = DEPLOY_STATES[sv] || '';
            });
        } else if (f === 2) {
            decodeFields(v, (sf, swt, sv) => {
                if (swt !== WIRE_BYTES)
                    return;
                if (sf === 1)
                    flight.coupled = decodeAvailability(sv);
                else if (sf === 4)
                    flight.gSafe = decodeAvailability(sv);
                else if (sf === 5)
                    flight.cruise = decodeAvailability(sv);
                else if (sf === 7)
                    flight.speedLimiter = decodeAvailability(sv);
            });
        } else if (f === 3) {
            decodeFields(v, (sf, swt, sv) => {
                if (sf === 1)
                    flight.speed = asFloat(swt, sv);
                else if (sf === 2)
                    flight.h2Fuel = asFloat(swt, sv);
                else if (sf === 3)
                    flight.qtFuel = asFloat(swt, sv);
                else if (sf === 4 && swt === WIRE_BYTES)
                    flight.gForce = decodeGauge(sv).current;
                else if (sf === 5 && swt === WIRE_BYTES) {
                    const boost = {engaged: false, output: 0, reserves: 0, critical: false};
                    decodeFields(sv, (bf, bwt, bv) => {
                        if (bf === 1 && bwt === WIRE_VARINT)
                            boost.engaged = bv !== 0;
                        else if (bf === 2)
                            boost.output = asFloat(bwt, bv);
                        else if (bf === 3)
                            boost.reserves = asFloat(bwt, bv);
                        else if (bf === 4 && bwt === WIRE_VARINT)
                            boost.critical = bv !== 0;
                    });
                    flight.boost = boost;
                } else if (sf === 6)
                    flight.altitude = asFloat(swt, sv);
                else if (sf === 7)
                    flight.radarAlt = asFloat(swt, sv);
                else if (sf === 10)
                    flight.heading = asFloat(swt, sv);
            });
        }
    });
    return flight;
}

export function decodeVehicle(bytes) {
    let stateBytes = null;
    decodeFields(bytes, (f, wt, v) => {
        if (f === 2 && wt === WIRE_BYTES)
            stateBytes = v;
    });
    if (!stateBytes)
        return null;
    const v = {name: '', type: 0, lights: false, doorsOpen: null, doorsLocked: null, annunciators: [], flight: null, power: null, shields: null, health: null, masterMode: null, quantum: null};
    decodeFields(stateBytes, (f, wt, val) => {
        if (f === 1 && wt === WIRE_BYTES)
            v.name = decodeString(val);
        else if (f === 4 && wt === WIRE_VARINT)
            v.type = val;
        else if (f === 5 && wt === WIRE_VARINT)
            v.lights = val !== 0;
        else if (f === 6 && wt === WIRE_BYTES) {
            decodeFields(val, (df, dwt, dv) => {
                if (dwt === WIRE_VARINT && df === 1)
                    v.doorsOpen = dv === 1 ? true : dv === 2 ? false : null;
                else if (dwt === WIRE_VARINT && df === 2)
                    v.doorsLocked = dv === 2 ? true : dv === 1 ? false : null;
            });
        } else if (f === 7 && wt === WIRE_BYTES) {
            decodeFields(val, (af, awt, av) => {
                if (awt === WIRE_VARINT && af >= 1 && af <= 10 && av >= 3 && av <= 6)
                    v.annunciators.push({id: ANNUNCIATOR_NAMES[af], label: ANNUNCIATOR_LABELS[af], level: av >= 5 ? 'major' : 'minor'});
            });
        } else if (f === 8 && wt === WIRE_BYTES)
            v.flight = decodeFlight(val);
        else if (f === 9 && wt === WIRE_BYTES) {
            const p = {powerplants: false, engines: false, weapons: false, shields: false};
            decodeFields(val, (pf, pwt, pv) => {
                if (pwt === WIRE_VARINT && pf === 1)
                    p.powerplants = pv !== 0;
                else if (pwt === WIRE_VARINT && pf === 2)
                    p.engines = pv !== 0;
                else if (pwt === WIRE_VARINT && pf === 3)
                    p.weapons = pv !== 0;
                else if (pwt === WIRE_VARINT && pf === 8)
                    p.shields = pv !== 0;
            });
            v.power = p;
        } else if (f === 10 && wt === WIRE_BYTES) {
            const s = {level: 0, faces: []};
            decodeFields(val, (sf, swt, sv) => {
                if (sf === 1)
                    s.level = asFloat(swt, sv);
                else if (sf === 2 && swt === WIRE_BYTES)
                    s.faces.push(...decodePackedFloats(sv));
                else if (sf === 2 && swt === WIRE_32BIT)
                    s.faces.push(readFloat32(sv, 0));
            });
            v.shields = s;
        } else if (f === 11)
            v.health = asFloat(wt, val);
        else if (f === 12 && wt === WIRE_BYTES) {
            const mm = {mode: '', spooled: false};
            decodeFields(val, (mf, mwt, mv) => {
                if (mf === 1 && mwt === WIRE_VARINT)
                    mm.mode = MASTER_MODES[mv] || '';
                else if (mf === 2 && mwt === WIRE_VARINT)
                    mm.spooled = mv !== 0;
            });
            v.masterMode = mm;
        } else if (f === 13 && wt === WIRE_BYTES) {
            const qt = {state: '', spool: 0, calibration: 0, destination: '', etaSec: null, distM: null};
            decodeFields(val, (qf, qwt, qv) => {
                if (qf === 1 && qwt === WIRE_VARINT)
                    qt.state = QT_STATES[qv] || '';
                else if (qf === 2)
                    qt.spool = asFloat(qwt, qv);
                else if (qf === 3)
                    qt.calibration = asFloat(qwt, qv);
                else if (qf === 4 && qwt === WIRE_BYTES)
                    qt.destination = decodeLocationName(qv);
                else if (qf === 5)
                    qt.etaSec = asFloat(qwt, qv);
                else if (qf === 6)
                    qt.distM = asDouble(qwt, qv);
            });
            v.quantum = qt;
        }
    });
    return v;
}
