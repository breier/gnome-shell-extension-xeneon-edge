// SPDX-License-Identifier: GPL-2.0-or-later
export const ANNUNCIATOR_LABELS = {
    PWR: 'Power', WPN: 'Weapons', THR: 'Thrusters', SHLD: 'Shields', COOL: 'Coolers',
    QDRV: 'Quantum Drive', RADR: 'Radar', PROX: 'Proximity', HIT: 'Hull Impact', MISL: 'Missile Lock',
};

const RING_R = 24, RING_CIRC = 2 * Math.PI * RING_R, RING_ARC = RING_CIRC * 0.75;
const SHIELD_R = 25, SHIELD_CIRC = 2 * Math.PI * SHIELD_R;
const SHIP_ICON_PATH = 'M32 18 L35 26 L42 33 L42 36 L35 34 L34 42 L37 45 L32 43 L27 45 L30 42 L29 34 L22 36 L22 33 L29 26 Z';

export function faceArcStyle(ratio, maxArc) {
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0)), dash = clamped * maxArc;
    return {dash, offset: -(maxArc - dash) / 2, opacity: clamped <= 0.001 ? '0' : '1', cls: clamped < 0.25 ? 'bad' : clamped < 0.5 ? 'warn' : 'ok'};
}

function faceLayout(count) {
    if (count === 4) return {span: 68, centers: [-90, 90, 180, 0]};
    if (count === 2) return {span: 148, centers: [-90, 90]};
    if (count === 1) return {span: 340, centers: [-90]};
    const span = Math.max(24, 360 / count - 20);
    return {span, centers: Array.from({length: count}, (_, i) => -90 + (i * 360) / count)};
}
const pct = v => `${Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100)}%`;
const gaugeRatio = g => (g && g.max > 0 ? Math.max(0, Math.min(1, g.current / g.max)) : 0);
const barClass = r => (r < 0.25 ? 'bad' : r < 0.5 ? 'warn' : 'good');

export function fmtAlt(m) {
    if (m == null || !Number.isFinite(m)) return 'EVA';
    const abs = Math.abs(m), sign = m < 0 ? '-' : '';
    if (abs >= 1e11) return `${sign}>99Gm`;
    if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(abs >= 1e10 ? 0 : 1)}Gm`;
    if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}Mm`;
    if (abs >= 1e4) return `${sign}${Math.round(abs / 1e3)}km`;
    if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}km`;
    return `${sign}${Math.round(abs)}m`;
}

export function fmtEta(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`;
}

function fmtSpeed(v) { const spd = Number(v) || 0; return Math.abs(spd) >= 10000 ? `${(spd / 1000).toFixed(1)}k` : String(Math.round(spd)); }
export const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const dash = `${RING_ARC.toFixed(1)} ${RING_CIRC.toFixed(1)}`;
const gaugeMarkup = (key, label) => `<div class="sc-g good" data-g="${key}"><div class="sc-dial"><svg viewBox="0 0 64 64" aria-hidden="true">` +
    `<circle class="sc-track" cx="32" cy="32" r="${RING_R}" stroke-dasharray="${dash}" transform="rotate(135 32 32)"/>` +
    `<circle class="sc-arc" cx="32" cy="32" r="${RING_R}" stroke-dasharray="${dash}" stroke-dashoffset="${RING_ARC.toFixed(1)}" transform="rotate(135 32 32)"/>` +
    `</svg><span class="val">—</span></div><span class="lbl">${label}</span></div>`;
const kvMarkup = (key, label) => `<div class="sc-kv"><small>${label}</small><b data-kv="${key}">—</b></div>`;
const btnMarkup = b => `<button class="sc-btn" data-sc-act="${esc(b.name)}" data-sc-hold="${b.holdable ? '1' : ''}">` +
    `<span>${esc(b.label)}</span>${b.holdable ? '<small class="sc-hold">HOLD</small>' : ''}</button>`;

function collectRefs(bodyEl, btns) {
    return {
        btns,
        btnEls: new Map(Array.from(bodyEl.querySelectorAll('button[data-sc-act]'), b => [b.dataset.scAct, b])),
        stats: Object.fromEntries(Array.from(bodyEl.querySelectorAll('[data-kv]'), n => [n.dataset.kv, n])),
        gauges: Object.fromEntries(Array.from(bodyEl.querySelectorAll('[data-g]'), n => [n.dataset.g, {row: n, arc: n.querySelector('.sc-arc'), val: n.querySelector('.val')}])),
    };
}

function setGauge(g, visible, ratio) {
    if (!g) return false;
    g.row.hidden = !visible;
    if (!visible) return false;
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    const cls = barClass(clamped);
    g.row.className = `sc-g ${cls}`;
    g.arc.style.strokeDashoffset = (RING_ARC * (1 - clamped)).toFixed(2);
    g.arc.style.opacity = clamped <= 0.001 ? '0' : '1';
    g.val.textContent = pct(clamped);
    return cls === 'bad';
}

