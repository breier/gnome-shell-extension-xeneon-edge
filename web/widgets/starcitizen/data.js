// SPDX-License-Identifier: GPL-2.0-or-later
const baseVitals = (hp = 100, o2 = 99, g = 1) => ({
    health: {current: hp, max: 100}, oxygen: {current: o2, max: 100},
    hunger: {current: 84, max: 100}, thirst: {current: 78, max: 100},
    bodyTemp: {current: 36.8, max: 40}, heartRate: 76, gravity: g,
});

const baseVehicle = (overrides = {}) => ({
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
    ...overrides,
});

export const DEMO_FRAMES = [
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {vitals: baseVitals(), state: {locomotion: 'seated', operatorMode: 'flight', location: 'Port Tressler', armistice: true, crimeStat: 0}, env: {extTemp: -21, breathable: true}},
        vehicle: baseVehicle(),
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {vitals: baseVitals(100, 100, 0), state: {locomotion: 'seated', operatorMode: 'quantum', location: 'Stanton', armistice: false, crimeStat: 1}, env: {extTemp: -270, breathable: false}},
        vehicle: baseVehicle({
            lights: false,
            annunciators: [{id: 'QDRV', label: 'Quantum Drive', level: 'minor'}],
            masterMode: {mode: 'NAV', spooled: true},
            quantum: {state: 'TRAVELING', spool: 1, calibration: 1, destination: 'Area18', etaSec: 42, distM: 1840000000},
            shields: {level: 0.72, faces: [0.8, 0.6, 0.74, 0.74]}, health: 0.89,
            flight: {
                landed: false, gear: 'retracted', vtol: 'retracted',
                coupled: {enabled: true, active: true}, speed: 1120, h2Fuel: 0.64, qtFuel: 0.41, gForce: 0.2,
                boost: {engaged: false, output: 0, reserves: 1, critical: false},
                altitude: null, radarAlt: 0, heading: 112,
            },
        }),
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {vitals: baseVitals(96, 98, 1), state: {locomotion: 'seated', operatorMode: 'combat', location: 'Yela Belt', armistice: false, crimeStat: 2}, env: {extTemp: -195, breathable: false}},
        vehicle: baseVehicle({
            annunciators: [{id: 'SHLD', label: 'Shields', level: 'major'}, {id: 'MISL', label: 'Missile Lock', level: 'major'}],
            shields: {level: 0.28, faces: [0.18, 0.42, 0.24, 0.29]}, health: 0.64,
            flight: {
                landed: false, gear: 'retracted', vtol: 'retracted',
                coupled: {enabled: true, active: true}, speed: 342, h2Fuel: 0.52, qtFuel: 0.38, gForce: 5.8,
                boost: {engaged: true, output: 1, reserves: 0.34, critical: false},
                altitude: 680, radarAlt: 680, heading: 315,
            },
        }),
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {vitals: baseVitals(), state: {locomotion: 'seated', operatorMode: 'mining', location: 'Lyria', armistice: false, crimeStat: 0}, env: {extTemp: -140, breathable: false}},
        vehicle: baseVehicle({
            name: 'MISC Prospector',
            flight: {
                landed: false, gear: 'deployed', vtol: 'deployed', coupled: {enabled: true, active: true},
                speed: 12, h2Fuel: 0.77, qtFuel: 0.55, gForce: 0.3, boost: {engaged: false, output: 0, reserves: 0.9, critical: false}, altitude: 18, radarAlt: 18, heading: 88,
            },
        }),
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {vitals: baseVitals(), state: {locomotion: 'seated', operatorMode: 'salvage', location: 'Aaron Halo', armistice: false, crimeStat: 0}, env: {extTemp: -270, breathable: false}},
        vehicle: baseVehicle({
            name: 'Drake Vulture',
            flight: {
                landed: false, gear: 'retracted', vtol: 'retracted', coupled: {enabled: true, active: true},
                speed: 4, h2Fuel: 0.88, qtFuel: 0.72, gForce: 0, boost: {engaged: false, output: 0, reserves: 1, critical: false}, altitude: null, radarAlt: 0, heading: 194,
            },
        }),
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {
            vitals: baseVitals(92, 87, 0.34),
            state: {locomotion: 'on_foot', operatorMode: '', location: 'New Babbage Surface', armistice: false, crimeStat: 0},
            env: {extTemp: -108, breathable: false},
        },
        vehicle: null,
    },
    {
        game: {state: 'in_game', menuOpen: false, gameMode: 'SC_Default'},
        actor: {vitals: baseVitals(88, 62, 0), state: {locomotion: 'eva', operatorMode: '', location: 'Covalex Wreck', armistice: false, crimeStat: 0}, env: {extTemp: -270, breathable: false}},
        vehicle: null,
    },
];

