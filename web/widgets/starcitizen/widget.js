// SPDX-License-Identifier: GPL-2.0-or-later
export function deriveContext(frame) {
    if (!frame)
        return 'STANDBY';
    if (frame.game?.menuOpen)
        return 'MENU';
    if (frame.vehicle) {
        const qt = frame.vehicle.quantum?.state;
        if (qt === 'ALIGNING' || qt === 'TRAVELING')
            return 'QUANTUM';
        const op = frame.actor?.state?.operatorMode;
        if (op === 'mining')
            return 'MINING';
        if (op === 'salvage')
            return 'SALVAGE';
        if (op === 'scanning')
            return 'SCANNING';
        if (frame.turret || op === 'turret')
            return 'TURRET';
        const mm = frame.vehicle.masterMode?.mode;
        return mm ? `FLIGHT · ${mm}` : 'FLIGHT';
    }
    if (frame.actor?.state?.locomotion === 'eva')
        return 'EVA';
    if (frame.actor?.state?.locomotion === 'on_foot')
        return 'ON FOOT';
    return 'STANDBY';
}

export async function mount(el, ctx) {
    const rev = new URL(import.meta.url).search;
    const [{DEMO_FRAMES}, {buildActorSkeleton, buildVehicleSkeleton, updateActorView, updateVehicleView}] = await Promise.all([
        import(`./data.js${rev}`),
        import(`./views.js${rev}`),
    ]);
    if (ctx.signal?.aborted)
        return;

    let settings = {...ctx.settings};
    let scState = {status: 'offline', error: '', frame: null};
    let demoIdx = 0;
    let currentViewKey = '';
    let viewRefs = null;
    let infoOpen = false;

    el.innerHTML = `
      <div class="sc-head">
        <span class="sc-ctx"></span>
        <span class="sc-ship"></span>
        <div class="sc-badges">
          <span class="sc-pill bad sc-cs" hidden></span>
          <span class="sc-pill ok sc-arm" hidden>ARM</span>
          <button class="sc-pill sc-status" data-sc-demo></button>
        </div>
      </div>
      <div class="sc-body"></div>`;

    const ctxEl = el.querySelector('.sc-ctx');
    const shipEl = el.querySelector('.sc-ship');
    const csEl = el.querySelector('.sc-cs');
    const armEl = el.querySelector('.sc-arm');
    const statusEl = el.querySelector('.sc-status');
    const bodyEl = el.querySelector('.sc-body');

    const render = () => {
        const demo = Boolean(settings.demoMode);
        const frame = demo ? DEMO_FRAMES[demoIdx] : scState.frame;
        const ctxLabel = deriveContext(frame);
        const status = demo ? 'demo' : scState.status;
        const pillCls = status === 'connected' ? 'ok' : status === 'demo' || status === 'connecting' ? 'warn' : status === 'auth_error' ? 'bad' : '';
        const cs = frame?.actor?.state?.crimeStat || 0;

        ctxEl.textContent = ctxLabel;
        shipEl.textContent = frame?.vehicle?.name || frame?.actor?.state?.location || '';
        csEl.hidden = cs <= 0;
        csEl.textContent = `CS ${cs}`;
        armEl.hidden = !frame?.actor?.state?.armistice;
        statusEl.className = `sc-pill sc-status ${pillCls}`;
        statusEl.textContent = status === 'demo' ? 'DEMO ↻' : status === 'connected' ? 'LIVE' : status === 'auth_error' ? 'AUTH' : status === 'no_passphrase' ? 'KEY' : status === 'connecting' ? 'SYNC' : 'OFF';

        if (!frame || (!demo && status !== 'connected')) {
            el.classList.add('is-standby');
            const viewKey = `standby:${status}`;
            const title = status === 'no_passphrase'
                ? 'Passphrase required'
                : status === 'auth_error'
                    ? 'Passphrase rejected'
                    : 'Waiting for Star Citizen';
            const detail = status === 'no_passphrase'
                ? 'Copy it from Options → Comms into Preferences → Widgets.'
                : status === 'auth_error'
                    ? (scState.error || 'Check your passphrase in Preferences → Widgets.')
                    : (scState.error || 'Enable server.game.telemetry.enabled = 1 in USER.cfg.');
            if (viewKey !== currentViewKey) {
                currentViewKey = viewKey;
                viewRefs = null;
                bodyEl.innerHTML = `
                  <div class="sc-standby">
                    <strong class="sc-sb-title"></strong>
                    <button class="sc-info-toggle" data-sc-info></button>
                    <div class="sc-info-box" hidden><span class="sc-sb-detail"></span><code class="sc-sb-addr"></code></div>
                  </div>`;
            }
            bodyEl.querySelector('.sc-sb-title').textContent = title;
            bodyEl.querySelector('.sc-sb-detail').textContent = detail;
            bodyEl.querySelector('.sc-sb-addr').textContent = `127.0.0.1:${settings.port || 2942}`;
            const infoBtn = bodyEl.querySelector('[data-sc-info]');
            infoBtn.textContent = infoOpen ? 'Details ▾' : 'Details ▸';
            bodyEl.querySelector('.sc-info-box').hidden = !infoOpen;
            return;
        }

        el.classList.remove('is-standby');
        infoOpen = false;

        const mode = frame.vehicle ? (frame.actor?.state?.operatorMode === 'mining' ? 'mining' : frame.actor?.state?.operatorMode === 'salvage' ? 'salvage' : 'flight') : 'actor';
        const viewKey = frame.vehicle ? `vehicle:${mode}` : 'actor';
        if (viewKey !== currentViewKey) {
            currentViewKey = viewKey;
            viewRefs = frame.vehicle ? buildVehicleSkeleton(bodyEl, mode) : buildActorSkeleton(bodyEl);
            if (demo && frame.vehicle) {
                for (const [, act, isOn] of viewRefs.btns)
                    viewRefs.btnEls.get(act)?.classList.toggle('active', Boolean(isOn(frame)));
            }
        }
        if (frame.vehicle)
            updateVehicleView(viewRefs, frame, demo);
        else
            updateActorView(viewRefs, frame);
    };

    el.addEventListener('click', ev => {
        if (ev.target.closest('[data-sc-info]')) {
            infoOpen = !infoOpen;
            const infoBox = bodyEl.querySelector('.sc-info-box');
            const infoBtn = bodyEl.querySelector('[data-sc-info]');
            if (infoBox) infoBox.hidden = !infoOpen;
            if (infoBtn) infoBtn.textContent = infoOpen ? 'Details ▾' : 'Details ▸';
            return;
        }
        if (ev.target.closest('[data-sc-demo]') && settings.demoMode) {
            demoIdx = (demoIdx + 1) % DEMO_FRAMES.length;
            render();
            return;
        }
        const btn = ev.target.closest('button[data-sc-act]');
        if (!btn)
            return;
        if (settings.demoMode) {
            btn.classList.toggle('active');
            return;
        }
        ctx.bus.send({t: 'sc_action', action: btn.dataset.scAct});
    }, {signal: ctx.signal});

    ctx.bus.on('starcitizen', msg => { if (msg?.sc) { scState = msg.sc; render(); } });
    ctx.bus.on('sc_action_result', msg => {
        const btn = viewRefs?.btnEls?.get(msg?.action);
        if (!btn)
            return;
        const cls = msg.ok ? 'flash-ok' : 'flash-err';
        btn.classList.add(cls);
        setTimeout(() => btn.classList.remove(cls), 350);
    });
    ctx.onSettings(next => { settings = {...next}; render(); });
    render();
}
