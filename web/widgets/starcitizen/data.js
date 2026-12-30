// SPDX-License-Identifier: GPL-2.0-or-later
export const FLIGHT_BTNS = [
    ['GEAR', 'v_toggle_landing_system', f => f.vehicle?.flight?.gear === 'deployed' || f.vehicle?.flight?.gear === 'deploying'],
    ['LIGHTS', 'v_lights', f => Boolean(f.vehicle?.lights)],
    ['DOORS', 'v_toggle_all_doors', f => f.vehicle?.doorsOpen === true],
    ['LOCKS', 'v_toggle_all_doorlocks', f => f.vehicle?.doorsLocked === true],
    ['VTOL', 'v_vtol_toggle', f => f.vehicle?.flight?.vtol === 'deployed' || f.vehicle?.flight?.vtol === 'deploying'],
    ['COUPLED', 'v_ifcs_vector_decoupling_toggle', f => f.vehicle?.flight?.coupled?.active === true],
    ['MODE', 'v_master_mode_cycle', f => f.vehicle?.masterMode?.mode === 'NAV'],
    ['Q-DRIVE', 'v_toggle_qdrive_engagement', f => ['ALIGNING', 'TRAVELING'].includes(f.vehicle?.quantum?.state)],
    ['PING', 'v_invoke_ping', () => false],
    ['POWER', 'v_power_toggle', f => f.vehicle?.power?.powerplants === true],
];

const CORE_VEHICLE_BTNS = [FLIGHT_BTNS[0], FLIGHT_BTNS[1], FLIGHT_BTNS[2], FLIGHT_BTNS[4], FLIGHT_BTNS[5], FLIGHT_BTNS[9]];
const MINING_BTNS = [
    ['LASER', 'v_toggle_mining_laser_type', () => false],
    ['MOD 1', 'v_mining_use_consumable1', () => false],
    ['MOD 2', 'v_mining_use_consumable2', () => false],
    ['MOD 3', 'v_mining_use_consumable3', () => false],
];
const SALVAGE_BTNS = [
    ['GIMBAL', 'v_salvage_toggle_gimbal_mode', () => false],
    ['FRACT', 'v_salvage_focus_fracture', () => false],
    ['DISINT', 'v_salvage_focus_disintegrate', () => false],
    ['HEADS', 'v_salvage_focus_all_heads', () => false],
];

export const FOOT_BTNS = [
    ['HELMET', 'toggleEquipHelmet', () => false],
    ['LIGHT', 'toggle_flashlight', () => false],
    ['WIPE', 'visor_wipe', () => false],
    ['MOBI', 'mobiglas', () => false],
    ['MAP', 'v_starmap', () => false],
    ['INV', 'pc_pit_inventory', () => false],
];

export function buttonsForVehicleMode(mode) {
    if (mode === 'mining')
        return [...CORE_VEHICLE_BTNS, ...MINING_BTNS];
    if (mode === 'salvage')
        return [...CORE_VEHICLE_BTNS, ...SALVAGE_BTNS];
    return FLIGHT_BTNS;
}

export const DEMO_FRAMES = [
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {
            vitals: {
                health: {current: 100, max: 100}, oxygen: {current: 99, max: 100},
                hunger: {current: 84, max: 100}, thirst: {current: 78, max: 100},
                bodyTemp: {current: 36.8, max: 40}, heartRate: 76, gravity: 1,
            },
            state: {locomotion: 'seated', operatorMode: 'flight', location: 'Port Tressler', armistice: true, crimeStat: 0},
            env: {extTemp: -21, breathable: true},
        },
        vehicle: {
            name: 'RSI Zeus Mk II ES', lights: true, doorsOpen: false, doorsLocked: true, annunciators: [],
            power: {powerplants: true, engines: true, weapons: true, shields: true},
            shields: {level: 0.94, faces: [0.98, 0.92, 0.91, 0.95]}, health: 0.96,
            masterMode: {mode: 'SCM', spooled: true},
            quantum: {state: 'IDLE', spool: 0, calibration: 0, destination: ''},
            flight: {
                landed: false, gear: 'retracted', vtol: 'retracted',
                coupled: {enabled: true, active: true}, speed: 184, h2Fuel: 0.82, qtFuel: 0.67, gForce: 1.4,
                boost: {engaged: false, output: 0, reserves: 0.91, critical: false},
                altitude: 1420, radarAlt: 1180, heading: 247,
            },
        },
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {
            vitals: {
                health: {current: 100, max: 100}, oxygen: {current: 100, max: 100},
                hunger: {current: 80, max: 100}, thirst: {current: 74, max: 100},
                bodyTemp: {current: 36.7, max: 40}, heartRate: 84, gravity: 0,
            },
            state: {locomotion: 'seated', operatorMode: 'quantum', location: 'Stanton', armistice: false, crimeStat: 1},
            env: {extTemp: -270, breathable: false},
        },
        vehicle: {
            name: 'RSI Zeus Mk II ES', lights: false, doorsOpen: false, doorsLocked: true,
            annunciators: [{id: 'QDRV', level: 'minor'}],
            power: {powerplants: true, engines: true, weapons: false, shields: true},
            shields: {level: 0.72, faces: [0.8, 0.6, 0.74, 0.74]}, health: 0.89,
            masterMode: {mode: 'NAV', spooled: true},
            quantum: {state: 'TRAVELING', spool: 1, calibration: 1, destination: 'Area18', etaSec: 42, distM: 1840000000},
            flight: {
                landed: false, gear: 'retracted', vtol: 'retracted',
                coupled: {enabled: true, active: true}, speed: 1120, h2Fuel: 0.64, qtFuel: 0.41, gForce: 0.2,
                boost: {engaged: false, output: 0, reserves: 1, critical: false},
                altitude: null, radarAlt: 0, heading: 112,
            },
        },
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {
            vitals: {
                health: {current: 92, max: 100}, oxygen: {current: 87, max: 100},
                hunger: {current: 68, max: 100}, thirst: {current: 61, max: 100},
                bodyTemp: {current: 36.5, max: 40}, heartRate: 92, gravity: 0.34,
            },
            state: {locomotion: 'on_foot', operatorMode: '', location: 'New Babbage Surface', armistice: false, crimeStat: 0},
            env: {extTemp: -108, breathable: false},
        },
        vehicle: null,
    },
];