export function hasCriticalTelemetry(frame) {
    if (!frame) return false;
    const isLow = r => Math.max(0, Math.min(1, Number(r) || 0)) < 0.25;
    if (frame.vehicle) {
        const v = frame.vehicle, fl = v.flight || {};
        if (v.shields && isLow(v.shields.level)) return true;
        if ((v.shields?.faces || []).some(isLow)) return true;
        if (v.health != null && isLow(v.health)) return true;
        return isLow(fl.h2Fuel) || (fl.qtFuel != null && isLow(fl.qtFuel)) || Boolean(fl.boost && isLow(fl.boost.reserves));
    }
    const vit = frame.actor?.vitals || {};
    return [vit.health, vit.oxygen, vit.thirst, vit.hunger].some(g => isLow(gaugeRatio(g)));
}

export function buildVehicleSkeleton(bodyEl, btns) {
    bodyEl.innerHTML = `
      <div class="sc-stats">${kvMarkup('spd', 'SPD')}${kvMarkup('alt', 'ALT')}${kvMarkup('hdg', 'HDG')}${kvMarkup('g', 'G')}</div>
      <div class="sc-qt" hidden><span class="qt-lbl"></span><span class="qt-eta"></span></div>
      <div class="sc-gauges">
        <div class="sc-g sc-faces-g" hidden><div class="sc-dial"><svg class="sc-faces-svg" viewBox="0 0 64 64" aria-label="Shield faces"></svg></div></div>
        ${gaugeMarkup('shld', 'SHLD')}
        ${gaugeMarkup('hull', 'HULL')}${gaugeMarkup('h2', 'H2')}${gaugeMarkup('qt', 'QT')}${gaugeMarkup('bst', 'BST')}
      </div>
      <div class="sc-alerts" hidden></div>
      <div class="sc-actions">${btns.map(btnMarkup).join('')}</div>`;
    return {
        ...collectRefs(bodyEl, btns),
        qt: bodyEl.querySelector('.sc-qt'), qtLbl: bodyEl.querySelector('.qt-lbl'), qtEta: bodyEl.querySelector('.qt-eta'),
        facesBox: bodyEl.querySelector('.sc-faces-g'), facesSvg: bodyEl.querySelector('.sc-faces-svg'), facesCount: 0, facesMaxArc: 0,
        alerts: bodyEl.querySelector('.sc-alerts'), alertsSig: '',
    };
}

export function buildActorSkeleton(bodyEl, btns) {
    bodyEl.innerHTML = `
      <div class="sc-stats">${kvMarkup('ext', 'EXT')}${kvMarkup('body', 'BODY')}${kvMarkup('bpm', 'BPM')}${kvMarkup('atmo', 'ATMO')}</div>
      <div class="sc-gauges">${gaugeMarkup('hp', 'HP')}${gaugeMarkup('o2', 'O2')}${gaugeMarkup('h2o', 'H2O')}${gaugeMarkup('food', 'FOOD')}</div>
      <div class="sc-actions">${btns.map(btnMarkup).join('')}</div>`;
    return collectRefs(bodyEl, btns);
}

