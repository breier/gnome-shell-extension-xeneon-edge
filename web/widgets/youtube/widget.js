// SPDX-License-Identifier: GPL-2.0-or-later
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const OPENING_FLASH_MS = 900;
const FEED_LABELS = {subscriptions: 'Subscriptions', home: 'Home', watch_later: 'Watch Later'};
const SVG_YT = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">' +
    '<path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 ' +
    '31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 ' +
    '2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.3 3.6-6.3 3.6Z"/></svg>';
const SVG_REFRESH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
    'stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
const SVG_CHECK_BADGE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
    'stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4.5 4.5L19 7"/></svg>';
const SVG_WL = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const SVG_WL_SAVED = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
    'stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M21 12a9 9 0 1 1-3.2-6.9"/><path d="m9 12 2.2 2.2L16 9.4"/></svg>';
const SVG_MARK_WATCHED = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.4 2.4 4.8-5"/></svg>';

function mk(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
}

function buildCard(item, isOpening) {
    const card = mk('div', `yt-card${isOpening ? ' opening' : ''}${item.watched ? ' watched' : ''}`);
    const main = mk('button', 'yt-card-main');
    main.dataset.a = 'open';
    main.dataset.id = item.id;

    const thumbWrap = mk('div', 'yt-thumb');
    const img = mk('img');
    img.src = `/api/yt-thumb?id=${encodeURIComponent(item.id)}`;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => { img.remove(); thumbWrap.classList.add('empty'); }, {once: true});
    thumbWrap.appendChild(img);
    if (item.watched) {
        const flag = mk('span', 'yt-watched-flag');
        flag.setAttribute('aria-label', 'Watched');
        flag.innerHTML = SVG_CHECK_BADGE;
        thumbWrap.appendChild(flag);
    } else if (item.watchedPercent > 0) {
        const prog = mk('span', 'yt-prog');
        const fill = mk('i');
        fill.style.width = `${Math.min(100, Math.max(0, Number(item.watchedPercent) || 0))}%`;
        prog.appendChild(fill);
        thumbWrap.appendChild(prog);
    }
    if (item.live)
        thumbWrap.appendChild(mk('span', 'yt-dur live', 'LIVE'));
    else if (item.duration)
        thumbWrap.appendChild(mk('span', 'yt-dur', item.duration));

    const info = mk('div', 'yt-info');
    info.appendChild(mk('div', 'yt-title', item.title || item.id));
    const meta = mk('div', 'yt-meta');
    if (item.channel) meta.appendChild(mk('span', 'yt-chan', item.channel));
    if (item.meta) meta.appendChild(mk('time', '', item.meta));
    info.appendChild(meta);
    main.append(thumbWrap, info);

    const actions = mk('div', 'yt-actions');
    const wlBtn = mk('button', `yt-act${item.inWatchLater ? ' active-wl' : ''}`);
    wlBtn.dataset.a = 'wl';
    wlBtn.dataset.id = item.id;
    wlBtn.setAttribute('aria-label', item.inWatchLater ? 'Remove from Watch Later' : 'Add to Watch Later');
    wlBtn.innerHTML = item.inWatchLater ? SVG_WL_SAVED : SVG_WL;
    const watchBtn = mk('button', `yt-act${item.watched ? ' active-watched' : ''}`);
    watchBtn.dataset.a = 'watched';
    watchBtn.dataset.id = item.id;
    watchBtn.setAttribute('aria-label', item.watched ? 'Mark as unwatched' : 'Mark as watched');
    watchBtn.innerHTML = SVG_MARK_WATCHED;
    actions.append(wlBtn, watchBtn);

    card.append(main, actions);
    return card;
}

