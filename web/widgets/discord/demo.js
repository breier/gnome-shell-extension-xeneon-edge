// SPDX-License-Identifier: GPL-2.0-or-later
export const DEMO_W = 640;
export const DEMO_H = 360;

export const ALLOWED_ACTIONS = new Set([
    'toggle_self_mute', 'toggle_self_deaf', 'toggle_user_mute',
    'watch_stream', 'hide_stream', 'stop_stream', 'disconnect_voice',
    'read_notification', 'dismiss_notification', 'dismiss_all_notifications',
]);

export const clampMaxNotifs = n => Math.max(5, Math.min(50, Number(n) || 20));

export function createDemoState(maxNotifications = 20, now = Date.now()) {
    const member = (id, name, extra = {}) => ({
        id, name, isSelf: false, speaking: false, muted: false, deafened: false,
        serverMuted: false, localMuted: false, streaming: false, streamKey: null, avatar: null, ...extra,
    });
    return {
        connected: true,
        demo: true,
        self: {id: 'demo-self', name: 'You', muted: false, deafened: false},
        channel: {id: 'vc-1', name: 'Squad Comms', guild: 'Star Citizens'},
        members: [
            member('demo-self', 'You', {isSelf: true}),
            member('demo-alex', 'Alex', {speaking: true}),
            member('demo-maya', 'Maya', {streaming: true, streamKey: 'demo:maya'}),
            member('demo-sam', 'Sam', {muted: true}),
            member('demo-kai', 'Kai', {deafened: true, localMuted: true}),
        ],
        streams: [{key: 'demo:maya', ownerId: 'demo-maya', ownerName: 'Maya'}],
        activeStreamKey: null,
        watchedStreamKey: null,
        notifications: [
            {
                id: 'n1', author: 'Maya', channel: 'DM', kind: 'dm', read: false, avatar: null, ts: now - 45000,
                content: 'Sharing my radar view in Squad Comms — jumping to MicroTech in 2 mins!',
            },
            {
                id: 'n2', author: 'Alex', channel: '#general', kind: 'mention', read: false, avatar: null, ts: now - 240000,
                content: '@You are you bringing the Corsair or should we crew up in the Carrack tonight?',
            },
            {
                id: 'n3', author: 'Sam', channel: '#ops-briefing', kind: 'message', read: true, avatar: null, ts: now - 900000,
                content: 'Refueled and stocked medpens at Port Tressler hangar 4. Ready whenever everyone is set.',
            },
        ].slice(0, clampMaxNotifs(maxNotifications)),
    };
}

export function applyDemoAction(state, cmd) {
    if (!cmd || !ALLOWED_ACTIONS.has(cmd.t)) return state;
    const self = {...state.self};
    let channel = state.channel;
    let members = state.members;
    let streams = state.streams;
    let activeStreamKey = state.activeStreamKey;
    let watchedStreamKey = state.watchedStreamKey ?? null;
    let notifications = state.notifications;
    if (cmd.t === 'toggle_self_mute') {
        self.muted = !self.muted;
        members = members.map(m => (m.isSelf ? {...m, muted: self.muted, speaking: self.muted ? false : m.speaking} : m));
    } else if (cmd.t === 'toggle_self_deaf') {
        self.deafened = !self.deafened;
        if (self.deafened) self.muted = true;
        members = members.map(m => (m.isSelf ? {...m, deafened: self.deafened, muted: self.muted, speaking: false} : m));
    } else if (cmd.t === 'toggle_user_mute' && typeof cmd.userId === 'string') {
        members = members.map(m => (m.id === cmd.userId && !m.isSelf ? {...m, localMuted: !m.localMuted, speaking: !m.localMuted ? false : m.speaking} : m));
    } else if (cmd.t === 'watch_stream' && typeof cmd.streamKey === 'string') {
        const valid = state.streams.some(s => s.key === cmd.streamKey) ? cmd.streamKey : null;
        activeStreamKey = valid;
        watchedStreamKey = valid;
    } else if (cmd.t === 'hide_stream') {
        activeStreamKey = null;
    } else if (cmd.t === 'stop_stream') {
        activeStreamKey = null;
        watchedStreamKey = null;
    } else if (cmd.t === 'disconnect_voice') {
        channel = null; members = []; streams = []; activeStreamKey = null; watchedStreamKey = null;
    } else if (cmd.t === 'read_notification' && typeof cmd.id === 'string') {
        notifications = notifications.map(n => (n.id === cmd.id ? {...n, read: true} : n));
    } else if (cmd.t === 'dismiss_notification' && typeof cmd.id === 'string') {
        notifications = notifications.filter(n => n.id !== cmd.id);
    } else if (cmd.t === 'dismiss_all_notifications') {
        notifications = [];
    }
    return {...state, self, channel, members, streams, activeStreamKey, watchedStreamKey, notifications};
}

export function drawDemoFrame(canvas, tick, ownerName) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const t = tick * 0.1;
    const grad = ctx.createLinearGradient(0, 0, DEMO_W, DEMO_H);
    grad.addColorStop(0, '#0b1220');
    grad.addColorStop(1, '#18243d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, DEMO_W, DEMO_H);
    ctx.strokeStyle = 'rgba(79, 209, 197, 0.16)';
    ctx.lineWidth = 1;
    for (let x = 0; x < DEMO_W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, DEMO_H); ctx.stroke(); }
    for (let y = 0; y < DEMO_H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(DEMO_W, y); ctx.stroke(); }
    const cx = DEMO_W / 2;
    const cy = DEMO_H / 2;
    ctx.strokeStyle = 'rgba(79, 209, 197, 0.35)';
    ctx.beginPath(); ctx.arc(cx, cy, 110, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 65, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#4fd1c5';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(t) * 110, cy + Math.sin(t) * 110); ctx.stroke();
    ctx.fillStyle = '#ffcf3f';
    ctx.beginPath(); ctx.arc(cx + Math.cos(t * 0.4 + 1.2) * 72, cy + Math.sin(t * 0.4 + 1.2) * 48, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e8ecf6';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText(`DEMO STREAM · ${ownerName}`, 24, 36);
    ctx.fillStyle = '#8591ab';
    ctx.font = '13px monospace';
    ctx.fillText(`FRAME ${String(tick).padStart(5, '0')} · 640×360 @ 10 FPS`, 24, DEMO_H - 22);
}