export function updateVehicleView(refs, frame, demo) {
    const v = frame.vehicle, fl = v.flight || {};
    refs.stats.spd.textContent = fmtSpeed(fl.speed);
    refs.stats.alt.textContent = fmtAlt(fl.altitude ?? fl.radarAlt);
    refs.stats.hdg.textContent = `${String(Math.round(fl.heading || 0)).padStart(3, '0')}°`;
    refs.stats.g.textContent = (fl.gForce ?? 0).toFixed(1);

    const qt = v.quantum, qtActive = Boolean(qt && ['ALIGNING', 'TRAVELING'].includes(qt.state));
    refs.qt.hidden = !qtActive;
    if (qtActive) {
        refs.qtLbl.textContent = `Quantum ${qt.state} · ${qt.destination || 'Target'}`;
        refs.qtEta.textContent = qt.etaSec != null ? `ETA ${fmtEta(qt.etaSec)}` : pct(qt.spool);
    }

    let crit = setGauge(refs.gauges.shld, Boolean(v.shields), v.shields?.level);
    crit = setGauge(refs.gauges.hull, v.health != null, v.health) || crit;
    crit = setGauge(refs.gauges.h2, true, fl.h2Fuel) || crit;
    crit = setGauge(refs.gauges.qt, fl.qtFuel != null, fl.qtFuel) || crit;
    crit = setGauge(refs.gauges.bst, Boolean(fl.boost), fl.boost?.reserves) || crit;

    const faceVals = v.shields?.faces || [];
    refs.facesBox.hidden = faceVals.length === 0;
    if (faceVals.length > 0 && faceVals.length !== refs.facesCount) {
        const {span, centers} = faceLayout(faceVals.length), maxArc = (span / 360) * SHIELD_CIRC;
        refs.facesCount = faceVals.length;
        refs.facesMaxArc = maxArc;
        const tracks = centers.map(c => `<circle class="sc-face-track" cx="32" cy="32" r="${SHIELD_R}" stroke-dasharray="${maxArc.toFixed(2)} ${SHIELD_CIRC.toFixed(2)}" ` +
            `transform="rotate(${c - span / 2} 32 32)"/>`).join('');
        const arcs = centers.map((c, i) => `<circle class="sc-face-arc ok" data-fi="${i}" cx="32" cy="32" r="${SHIELD_R}" stroke-dasharray="${maxArc.toFixed(2)} ${SHIELD_CIRC.toFixed(2)}" ` +
            `transform="rotate(${c - span / 2} 32 32)"/>`).join('');
        refs.facesSvg.innerHTML = `${tracks}${arcs}<path class="sc-ship-ico" d="${SHIP_ICON_PATH}"/>`;
    }
    let anyFaceBad = false;
    faceVals.forEach((f, i) => {
        const arc = refs.facesSvg.querySelector(`[data-fi="${i}"]`);
        if (!arc) return;
        const st = faceArcStyle(f, refs.facesMaxArc);
        if (st.cls === 'bad') anyFaceBad = true;
        arc.style.strokeDasharray = `${st.dash.toFixed(2)} ${SHIELD_CIRC.toFixed(2)}`;
        arc.style.strokeDashoffset = st.offset.toFixed(2);
        arc.style.opacity = st.opacity;
        arc.setAttribute('class', `sc-face-arc ${st.cls}`);
    });
    refs.facesBox.classList.toggle('bad', faceVals.length > 0 && anyFaceBad);

    const alerts = v.annunciators || [];
    const alertsSig = alerts.map(a => `${a.id}:${a.label || ''}:${a.level}`).join(',');
    if (alertsSig !== refs.alertsSig) {
        refs.alertsSig = alertsSig;
        refs.alerts.hidden = alerts.length === 0;
        refs.alerts.innerHTML = alerts.map(a => `<span class="sc-alert ${a.level === 'major' ? 'major' : 'minor'}">${esc(a.label || ANNUNCIATOR_LABELS[a.id] || a.id)}</span>`).join('');
    }
    if (!demo) {
        for (const b of refs.btns)
            refs.btnEls.get(b.name)?.classList.toggle('active', Boolean(b.isOn?.(frame)));
    }
    return Boolean(crit || (faceVals.length > 0 && anyFaceBad));
}

export function updateActorView(refs, frame) {
    const vit = frame.actor?.vitals || {}, env = frame.actor?.env || {};
    refs.stats.ext.textContent = env.extTemp != null ? `${Math.round(env.extTemp)}°` : '—';
    refs.stats.body.textContent = vit.bodyTemp ? `${vit.bodyTemp.current.toFixed(1)}°` : '—';
    refs.stats.bpm.textContent = String(Math.round(vit.heartRate || 0));
    refs.stats.atmo.textContent = env.breathable ? 'OK' : 'EVA';
    let crit = setGauge(refs.gauges.hp, true, gaugeRatio(vit.health));
    crit = setGauge(refs.gauges.o2, true, gaugeRatio(vit.oxygen)) || crit;
    crit = setGauge(refs.gauges.h2o, true, gaugeRatio(vit.thirst)) || crit;
    crit = setGauge(refs.gauges.food, true, gaugeRatio(vit.hunger)) || crit;
    return crit;
}

export function renderAllActionsDrawer(drawerEl, grouped, activeCategory = 'all') {
    const {categories, all} = grouped;
    const active = activeCategory === 'all' || categories.some(c => c.key === activeCategory) ? activeCategory : 'all';
    const items = active === 'all' ? all : (categories.find(c => c.key === active)?.items || []);
    const cats = [{key: 'all', label: `All (${all.length})`}, ...categories.map(c => ({key: c.key, label: c.label}))];
    drawerEl.innerHTML = `<div class="sc-drawer-head"><span class="sc-ctx">All Actions</span><button class="sc-pill" data-sc-drawer>Close</button></div>` +
        `<div class="sc-cats">${cats.map(c => `<button class="sc-pill${c.key === active ? ' ok' : ''}" data-sc-cat="${esc(c.key)}">${esc(c.label)}</button>`).join('')}</div>` +
        `<div class="sc-drawer-grid">${items.length ? items.map(btnMarkup).join('') : '<span class="sc-drawer-empty">No triggerable actions reported.</span>'}</div>`;
}
