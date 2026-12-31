// SPDX-License-Identifier: GPL-2.0-or-later
const isDeployed = v => v === 'deployed' || v === 'deploying';
const isQtActive = f => ['ALIGNING', 'TRAVELING'].includes(f.vehicle?.quantum?.state);

export const KNOWN_ACTIONS = {
    v_toggle_landing_system: {label: 'GEAR', isOn: f => isDeployed(f.vehicle?.flight?.gear)},
    v_lights: {label: 'LIGHTS', isOn: f => Boolean(f.vehicle?.lights)},
    v_toggle_all_doors: {label: 'DOORS', isOn: f => f.vehicle?.doorsOpen === true},
    v_toggle_all_doorlocks: {label: 'LOCKS', isOn: f => f.vehicle?.doorsLocked === true},
    v_vtol_toggle: {label: 'VTOL', isOn: f => isDeployed(f.vehicle?.flight?.vtol)},
    v_ifcs_vector_decoupling_toggle: {label: 'COUPLED', isOn: f => f.vehicle?.flight?.coupled?.active === true},
    v_ifcs_toggle_gsafe: {label: 'G-SAFE', isOn: f => f.vehicle?.flight?.gSafe?.active === true},
    v_ifcs_toggle_esp: {label: 'ESP'},
    v_ifcs_toggle_speed_limiter: {label: 'LIM', isOn: f => f.vehicle?.flight?.speedLimiter?.active === true},
    v_flightready: {label: 'READY', isOn: f => f.vehicle?.power?.powerplants === true && f.vehicle?.power?.engines === true},
    v_power_toggle: {label: 'POWER', isOn: f => f.vehicle?.power?.powerplants === true},
    v_power_toggle_thrusters: {label: 'THRUST', isOn: f => f.vehicle?.power?.engines === true},
    v_power_toggle_weapons: {label: 'WPN PWR', isOn: f => f.vehicle?.power?.weapons === true},
    v_power_toggle_shields: {label: 'SHLD PWR', isOn: f => f.vehicle?.power?.shields === true},
    v_master_mode_cycle: {label: 'MODE', isOn: f => f.vehicle?.masterMode?.mode === 'NAV'},
    v_toggle_qdrive_engagement: {label: 'Q-DRIVE', isOn: isQtActive},
    v_toggle_quantum_mode: {label: 'QT MODE', isOn: f => f.vehicle?.masterMode?.mode === 'NAV'},
    v_invoke_ping: {label: 'PING'},
    v_toggle_scan_mode: {label: 'SCAN'},
    v_scan_trigger: {label: 'SCAN'},
    v_weapon_launch_countermeasure: {label: 'FLARE'},
    v_weapon_launch_countermeasure_decoy: {label: 'DECOY'},
    v_weapon_launch_countermeasure_noise: {label: 'NOISE'},
    v_target_cycle_all_fwd: {label: 'TGT NXT'},
    v_target_cycle_hostile_fwd: {label: 'HOSTILE'},
    v_target_pin_selected: {label: 'PIN TGT'},
    v_target_reticle_focus: {label: 'LOCK'},
    v_shields_raise_level_forward: {label: 'SHLD FWD'},
    v_shields_raise_level_back: {label: 'SHLD AFT'},
    v_shields_reset_level: {label: 'SHLD RST'},
    v_toggle_missile_mode: {label: 'MSL MODE'},
    v_weapon_cycle_missile_fwd: {label: 'MSL NXT'},
    v_weapon_arm_missile: {label: 'MSL ARM'},
    v_turret_toggle_mouse_mode: {label: 'TUR MODE'},
    v_turret_recenter: {label: 'CENTER'},
    v_turret_gyromode: {label: 'GYRO'},
    v_toggle_mining_laser_type: {label: 'LASER'},
    v_mining_use_consumable1: {label: 'MOD 1'},
    v_mining_use_consumable2: {label: 'MOD 2'},
    v_mining_use_consumable3: {label: 'MOD 3'},
    v_salvage_toggle_gimbal_mode: {label: 'GIMBAL'},
    v_salvage_focus_fracture: {label: 'FRACT'},
    v_salvage_focus_disintegrate: {label: 'DISINT'},
    v_salvage_focus_all_heads: {label: 'HEADS'},
    v_docking_toggle_request: {label: 'DOCK'},
    v_refuel_toggle: {label: 'REFUEL'},
    v_toggle_cabin_lights: {label: 'CABIN'},
    v_eject: {label: 'EJECT'},
    v_self_destruct: {label: 'DESTRUCT'},
    toggleEquipHelmet: {label: 'HELMET'},
    toggle_flashlight: {label: 'LIGHT'},
    visor_wipe: {label: 'WIPE'},
    mobiglas: {label: 'MOBI'},
    v_starmap: {label: 'MAP'},
    pc_pit_inventory: {label: 'INV'},
    pc_qs_consumables: {label: 'MEDPEN'},
    toggle_eva_magboots: {label: 'MAGBOOT'},
};

