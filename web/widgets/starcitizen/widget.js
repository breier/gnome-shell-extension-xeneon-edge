// SPDX-License-Identifier: GPL-2.0-or-later
export function resolveMode(frame) {
    if (!frame) return 'standby';
    if (frame.vehicle) {
        const qt = frame.vehicle.quantum?.state;
        const op = frame.actor?.state?.operatorMode;
        if (qt === 'ALIGNING' || qt === 'TRAVELING' || op === 'quantum') return 'quantum';
        if (op === 'mining') return 'mining';
        if (op === 'salvage') return 'salvage';
        if (op === 'scanning') return 'scanning';
        if (frame.turret || op === 'turret') return 'turret';
        if (op === 'missile') return 'missile';
        if (op === 'combat') return 'combat';
        if (op === 'refuel') return 'refuel';
        return 'flight';
    }
    if (frame.actor?.state?.locomotion === 'eva') return 'eva';
    if (frame.actor?.state?.locomotion === 'on_foot') return 'on_foot';
    return 'standby';
}

export function deriveContext(frame) {
    if (!frame) return 'STANDBY';
    if (frame.game?.menuOpen) return 'MENU';
    const mode = resolveMode(frame);
    if (mode === 'flight') {
        const mm = frame.vehicle?.masterMode?.mode;
        return mm ? `FLIGHT · ${mm}` : 'FLIGHT';
    }
    if (mode === 'on_foot') return 'ON FOOT';
    return mode.toUpperCase();
}

const STATUS_LABELS = {demo: 'DEMO ↻', connected: 'LIVE', auth_error: 'AUTH', no_passphrase: 'KEY', connecting: 'SYNC'};
const HOLD_THRESHOLD_MS = 300;
const MAX_HOLD_MS = 5000;

