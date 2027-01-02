// SPDX-License-Identifier: GPL-2.0-or-later
export async function mount(el, ctx) {
    const rev = new URL(import.meta.url).search;
    const [{createDiscordClient}, views, demo] = await Promise.all([
        import(`./protocol.js${rev}`),
        import(`./views.js${rev}`),
        import(`./demo.js${rev}`),
    ]);
    if (ctx.signal?.aborted) return;
    const {SVG_BELL, SVG_DEAF, SVG_DEAF_OFF, SVG_MIC, SVG_MIC_OFF, SVG_PHONE_OFF, SVG_TV, SVG_TV_OFF, renderMembers, renderNotifs, renderStreams} = views;
    el.innerHTML = `<div class="dc-root">
      <header class="dc-head">
        <div class="dc-title-wrap">
          <span class="dc-brand">${ctx.iconSvg?.(18) || ''}<span class="dc-dot"></span></span>
          <div class="dc-title-text"><div class="dc-channel">Discord</div><div class="dc-guild"></div></div>
        </div>
        <div class="dc-head-actions">
          <button class="dc-icon-btn dc-stop-top" data-a="stop-stream" aria-label="Stop watching stream" hidden>${SVG_TV_OFF}</button>
          <button class="dc-icon-btn dc-live-top" data-a="open-stream" aria-label="Watch stream" hidden>${SVG_TV}</button>
          <button class="dc-icon-btn dc-bell" data-a="open-notifs" aria-label="Notifications">${SVG_BELL}<span class="dc-count" hidden>0</span></button>
        </div>
      </header>
      <div class="dc-body">
        <div class="dc-standby" hidden>
          <strong class="dc-sb-title">Waiting for Discord</strong>
          <button class="dc-info-toggle" data-a="toggle-info">Details ▸</button>
          <div class="dc-info-box" hidden><span class="dc-sb-detail"></span><code class="dc-sb-addr"></code></div>
        </div>
        <div class="dc-status" hidden></div>
        <div class="dc-members"></div>
      </div>
      <footer class="dc-foot">
        <button class="dc-ctl" data-a="self-mute">${SVG_MIC}<span>Mute</span></button>
        <button class="dc-ctl" data-a="self-deaf">${SVG_DEAF}<span>Deafen</span></button>
        <button class="dc-ctl dc-ctl-stream" data-a="open-stream" hidden>${SVG_TV}<span>Watch</span></button>
        <button class="dc-ctl dc-ctl-leave" data-a="disconnect-voice" aria-label="Disconnect from voice" hidden>${SVG_PHONE_OFF}</button>
      </footer>
      <section class="dc-overlay dc-stream-view" hidden>
        <div class="dc-ov-head">
          <div class="dc-ov-actions">
            <button class="dc-pill" data-a="hide-stream">Back</button>
            <button class="dc-pill danger" data-a="stop-stream">Stop</button>
          </div>
          <div class="dc-stream-tabs"></div>
          <button class="dc-icon-btn dc-ov-mute" data-a="self-mute" aria-label="Toggle mute">${SVG_MIC}</button>
        </div>
        <div class="dc-canvas-wrap"><canvas class="dc-canvas"></canvas></div>
      </section>
      <section class="dc-overlay dc-notif-view" hidden>
        <div class="dc-ov-head">
          <span class="dc-ov-title">Notifications</span>
          <div class="dc-ov-actions">
            <button class="dc-pill" data-a="dismiss-all">Clear all</button>
            <button class="dc-pill" data-a="close-notifs">Close</button>
          </div>
        </div>
        <div class="dc-notif-list"></div>
      </section>
    </div>`;

    const q = sel => el.querySelector(sel);
    const dotEl = q('.dc-dot');
    const channelEl = q('.dc-channel');
    const guildEl = q('.dc-guild');
    const liveTopBtn = q('.dc-live-top');
    const stopTopBtn = q('.dc-stop-top');
    const statusEl = q('.dc-status');
    const membersEl = q('.dc-members');
    const footEl = q('.dc-foot');
    const standbyEl = q('.dc-standby');
    const infoBtn = q('[data-a="toggle-info"]');
    const infoBox = q('.dc-info-box');
    const detailEl = q('.dc-sb-detail');
    const addrEl = q('.dc-sb-addr');
    const muteBtn = q('.dc-foot [data-a="self-mute"]');
    const deafBtn = q('.dc-foot [data-a="self-deaf"]');
    const streamBtn = q('.dc-ctl-stream');
    const leaveBtn = q('.dc-ctl-leave');
    const streamView = q('.dc-stream-view');
    const streamTabsEl = q('.dc-stream-tabs');
    const ovMuteBtn = q('.dc-ov-mute');
    const canvasEl = q('.dc-canvas');
    const canvasCtx = canvasEl.getContext('2d');
    const notifEls = {
        count: q('.dc-count'),
        view: q('.dc-notif-view'),
        list: q('.dc-notif-list'),
        dismissAll: q('[data-a="dismiss-all"]'),
    };

    let state = null;
    let showNotifs = false;
    let expandedId = null;
    let infoOpen = false;
    let cdpPort = ctx.settings.cdpPort || 9222;

    const drawFrame = source => {
        const w = source.naturalWidth || source.width || source.displayWidth;
        const h = source.naturalHeight || source.height || source.displayHeight;
        if (canvasCtx && w && h) {
            if (canvasEl.width !== w || canvasEl.height !== h) { canvasEl.width = w; canvasEl.height = h; }
            canvasCtx.drawImage(source, 0, 0);
        }
        if (typeof source.close === 'function') source.close();
    };

    const render = next => {
        state = next;
        dotEl.className = `dc-dot${state.connected ? (state.demo ? ' demo' : ' on') : ''}`;
        channelEl.textContent = state.channel ? state.channel.name : 'Discord';
        guildEl.textContent = state.demo
            ? `${state.channel?.guild || 'Voice'} · Demo`
            : (state.connected ? (state.channel?.guild || 'Connected') : 'Offline');
        const hasStreams = state.streams.length > 0;
        liveTopBtn.hidden = !hasStreams;
        stopTopBtn.hidden = !(state.watchedStreamKey || state.activeStreamKey);
        streamBtn.hidden = !hasStreams;
        leaveBtn.hidden = !state.channel;
        muteBtn.disabled = !state.connected;
        deafBtn.disabled = !state.connected;
        muteBtn.classList.toggle('active', state.self.muted);
        deafBtn.classList.toggle('active', state.self.deafened);
        ovMuteBtn.classList.toggle('active', state.self.muted);
        muteBtn.innerHTML = `${state.self.muted ? SVG_MIC_OFF : SVG_MIC}<span>${state.self.muted ? 'Unmute' : 'Mute'}</span>`;
        deafBtn.innerHTML = `${state.self.deafened ? SVG_DEAF_OFF : SVG_DEAF}<span>${state.self.deafened ? 'Undeafen' : 'Deafen'}</span>`;
        ovMuteBtn.innerHTML = state.self.muted ? SVG_MIC_OFF : SVG_MIC;
        const offline = !state.connected;
        ctx.setAvailable?.(!offline);
        footEl.hidden = offline;
        standbyEl.hidden = !offline;
        if (offline) {
            statusEl.hidden = true;
            membersEl.replaceChildren();
            infoBtn.textContent = infoOpen ? 'Details ▾' : 'Details ▸';
            infoBox.hidden = !infoOpen;
            detailEl.textContent = `Launch Discord with --remote-debugging-port=${cdpPort} or enable Demo Mode in Preferences.`;
            addrEl.textContent = `127.0.0.1:${cdpPort}`;
        } else {
            infoOpen = false;
            renderMembers(membersEl, statusEl, state);
        }
        renderStreams(streamView, streamTabsEl, state);
        renderNotifs(notifEls, state, showNotifs, expandedId);
    };

    const client = createDiscordClient({
        bus: ctx.bus,
        demoMode: ctx.settings.demoMode !== false,
        maxNotifications: ctx.settings.maxNotifications ?? 20,
        onState: render,
        onFrame: drawFrame,
        demo,
    });
    ctx.onSettings(next => {
        cdpPort = next.cdpPort || 9222;
        client.setOptions({demoMode: next.demoMode !== false, maxNotifications: next.maxNotifications ?? 20});
        if (state && !state.connected) render(state);
    });

    el.addEventListener('click', ev => {
        const btn = ev.target.closest('button[data-a]');
        if (!btn || btn.disabled || !state) return;
        const {a, id, key} = btn.dataset;
        if (a === 'self-mute') client.send({t: 'toggle_self_mute'});
        else if (a === 'self-deaf') client.send({t: 'toggle_self_deaf'});
        else if (a === 'mute-user') client.send({t: 'toggle_user_mute', userId: id});
        else if (a === 'watch' && key) { showNotifs = false; client.send({t: 'watch_stream', streamKey: key}); }
        else if (a === 'open-stream' && state.streams.length) {
            showNotifs = false;
            client.send({t: 'watch_stream', streamKey: state.activeStreamKey || state.streams[0].key});
        } else if (a === 'hide-stream') client.send({t: 'hide_stream'});
        else if (a === 'stop-stream') client.send({t: 'stop_stream'});
        else if (a === 'disconnect-voice') client.send({t: 'disconnect_voice'});
        else if (a === 'open-notifs') { showNotifs = !showNotifs; renderNotifs(notifEls, state, showNotifs, expandedId); }
        else if (a === 'close-notifs') { showNotifs = false; renderNotifs(notifEls, state, showNotifs, expandedId); }
        else if (a === 'notif-read' && id) { expandedId = expandedId === id ? null : id; client.send({t: 'read_notification', id}); }
        else if (a === 'notif-dismiss' && id) { if (expandedId === id) expandedId = null; client.send({t: 'dismiss_notification', id}); }
        else if (a === 'dismiss-all') { expandedId = null; client.send({t: 'dismiss_all_notifications'}); }
        else if (a === 'toggle-info') { infoOpen = !infoOpen; render(state); }
    }, {signal: ctx.signal});

    return () => client.destroy();
}