const CORE = ['v_toggle_landing_system', 'v_lights', 'v_toggle_all_doors', 'v_vtol_toggle', 'v_ifcs_vector_decoupling_toggle', 'v_power_toggle'];
export const MODE_PRESETS = {
    flight: [...CORE, 'v_toggle_all_doorlocks', 'v_master_mode_cycle', 'v_toggle_qdrive_engagement', 'v_invoke_ping'],
    quantum: ['v_toggle_qdrive_engagement', 'v_master_mode_cycle', 'v_starmap', 'v_lights', 'v_power_toggle', 'v_invoke_ping', 'v_shields_reset_level', 'v_toggle_all_doorlocks'],
    combat: ['v_weapon_launch_countermeasure_decoy', 'v_weapon_launch_countermeasure_noise', 'v_target_cycle_hostile_fwd', 'v_target_pin_selected', 'v_shields_raise_level_forward',
        'v_shields_raise_level_back', 'v_shields_reset_level', 'v_power_toggle_weapons', 'v_power_toggle_shields', 'v_master_mode_cycle'],
    missile: ['v_toggle_missile_mode', 'v_weapon_cycle_missile_fwd', 'v_weapon_arm_missile', 'v_target_cycle_hostile_fwd', 'v_weapon_launch_countermeasure_decoy', 'v_master_mode_cycle'],
    turret: ['v_turret_toggle_mouse_mode', 'v_turret_gyromode', 'v_turret_recenter', 'v_target_cycle_hostile_fwd', 'v_target_pin_selected', 'v_power_toggle_weapons'],
    scanning: ['v_invoke_ping', 'v_toggle_scan_mode', 'v_scan_trigger', 'v_target_cycle_all_fwd', 'v_target_pin_selected', 'v_lights'],
    mining: [...CORE, 'v_toggle_mining_laser_type', 'v_mining_use_consumable1', 'v_mining_use_consumable2', 'v_mining_use_consumable3'],
    salvage: [...CORE, 'v_salvage_toggle_gimbal_mode', 'v_salvage_focus_fracture', 'v_salvage_focus_disintegrate', 'v_salvage_focus_all_heads'],
    refuel: [...CORE, 'v_docking_toggle_request', 'v_refuel_toggle', 'v_toggle_all_doorlocks'],
    eva: ['toggle_flashlight', 'toggleEquipHelmet', 'toggle_eva_magboots', 'visor_wipe', 'mobiglas', 'pc_pit_inventory'],
    on_foot: ['toggleEquipHelmet', 'toggle_flashlight', 'visor_wipe', 'mobiglas', 'v_starmap', 'pc_pit_inventory', 'pc_qs_consumables'],
};

const MODE_MATCHERS = {
    flight: /flight|ifcs|landing|gear|vtol|light|door|power|master_mode|cruise|speed_lim/i,
    quantum: /quantum|qdrive|starmap|nav|spool/i,
    combat: /weapon|target|shield|countermeasure|decoy|noise|flare|combat|turret|g_safe/i,
    missile: /missile|msl|torpedo|countermeasure|target/i,
    turret: /turret|target|weapon|gyro|recenter/i,
    scanning: /scan|ping|radar|target/i,
    mining: /mining|laser|fract|extract|consumable/i,
    salvage: /salvage|gimbal|fracture|disintegrat|salvage_head|\bheads?\b/i,
    refuel: /refuel|dock|fuel|port|hatch/i,
    eva: /\b(?:eva|magboot|helmet|flashlight|visor|suit|oxygen)\b/i,
    on_foot: /\b(?:on_?foot|player|actor|helmet|flashlight|visor|mobiglas|inventory|medpen|oxypen)\b/i,
};
const SHIP_CAT_RE = /flight|ship|vehicle|cockpit|mining|salvage|turret|missile|quantum/i;
const FLIGHT_EXCLUDE_RE = /mining|salvage|fractur|disintegrat|consumable/i;
const ON_OFF_RE = /(?:_(?:set_)?(?:on|off|enable|disable)|(?<=[a-z])(?:On|Off))$/i;
const TOKEN_MAP = {amplification: 'AMP', advanced: 'ADV', vehicle: '', countermeasure: 'CM', stabilizer: 'STAB', disintegrate: 'DISINT', consumable: 'MOD'};

export function humanizeActionName(name) {
    const clean = String(name || '').replace(/^(?:v|pc|toggle|ifcs|weapon)_+/i, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_+/g, ' ')
        .replace(/\b(?:toggle|mode|all|use|invoke|cycle|set)\b/gi, '')
        .replace(/\b(?:amplification|advanced|vehicle|countermeasure|stabilizer|disintegrate|consumable)\b/gi, w => TOKEN_MAP[w.toLowerCase()])
        .replace(/\s+/g, ' ').trim().toUpperCase();
    return (clean || String(name || '').toUpperCase()).slice(0, 20);
}

const baseActionKey = name => String(name || '').replace(ON_OFF_RE, '').toLowerCase()
    .replace(/(?:^|_)(?:toggle|set)(?=_|$)/g, '').replace(/_+/g, '_').replace(/^_|_$/g, '');

