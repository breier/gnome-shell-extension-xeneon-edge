// SPDX-License-Identifier: GPL-2.0-or-later
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const isSafeImageDataUrl = url => typeof url === 'string' && SAFE_DATA_IMAGE_RE.test(url);

const ico = (d, sz = 18) => `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const SVG_MIC = ico('<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"/>');
export const SVG_MIC_OFF = ico('<path d="m2 2 20 20M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23M12 19v3"/>');
export const SVG_DEAF = ico('<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3ZM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3Z"/>');
export const SVG_DEAF_OFF = ico('<path d="m2 2 20 20M3 18v-6a9 9 0 0 1 15-6.7M21 12v6M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3Z"/>');
export const SVG_BELL = ico('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/>');
export const SVG_TV = ico('<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>');
export const SVG_TV_OFF = ico('<path d="m2 2 20 20M7 4h13a2 2 0 0 1 2 2v10M2 6v10a2 2 0 0 0 2 2h14M8 21h8M12 18v3"/>');
export const SVG_PHONE_OFF = ico('<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92v3' +
    'a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3' +
    'a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91M22 2 2 22"/>');
const SVG_VOL = ico('<path d="M11 5 6 9H2v6h4l5 4V5ZM15.54 8.46a5 5 0 0 1 0 7.07"/>', 16);
const SVG_VOL_OFF = ico('<path d="M11 5 6 9H2v6h4l5 4V5ZM22 9l-6 6M16 9l6 6"/>', 16);

function hashHue(seed) {
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360;
    return h;
}

export function relTime(ts) {
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 60) return 'now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m`;
    const hr = Math.floor(min / 60);
    return hr < 24 ? `${hr}h` : `${Math.floor(hr / 24)}d`;
}

function mk(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
}

function makeAvatar(name, url) {
    const box = mk('span', 'dc-avatar');
    if (isSafeImageDataUrl(url)) {
        const img = mk('img');
        img.src = url;
        img.alt = '';
        box.appendChild(img);
    } else {
        box.style.background = `hsl(${hashHue(name)} 45% 32%)`;
        box.textContent = (name || '?').slice(0, 2).toUpperCase();
    }
    return box;
}

export function renderMembers(membersEl, statusEl, state) {
    membersEl.replaceChildren();
    if (!state.channel) {
        statusEl.hidden = false;
        statusEl.textContent = 'Not in a voice channel';
        return;
    }
    statusEl.hidden = true;
    const sorted = [...state.members].sort((a, b) => (b.speaking - a.speaking) || a.name.localeCompare(b.name));
    for (const m of sorted) {
        const row = mk('div', `dc-member${m.speaking ? ' speaking' : ''}${m.localMuted ? ' local-muted' : ''}`);
        const info = mk('div', 'dc-member-info');
        const flags = mk('div', 'dc-flags');
        if (m.serverMuted) flags.appendChild(mk('span', 'dc-badge bad', 'SRV'));
        else if (m.muted) flags.appendChild(mk('span', 'dc-badge dim', 'MUTE'));
        if (m.deafened) flags.appendChild(mk('span', 'dc-badge dim', 'DEAF'));
        if (m.localMuted) flags.appendChild(mk('span', 'dc-badge bad', 'MUTED'));
        info.append(mk('span', 'dc-member-name', m.isSelf ? `${m.name} (you)` : m.name), flags);
        row.append(makeAvatar(m.name, m.avatar), info);
        if (m.streaming && m.streamKey) {
            const live = mk('button', 'dc-live-chip', 'LIVE');
            live.dataset.a = 'watch';
            live.dataset.key = m.streamKey;
            row.appendChild(live);
        }
        if (!m.isSelf) {
            const mBtn = mk('button', `dc-user-mute${m.localMuted ? ' active' : ''}`);
            mBtn.dataset.a = 'mute-user';
            mBtn.dataset.id = m.id;
            mBtn.setAttribute('aria-label', m.localMuted ? `Unmute ${m.name}` : `Mute ${m.name}`);
            mBtn.innerHTML = m.localMuted ? SVG_VOL_OFF : SVG_VOL;
            row.appendChild(mBtn);
        }
        membersEl.appendChild(row);
    }
}

export function renderStreams(streamView, streamTabsEl, state) {
    const watching = Boolean(state.activeStreamKey);
    streamView.hidden = !watching;
    if (!watching) return;
    streamTabsEl.replaceChildren();
    for (const s of state.streams) {
        const tab = mk('button', `dc-pill${s.key === state.activeStreamKey ? ' active' : ''}`, `LIVE · ${s.ownerName}`);
        tab.dataset.a = 'watch';
        tab.dataset.key = s.key;
        streamTabsEl.appendChild(tab);
    }
}

export function renderNotifs(els, state, showNotifs, expandedId) {
    const unread = state.notifications.filter(n => !n.read).length;
    els.count.hidden = unread === 0;
    els.count.textContent = unread > 99 ? '99+' : String(unread);
    els.view.hidden = !showNotifs;
    els.dismissAll.disabled = state.notifications.length === 0;
    if (!showNotifs) return;
    els.list.replaceChildren();
    if (!state.notifications.length) {
        els.list.appendChild(mk('div', 'dc-status', 'No notifications'));
        return;
    }
    for (const n of state.notifications) {
        const card = mk('div', `dc-notif${n.read ? '' : ' unread'}${expandedId === n.id ? ' expanded' : ''}`);
        const body = mk('button', 'dc-notif-body');
        body.dataset.a = 'notif-read';
        body.dataset.id = n.id;
        const meta = mk('div', 'dc-notif-meta');
        meta.append(mk('strong', '', n.author), mk('span', '', n.channel || n.kind.toUpperCase()), mk('time', '', relTime(n.ts)));
        body.append(meta, mk('div', 'dc-notif-text', n.content));
        const dismiss = mk('button', 'dc-notif-x', '×');
        dismiss.dataset.a = 'notif-dismiss';
        dismiss.dataset.id = n.id;
        dismiss.setAttribute('aria-label', 'Dismiss notification');
        card.append(body, dismiss);
        els.list.appendChild(card);
    }
}