export async function mount(el, ctx) {
    const rev = new URL(import.meta.url).search;
    const [{groupActionCatalog, parseBlockedActions, resolveModeButtons}, {DEMO_ACTION_CATALOG, DEMO_FRAMES}, views] = await Promise.all([
        import(`./actions.js${rev}`),
        import(`./data.js${rev}`),
        import(`./views.js${rev}`),
    ]);
    if (ctx.signal?.aborted) return;

    let settings = {...ctx.settings}, scState = {status: 'offline', error: '', frame: null, actionCatalog: []};
    let demoIdx = 0, currentViewKey = '', viewRefs = null;
    let infoOpen = false, drawerOpen = false, activeCat = 'all', lastDrawerSig = '';
    const pressStart = new Map(), dismissedAlerts = new Set(), flashTimers = new Map();
    let blocked = parseBlockedActions(settings.blockedActions), btnsCache = {key: '', list: []};

    el.innerHTML = `
      <div class="sc-head">
        <span class="sc-brand">${ctx.iconSvg?.(15) || ''}</span><span class="sc-ctx"></span>
        <span class="sc-ship"></span>
        <div class="sc-badges">
          <span class="sc-pill bad sc-cs" hidden></span>
          <span class="sc-pill ok sc-arm" hidden>Armistice</span>
          <button class="sc-pill sc-all-btn" data-sc-drawer hidden>Actions</button>
          <button class="sc-pill sc-status" data-sc-demo></button>
        </div>
      </div>
      <div class="sc-body"></div>
      <section class="sc-drawer" hidden></section>`;

    const q = s => el.querySelector(s);
    const ctxEl = q('.sc-ctx'), shipEl = q('.sc-ship'), csEl = q('.sc-cs'), armEl = q('.sc-arm');
    const allBtn = q('.sc-all-btn'), statusEl = q('.sc-status'), bodyEl = q('.sc-body'), drawerEl = q('.sc-drawer');

    const getCatalog = () => (settings.demoMode ? DEMO_ACTION_CATALOG : (scState.actionCatalog || []));
    const getModeBtns = (mode, catalog) => {
        const key = `${mode}|${settings.blockedActions || ''}`;
        if (btnsCache.key === key && btnsCache.catalog === catalog) return btnsCache.list;
        const list = resolveModeButtons(mode, catalog, blocked);
        btnsCache = {key, catalog, list}; return list;
    };
    const syncDrawer = () => {
        drawerEl.hidden = !drawerOpen;
        if (!drawerOpen) { lastDrawerSig = ''; return; }
        const catalog = getCatalog(), blockedRaw = settings.blockedActions || '';
        const sig = `${activeCat}|${blockedRaw}|${catalog.map(a => a.name).join(',')}`;
        if (sig === lastDrawerSig) return;
        lastDrawerSig = sig;
        views.renderAllActionsDrawer(drawerEl, groupActionCatalog(catalog, blocked), activeCat);
    };

    const render = () => {
        const demo = Boolean(settings.demoMode);
        const frame = demo ? DEMO_FRAMES[demoIdx] : scState.frame;
        const status = demo ? 'demo' : scState.status;
        const pillCls = status === 'connected' ? 'ok' : status === 'demo' || status === 'connecting' ? 'warn' : status === 'auth_error' ? 'bad' : '';
        const cs = frame?.actor?.state?.crimeStat || 0;
        const ready = Boolean(frame && (demo || status === 'connected'));
        ctx.setAvailable?.(ready);

        ctxEl.textContent = deriveContext(frame);
        shipEl.textContent = frame?.vehicle?.name || frame?.actor?.state?.location || '';
        csEl.hidden = cs <= 0;
        csEl.textContent = `CS ${cs}`;
        armEl.hidden = !frame?.actor?.state?.armistice;
        allBtn.hidden = !ready;
        statusEl.className = `sc-pill sc-status ${pillCls}`;
        statusEl.textContent = STATUS_LABELS[status] ?? 'OFF';

        if (!ready) {
            el.classList.add('is-standby');
            el.classList.remove('is-critical');
            dismissedAlerts.clear();
            drawerOpen = false;
            syncDrawer();
            const viewKey = `standby:${status}`;
            const title = status === 'no_passphrase' ? 'Passphrase required' : status === 'auth_error' ? 'Passphrase rejected' : 'Waiting for Star Citizen';
            const detail = status === 'no_passphrase'
                ? 'Copy it from Options → Comms into Preferences → Widgets.'
                : status === 'auth_error'
                    ? (scState.error || 'Check your passphrase in Preferences → Widgets.')
                    : (scState.error || 'Enable server.game.telemetry.enabled = 1 in USER.cfg.');
            if (viewKey !== currentViewKey) {
                currentViewKey = viewKey;
                viewRefs = null;
                bodyEl.innerHTML = `<div class="sc-standby"><strong class="sc-sb-title"></strong>` +
                    `<button class="sc-info-toggle" data-sc-info></button>` +
                    `<div class="sc-info-box" hidden><span class="sc-sb-detail"></span><code class="sc-sb-addr"></code></div></div>`;
            }
            bodyEl.querySelector('.sc-sb-title').textContent = title;
            bodyEl.querySelector('.sc-sb-detail').textContent = detail;
            bodyEl.querySelector('.sc-sb-addr').textContent = `127.0.0.1:${settings.port || 2942}`;
            bodyEl.querySelector('[data-sc-info]').textContent = infoOpen ? 'Details ▾' : 'Details ▸';
            bodyEl.querySelector('.sc-info-box').hidden = !infoOpen;
            return;
        }

        el.classList.remove('is-standby');
        infoOpen = false;
        const mode = resolveMode(frame), btns = getModeBtns(mode, getCatalog());
        const viewKey = `${frame.vehicle ? 'v' : 'a'}:${mode}:${btns.map(b => b.name).join(',')}`;
        if (viewKey !== currentViewKey) {
            currentViewKey = viewKey;
            viewRefs = frame.vehicle ? views.buildVehicleSkeleton(bodyEl, btns) : views.buildActorSkeleton(bodyEl, btns);
            if (demo && frame.vehicle) {
                for (const b of viewRefs.btns)
                    viewRefs.btnEls.get(b.name)?.classList.toggle('active', Boolean(b.isOn?.(frame)));
            }
        }
        const isStandby = mode === 'standby' || Boolean(frame.game?.state && frame.game.state !== 'in_game');
        if (isStandby) dismissedAlerts.clear();
        const critKeys = frame.vehicle ? views.updateVehicleView(viewRefs, frame, demo, dismissedAlerts) : views.updateActorView(viewRefs, frame, dismissedAlerts);
        const critSet = new Set(critKeys);
        for (const k of dismissedAlerts) if (!critSet.has(k)) dismissedAlerts.delete(k);
        el.classList.toggle('is-critical', !isStandby && critKeys.some(k => !dismissedAlerts.has(k)));
        syncDrawer();
    };

    el.addEventListener('pointerdown', ev => {
        const btn = ev.target.closest('button[data-sc-act][data-sc-hold="1"]');
        if (btn) pressStart.set(btn.dataset.scAct, performance.now());
    }, {signal: ctx.signal});
    el.addEventListener('pointercancel', () => pressStart.clear(), {signal: ctx.signal});

    el.addEventListener('click', ev => {
        if (ev.target.closest('[data-sc-info]')) {
            infoOpen = !infoOpen;
            const infoBox = bodyEl.querySelector('.sc-info-box');
            const infoBtn = bodyEl.querySelector('[data-sc-info]');
            if (infoBox) infoBox.hidden = !infoOpen;
            if (infoBtn) infoBtn.textContent = infoOpen ? 'Details ▾' : 'Details ▸';
            return;
        }
        if (ev.target.closest('[data-sc-drawer]')) { drawerOpen = !drawerOpen; syncDrawer(); return; }
        const catBtn = ev.target.closest('button[data-sc-cat]');
        if (catBtn) { activeCat = catBtn.dataset.scCat; syncDrawer(); return; }
        if (ev.target.closest('[data-sc-demo]') && settings.demoMode) {
            demoIdx = (demoIdx + 1) % DEMO_FRAMES.length;
            render();
            return;
        }
        const gaugeBtn = ev.target.closest('button[data-sc-gauge]');
        if (gaugeBtn && gaugeBtn.classList.contains('alert')) { dismissedAlerts.add(gaugeBtn.dataset.scGauge); render(); return; }
        const btn = ev.target.closest('button[data-sc-act]');
        if (!btn) return;
        const action = btn.dataset.scAct;
        const started = pressStart.get(action);
        pressStart.delete(action);
        const rawHeld = started && btn.dataset.scHold === '1' ? performance.now() - started : 0;
        const held = rawHeld > MAX_HOLD_MS * 2 ? 0 : rawHeld;
        if (settings.demoMode) { btn.classList.toggle('active'); return; }
        ctx.bus.send({t: 'sc_action', action, holdMs: held >= HOLD_THRESHOLD_MS ? Math.min(MAX_HOLD_MS, Math.round(held)) : 0});
    }, {signal: ctx.signal});

    const offSc = ctx.bus.on('starcitizen', msg => { if (msg?.sc) { scState = msg.sc; render(); } });
    const offRes = ctx.bus.on('sc_action_result', msg => {
        const nodes = el.querySelectorAll(`button[data-sc-act="${CSS.escape(msg?.action || '')}"]`);
        const cls = msg?.ok ? 'flash-ok' : 'flash-err';
        for (const btn of nodes) {
            const prev = flashTimers.get(btn);
            if (prev) clearTimeout(prev);
            btn.classList.remove('flash-ok', 'flash-err'); btn.classList.add(cls);
            flashTimers.set(btn, setTimeout(() => { btn.classList.remove(cls); flashTimers.delete(btn); }, 350));
        }
    });
    ctx.onSettings(next => { settings = {...next}; blocked = parseBlockedActions(settings.blockedActions); btnsCache = {key: '', list: []}; render(); });
    render();
    return () => { offSc(); offRes(); for (const id of flashTimers.values()) clearTimeout(id); flashTimers.clear(); };
}