export const DEMO_ACTION_CATALOG = [
    {name: 'v_toggle_landing_system', category: 'flight', holdable: false},
    {name: 'v_lights', category: 'flight', holdable: false},
    {name: 'v_toggle_all_doors', category: 'flight', holdable: false},
    {name: 'v_toggle_all_doorlocks', category: 'flight', holdable: false},
    {name: 'v_vtol_toggle', category: 'flight', holdable: false},
    {name: 'v_ifcs_vector_decoupling_toggle', category: 'flight', holdable: false},
    {name: 'v_ifcs_toggle_gsafe', category: 'flight', holdable: false},
    {name: 'v_ifcs_toggle_speed_limiter', category: 'flight', holdable: false},
    {name: 'v_master_mode_cycle', category: 'flight', holdable: false},
    {name: 'v_toggle_qdrive_engagement', category: 'quantum', holdable: true},
    {name: 'v_power_toggle', category: 'power', holdable: false},
    {name: 'v_power_toggle_weapons', category: 'power', holdable: false},
    {name: 'v_power_toggle_shields', category: 'power', holdable: false},
    {name: 'v_flightready', category: 'power', holdable: false},
    {name: 'v_invoke_ping', category: 'scanning', holdable: true},
    {name: 'v_toggle_scan_mode', category: 'scanning', holdable: false},
    {name: 'v_weapon_launch_countermeasure_decoy', category: 'combat', holdable: false},
    {name: 'v_weapon_launch_countermeasure_noise', category: 'combat', holdable: false},
    {name: 'v_target_cycle_hostile_fwd', category: 'combat', holdable: false},
    {name: 'v_target_pin_selected', category: 'combat', holdable: false},
    {name: 'v_shields_raise_level_forward', category: 'combat', holdable: false},
    {name: 'v_shields_raise_level_back', category: 'combat', holdable: false},
    {name: 'v_shields_reset_level', category: 'combat', holdable: false},
    {name: 'v_toggle_missile_mode', category: 'missile', holdable: false},
    {name: 'v_weapon_cycle_missile_fwd', category: 'missile', holdable: false},
    {name: 'v_weapon_arm_missile', category: 'missile', holdable: false},
    {name: 'v_turret_toggle_mouse_mode', category: 'turret', holdable: false},
    {name: 'v_turret_gyromode', category: 'turret', holdable: false},
    {name: 'v_turret_recenter', category: 'turret', holdable: false},
    {name: 'v_toggle_mining_laser_type', category: 'mining', holdable: false},
    {name: 'v_mining_use_consumable1', category: 'mining', holdable: false},
    {name: 'v_mining_use_consumable2', category: 'mining', holdable: false},
    {name: 'v_mining_use_consumable3', category: 'mining', holdable: false},
    {name: 'v_salvage_toggle_gimbal_mode', category: 'salvage', holdable: false},
    {name: 'v_salvage_focus_fracture', category: 'salvage', holdable: false},
    {name: 'v_salvage_focus_disintegrate', category: 'salvage', holdable: false},
    {name: 'v_salvage_focus_all_heads', category: 'salvage', holdable: false},
    {name: 'v_docking_toggle_request', category: 'refuel', holdable: false},
    {name: 'v_refuel_toggle', category: 'refuel', holdable: false},
    {name: 'v_eject', category: 'emergency', holdable: true},
    {name: 'v_self_destruct', category: 'emergency', holdable: true},
    {name: 'toggleEquipHelmet', category: 'on_foot', holdable: false},
    {name: 'toggle_flashlight', category: 'on_foot', holdable: false},
    {name: 'toggle_eva_magboots', category: 'eva', holdable: false},
    {name: 'visor_wipe', category: 'on_foot', holdable: false},
    {name: 'mobiglas', category: 'on_foot', holdable: false},
    {name: 'v_starmap', category: 'quantum', holdable: false},
    {name: 'pc_pit_inventory', category: 'on_foot', holdable: false},
    {name: 'pc_qs_consumables', category: 'on_foot', holdable: false},
];