export function mount(el, {bus, signal}) {
    el.innerHTML = `<div class="yt-root">
      <header class="yt-head">
        <div class="yt-brand">${SVG_YT}</div>
        <div class="yt-tabs">
          <button class="yt-pill active" data-a="feed" data-f="subscriptions">Subscriptions</button>
          <button class="yt-pill" data-a="feed" data-f="home">Home</button>
          <button class="yt-pill" data-a="feed" data-f="watch_later">Watch Later</button>
        </div>
        <button class="yt-icon-btn" data-a="refresh" aria-label="Refresh feed">${SVG_REFRESH}</button>
      </header>
      <div class="yt-body">
        <div class="yt-standby" hidden>
          <strong class="yt-sb-title"></strong>
          <button class="yt-signin-btn" data-a="signin" hidden>Open YouTube</button>
          <button class="yt-info-toggle" data-a="toggle-info">Details ▸</button>
          <div class="yt-info-box" hidden><span class="yt-sb-detail"></span></div>
        </div>
        <div class="yt-list"></div>
      </div>
    </div>`;

    const q = sel => el.querySelector(sel);
    const tabBtns = Array.from(el.querySelectorAll('[data-a="feed"]'));
    const refreshBtn = q('[data-a="refresh"]');
    const standbyEl = q('.yt-standby');
    const sbTitleEl = q('.yt-sb-title');
    const signinBtn = q('[data-a="signin"]');
    const infoBtn = q('[data-a="toggle-info"]');
    const infoBox = q('.yt-info-box');
    const sbDetailEl = q('.yt-sb-detail');
    const listEl = q('.yt-list');

    let state = {activeFeed: 'subscriptions', signedIn: false, loading: false, error: '', items: [], updatedAt: 0};
    let infoOpen = false;
    let openingId = null;
    let flashTimer = 0;

    const render = () => {
        const activeFeed = FEED_LABELS[state.activeFeed] ? state.activeFeed : 'subscriptions';
        for (const btn of tabBtns)
            btn.classList.toggle('active', btn.dataset.f === activeFeed);
        refreshBtn.classList.toggle('spinning', Boolean(state.loading));
        refreshBtn.disabled = Boolean(state.loading);

        listEl.replaceChildren();
        if (!state.signedIn) {
            standbyEl.hidden = false;
            signinBtn.hidden = false;
            sbTitleEl.textContent = 'Sign in to YouTube';
            sbDetailEl.textContent = 'Sign in once inside the Xeneon Edge YouTube tab, then return here and tap Refresh.';
            infoBtn.textContent = infoOpen ? 'Details ▾' : 'Details ▸';
            infoBox.hidden = !infoOpen;
            return;
        }
        signinBtn.hidden = true;
        const shown = (state.items || []).filter(i => VIDEO_ID_RE.test(i.id));
        if (!shown.length) {
            standbyEl.hidden = false;
            sbTitleEl.textContent = state.loading
                ? `Loading ${FEED_LABELS[activeFeed]}`
                : (state.error ? 'Feed unavailable' : 'No videos to show');
            sbDetailEl.textContent = state.error || 'Tap Refresh to fetch the latest videos.';
            infoBtn.textContent = infoOpen ? 'Details ▾' : 'Details ▸';
            infoBox.hidden = !infoOpen;
            return;
        }
        standbyEl.hidden = true;
        infoOpen = false;
        for (const item of shown)
            listEl.appendChild(buildCard(item, item.id === openingId));
    };

    const offYt = bus.on('youtube', msg => {
        if (msg?.youtube && typeof msg.youtube === 'object') {
            state = msg.youtube;
            render();
        }
    });

    el.addEventListener('click', ev => {
        const btn = ev.target.closest('button[data-a]');
        if (!btn || btn.disabled) return;
        const {a, id, f} = btn.dataset;
        if (a === 'open' && id && VIDEO_ID_RE.test(id)) {
            openingId = id;
            render();
            if (flashTimer) clearTimeout(flashTimer);
            flashTimer = setTimeout(() => { flashTimer = 0; openingId = null; render(); }, OPENING_FLASH_MS);
            bus.send({t: 'youtube_open', videoId: id});
        } else if (a === 'feed' && FEED_LABELS[f]) {
            if (f !== state.activeFeed) {
                infoOpen = false;
                bus.send({t: 'youtube_feed', feed: f});
            }
        } else if (a === 'wl' && id && VIDEO_ID_RE.test(id)) {
            bus.send({t: 'youtube_action', action: 'watch_later', videoId: id});
        } else if (a === 'watched' && id && VIDEO_ID_RE.test(id)) {
            bus.send({t: 'youtube_action', action: 'watched', videoId: id});
        } else if (a === 'signin') {
            bus.send({t: 'youtube_signin'});
        } else if (a === 'refresh') {
            bus.send({t: 'youtube_refresh'});
        } else if (a === 'toggle-info') {
            infoOpen = !infoOpen;
            render();
        }
    }, {signal});

    render();
    return () => { offYt(); if (flashTimer) clearTimeout(flashTimer); };
}
