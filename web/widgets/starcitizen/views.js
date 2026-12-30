// SPDX-License-Identifier: GPL-2.0-or-later
import {FOOT_BTNS, buttonsForVehicleMode} from './data.js';

const pct = v => `${Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100)}%`;
const gaugeRatio = g => (g && g.max > 0 ? Math.max(0, Math.min(1, g.current / g.max)) : 0);
const barClass = r => (r < 0.25 ? 'bad' : r < 0.5 ? 'warn' : 'good');
export function fmtAlt(m) {
    if (m == null || !Number.isFinite(m))
        return 'EVA';
    const abs = Math.abs(m);
    const sign = m < 0 ? '-' : '';
    if (abs >= 1e11)
        return `${sign}>99Gm`;
    if (abs >= 1e9)
        return `${sign}${(abs / 1e9).toFixed(abs >= 1e10 ? 0 : 1)}Gm`;
    if (abs >= 1e6)
        return `${sign}${(abs / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}Mm`;
    if (abs >= 1e4)
        return `${sign}${Math.round(abs / 1e3)}km`;
    if (abs >= 1e3)
        return `${sign}${(abs / 1e3).toFixed(1)}km`;
    return `${sign}${Math.round(abs)}m`;
}

export function fmtEta(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    if (total < 60)
        return `${total}s`;
    return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`;
}

function fmtSpeed(v) {
    const spd = Number(v) || 0;
    return Math.abs(spd) >= 10000 ? `${(spd / 1000).toFixed(1)}k` : String(Math.round(spd));
}
export const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const gaugeMarkup = (key, label) => `<div class="sc-g" data-g="${key}"><span class="lbl">${label}</span><div class="sc-bar"><i></i></div><span class="val">—</span></div>`;
const kvMarkup = (key, label) => `<div class="sc-kv"><small>${label}</small><b data-kv="${key}">—</b></div>`;

function collectRefs(bodyEl, btns) {
    return {
        btns,
        btnEls: new Map(Array.from(bodyEl.querySelectorAll('button[data-sc-act]'), b => [b.dataset.scAct, b])),
        stats: Object.fromEntries(Array.from(bodyEl.querySelectorAll('[data-kv]'), n => [n.dataset.kv, n])),
        gauges: Object.fromEntries(Array.from(bodyEl.querySelectorAll('[data-g]'), n => [
            n.dataset.g,
            {row: n, bar: n.querySelector('.sc-bar'), fill: n.querySelector('.sc-bar > i'), val: n.querySelector('.val')},
        ])),
    };
}

function setGauge(g, visible, ratio) {
    g.row.hidden = !visible;
    if (!visible)
        return;
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    g.bar.className = `sc-bar ${barClass(clamped)}`;
    g.fill.style.width = `${clamped * 100}%`;
    g.val.textContent = pct(clamped);
}

export function buildVehicleSkeleton(bodyEl, mode) {
    const btns = buttonsForVehicleMode(mode);
    bodyEl.innerHTML = `
      <div class="sc-stats">${kvMarkup('spd', 'SPD')}${kvMarkup('alt', 'ALT')}${kvMarkup('hdg', 'HDG')}${kvMarkup('g', 'G')}</div>
      <div class="sc-qt" hidden><span class="qt-lbl"></span><span class="qt-eta"></span></div>
      <div class="sc-gauges">
        ${gaugeMarkup('shld', 'SHLD')}${gaugeMarkup('hull', 'HULL')}
        ${gaugeMarkup('h2', 'H2')}${gaugeMarkup('qt', 'QT')}${gaugeMarkup('bst', 'BST')}
        <div class="sc-faces" hidden></div>
      </div>
      <div class="sc-alerts" hidden></div>
      <div class="sc-actions">${btns.map(([lbl, act]) => `<button class="sc-btn" data-sc-act="${act}">${lbl}</button>`).join('')}</div>`;
    return {
        ...collectRefs(bodyEl, btns),
        qt: bodyEl.querySelector('.sc-qt'),
        qtLbl: bodyEl.querySelector('.qt-lbl'),
        qtEta: bodyEl.querySelector('.qt-eta'),
        faces: bodyEl.querySelector('.sc-faces'),
        alerts: bodyEl.querySelector('.sc-alerts'),
        alertsSig: '',
    };
}

export function buildActorSkeleton(bodyEl) {
    bodyEl.innerHTML = `
      <div class="sc-stats">${kvMarkup('ext', 'EXT')}${kvMarkup('body', 'BODY')}${kvMarkup('bpm', 'BPM')}${kvMarkup('atmo', 'ATMO')}</div>
      <div class="sc-gauges">${gaugeMarkup('hp', 'HP')}${gaugeMarkup('o2', 'O2')}${gaugeMarkup('h2o', 'H2O')}${gaugeMarkup('food', 'FOOD')}</div>
      <div class="sc-actions">${FOOT_BTNS.map(([lbl, act]) => `<button class="sc-btn" data-sc-act="${act}">${lbl}</button>`).join('')}</div>`;
    return collectRefs(bodyEl, FOOT_BTNS);
}

export function updateVehicleView(refs, frame, demo) {
    const v = frame.vehicle;
    const fl = v.flight || {};
    refs.stats.spd.textContent = fmtSpeed(fl.speed);
    refs.stats.alt.textContent = fmtAlt(fl.altitude ?? fl.radarAlt);
    refs.stats.hdg.textContent = `${String(Math.round(fl.heading || 0)).padStart(3, '0')}°`;
    refs.stats.g.textContent = (fl.gForce ?? 0).toFixed(1);

    const qt = v.quantum;
    const qtActive = Boolean(qt && ['ALIGNING', 'TRAVELING'].includes(qt.state));
    refs.qt.hidden = !qtActive;
    if (qtActive) {
        refs.qtLbl.textContent = `QT ${qt.state} · ${qt.destination || 'Target'}`;
        refs.qtEta.textContent = qt.etaSec != null ? `ETA ${fmtEta(qt.etaSec)}` : pct(qt.spool);
    }

    setGauge(refs.gauges.shld, Boolean(v.shields), v.shields?.level);
    setGauge(refs.gauges.hull, v.health != null, v.health);
    setGauge(refs.gauges.h2, true, fl.h2Fuel);
    setGauge(refs.gauges.qt, fl.qtFuel != null, fl.qtFuel);
    setGauge(refs.gauges.bst, Boolean(fl.boost), fl.boost?.reserves);

    const faceVals = v.shields?.faces || [];
    refs.faces.hidden = faceVals.length === 0;
    if (refs.faces.children.length !== faceVals.length)
        refs.faces.innerHTML = faceVals.map(() => '<i><b></b></i>').join('');
    faceVals.forEach((f, i) => { refs.faces.children[i].firstChild.style.width = `${Math.max(0, Math.min(1, f)) * 100}%`; });

    const alerts = v.annunciators || [];
    const alertsSig = alerts.map(a => `${a.id}:${a.level}`).join(',');
    if (alertsSig !== refs.alertsSig) {
        refs.alertsSig = alertsSig;
        refs.alerts.hidden = alerts.length === 0;
        refs.alerts.innerHTML = alerts.map(a => `<span class="sc-alert ${a.level === 'major' ? 'major' : 'minor'}">${esc(a.id)}</span>`).join('');
    }
    if (!demo) {
        for (const [, act, isOn] of refs.btns)
            refs.btnEls.get(act)?.classList.toggle('active', Boolean(isOn(frame)));
    }
}

export function updateActorView(refs, frame) {
    const vit = frame.actor?.vitals || {};
    const env = frame.actor?.env || {};
    refs.stats.ext.textContent = env.extTemp != null ? `${Math.round(env.extTemp)}°` : '—';
    refs.stats.body.textContent = vit.bodyTemp ? `${vit.bodyTemp.current.toFixed(1)}°` : '—';
    refs.stats.bpm.textContent = String(Math.round(vit.heartRate || 0));
    refs.stats.atmo.textContent = env.breathable ? 'OK' : 'EVA';
    setGauge(refs.gauges.hp, true, gaugeRatio(vit.health));
    setGauge(refs.gauges.o2, true, gaugeRatio(vit.oxygen));
    setGauge(refs.gauges.h2o, true, gaugeRatio(vit.thirst));
    setGauge(refs.gauges.food, true, gaugeRatio(vit.hunger));
}