export function normalizeCatalog(catalog = []) {
    if (!Array.isArray(catalog) || catalog.length === 0) return [];
    const byName = new Map();
    for (const entry of catalog) { if (entry?.name && !byName.has(entry.name.toLowerCase())) byName.set(entry.name.toLowerCase(), entry); }
    const entries = Array.from(byName.values());
    const toggleBases = new Set(entries.filter(e => !ON_OFF_RE.test(e.name)).map(e => baseActionKey(e.name)));
    const kept = entries.filter(e => !(ON_OFF_RE.test(e.name) && toggleBases.has(baseActionKey(e.name))));
    const rank = e => (KNOWN_ACTIONS[e.name] ? 0 : 2) + (ON_OFF_RE.test(e.name) ? 1 : 0);
    const byLabel = new Map();
    for (const entry of kept) {
        const lbl = toButton(entry).label.toLowerCase(), prev = byLabel.get(lbl);
        if (!prev || rank(entry) < rank(prev) || (rank(entry) === rank(prev) && entry.name.length < prev.name.length)) byLabel.set(lbl, entry);
    }
    return Array.from(byLabel.values());
}

export function humanizeCategory(category) {
    const raw = String(category || '').trim();
    return raw ? raw.replace(/_+/g, ' ').replace(/\b[a-z]/g, ch => ch.toUpperCase()).slice(0, 24) : 'General';
}

const toButton = entry => {
    const meta = KNOWN_ACTIONS[entry.name];
    return {name: entry.name, label: meta?.label || humanizeActionName(entry.name), isOn: meta?.isOn || (() => false), holdable: Boolean(entry.holdable), category: entry.category || ''};
};

const MAX_BLOCKED_PATTERNS = 64;
const compileGlob = pattern => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`, 'i');

export function parseBlockedActions(raw) {
    const exact = new Set(), globs = [];
    if (typeof raw !== 'string' || !raw.trim()) return {exact, globs};
    for (const item of raw.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean).slice(0, MAX_BLOCKED_PATTERNS))
        /[*?]/.test(item) ? globs.push(compileGlob(item)) : exact.add(item.toLowerCase());
    return {exact, globs};
}

export function isActionBlocked(btn, blocked) {
    if (!btn || !blocked || (!blocked.exact?.size && !blocked.globs?.length)) return false;
    const name = String(btn.name || ''), label = String(btn.label || '');
    if (blocked.exact.has(name.toLowerCase()) || blocked.exact.has(label.toLowerCase())) return true;
    return blocked.globs.some(re => re.test(name) || re.test(label));
}

export function resolveModeButtons(mode, catalog = [], blocked = null) {
    const preset = MODE_PRESETS[mode] || MODE_PRESETS.flight;
    const allow = b => !isActionBlocked(b, blocked);
    const dedupeLabels = list => {
        const seenLbl = new Set();
        return list.filter(b => {
            const k = b.label.toLowerCase();
            if (seenLbl.has(k)) return false;
            seenLbl.add(k); return true;
        });
    };
    const norm = normalizeCatalog(catalog);
    if (norm.length === 0)
        return dedupeLabels(preset.map(name => toButton({name, category: '', holdable: false})).filter(allow));
    const byName = new Map(norm.map(a => [a.name, a]));
    const picked = [], seen = new Set();
    for (const name of preset) {
        const entry = byName.get(name);
        if (entry && !seen.has(name)) { seen.add(name); picked.push(toButton(entry)); }
    }
    const matcher = MODE_MATCHERS[mode];
    const isActor = mode === 'on_foot' || mode === 'eva';
    if (matcher) {
        for (const entry of byName.values()) {
            if (seen.has(entry.name)) continue;
            if (isActor && (entry.name.startsWith('v_') || SHIP_CAT_RE.test(entry.category || ''))) continue;
            if (mode === 'flight' && (FLIGHT_EXCLUDE_RE.test(entry.category || '') || FLIGHT_EXCLUDE_RE.test(entry.name))) continue;
            if (matcher.test(entry.category || '') || matcher.test(entry.name)) {
                seen.add(entry.name); picked.push(toButton(entry));
            }
        }
    }
    const base = picked.length ? picked : preset.map(name => toButton({name, category: '', holdable: false}));
    return dedupeLabels(base.filter(allow));
}

export function groupActionCatalog(catalog = [], blocked = null) {
    const groups = new Map(), all = [];
    for (const entry of normalizeCatalog(catalog)) {
        const btn = toButton(entry);
        if (isActionBlocked(btn, blocked)) continue;
        all.push(btn);
        const key = String(entry.category || 'general').toLowerCase();
        if (!groups.has(key)) groups.set(key, {key, label: humanizeCategory(key), items: []});
        groups.get(key).items.push(btn);
    }
    const categories = Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label));
    for (const cat of categories) cat.items.sort((a, b) => a.label.localeCompare(b.label));
    return {categories, all};
}
