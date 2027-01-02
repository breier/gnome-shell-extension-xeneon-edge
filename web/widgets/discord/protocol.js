// SPDX-License-Identifier: GPL-2.0-or-later
const ALLOWED_ACTIONS = new Set([
    'toggle_self_mute', 'toggle_self_deaf', 'toggle_user_mute',
    'watch_stream', 'hide_stream', 'stop_stream', 'disconnect_voice',
    'read_notification', 'dismiss_notification', 'dismiss_all_notifications',
]);
const clampMaxNotifs = n => Math.max(5, Math.min(50, Math.round(Number(n) || 20)));

const DEMO_SPEAK_MS = 1400;
const DEMO_FRAME_MS = 100;
const MAX_MEMBERS = 64;
const MAX_STREAMS = 16;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export function isSafeImageDataUrl(url) {
    return typeof url === 'string' && SAFE_DATA_IMAGE_RE.test(url);
}

const clip = (v, max = 128) => (typeof v === 'string' ? v.slice(0, max) : '');

export function normalizeNotification(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id)
        return null;
    return {
        id: clip(raw.id, 64),
        author: clip(raw.author, 64) || 'Unknown',
        channel: clip(raw.channel, 64),
        content: clip(raw.content, 512),
        ts: Number.isFinite(raw.ts) ? raw.ts : Date.now(),
        read: Boolean(raw.read),
        kind: raw.kind === 'dm' || raw.kind === 'mention' ? raw.kind : 'message',
        avatar: isSafeImageDataUrl(raw.avatar) ? raw.avatar : null,
    };
}

function normalizeMember(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id)
        return null;
    return {
        id: clip(raw.id, 64),
        name: clip(raw.name, 64) || 'Unknown',
        isSelf: Boolean(raw.isSelf),
        speaking: Boolean(raw.speaking),
        muted: Boolean(raw.muted),
        deafened: Boolean(raw.deafened),
        serverMuted: Boolean(raw.serverMuted),
        localMuted: Boolean(raw.localMuted),
        streaming: Boolean(raw.streaming),
        streamKey: clip(raw.streamKey, 128) || null,
        avatar: isSafeImageDataUrl(raw.avatar) ? raw.avatar : null,
    };
}

export function normalizeState(raw, maxNotifications = 20) {
    const limit = clampMaxNotifs(maxNotifications);
    const channel = raw?.channel && typeof raw.channel === 'object'
        ? {id: clip(raw.channel.id, 64), name: clip(raw.channel.name, 64) || 'Voice', guild: clip(raw.channel.guild, 64)}
        : null;
    const members = Array.isArray(raw?.members) ? raw.members.map(normalizeMember).filter(Boolean).slice(0, MAX_MEMBERS) : [];
    const streams = Array.isArray(raw?.streams)
        ? raw.streams.filter(s => s && typeof s.key === 'string' && s.key)
            .map(s => ({key: clip(s.key, 128), ownerId: clip(s.ownerId, 64), ownerName: clip(s.ownerName, 64) || 'Stream'}))
            .slice(0, MAX_STREAMS)
        : [];
    const notifications = Array.isArray(raw?.notifications)
        ? raw.notifications.map(normalizeNotification).filter(Boolean).slice(0, limit)
        : [];
    const self = raw?.self && typeof raw.self === 'object'
        ? {id: clip(raw.self.id, 64), name: clip(raw.self.name, 64) || 'You', muted: Boolean(raw.self.muted), deafened: Boolean(raw.self.deafened)}
        : {id: '', name: 'You', muted: false, deafened: false};
    return {
        connected: Boolean(raw?.connected),
        demo: Boolean(raw?.demo),
        self,
        channel,
        members,
        streams,
        activeStreamKey: clip(raw?.activeStreamKey, 128) || null,
        watchedStreamKey: clip(raw?.watchedStreamKey, 128) || null,
        notifications,
    };
}

const emptyState = () => normalizeState({connected: false, demo: false});

export function createDiscordClient({bus, demoMode = true, maxNotifications = 20, onState, onFrame, demo = null}) {
    let isDemo = Boolean(demoMode && demo);
    let maxNotifs = clampMaxNotifs(maxNotifications);
    let state = emptyState();
    let unsubs = [];
    let speakTimer = 0;
    let frameTimer = 0;
    let frameTick = 0;
    let demoCanvas = null;
    let decoding = false;
    let destroyed = false;

    const emit = () => { if (!destroyed) onState(state); };
    const stopAll = () => {
        if (speakTimer) { clearInterval(speakTimer); speakTimer = 0; }
        if (frameTimer) { clearInterval(frameTimer); frameTimer = 0; }
        for (const off of unsubs) off();
        unsubs = [];
    };
    const syncDemoFrames = () => {
        if (frameTimer) { clearInterval(frameTimer); frameTimer = 0; }
        if (!isDemo || !demo || !onFrame || !state.activeStreamKey || destroyed) return;
        if (!demoCanvas) {
            demoCanvas = typeof OffscreenCanvas !== 'undefined'
                ? new OffscreenCanvas(demo.DEMO_W, demo.DEMO_H)
                : Object.assign(document.createElement('canvas'), {width: demo.DEMO_W, height: demo.DEMO_H});
        }
        const ownerName = state.streams.find(s => s.key === state.activeStreamKey)?.ownerName || 'Stream';
        const push = () => { demo.drawDemoFrame(demoCanvas, ++frameTick, ownerName); onFrame(demoCanvas); };
        push();
        frameTimer = setInterval(push, DEMO_FRAME_MS);
    };
    const start = () => {
        stopAll();
        if (isDemo && demo) {
            state = demo.createDemoState(maxNotifs);
            emit();
            speakTimer = setInterval(() => {
                if (!isDemo || destroyed) return;
                const eligible = state.members.filter(m => !m.muted && !m.deafened && !m.localMuted && !m.serverMuted);
                const active = eligible.length ? eligible[Math.floor(Math.random() * eligible.length)].id : null;
                state = {...state, members: state.members.map(m => ({...m, speaking: m.id === active}))};
                emit();
            }, DEMO_SPEAK_MS);
            return;
        }
        state = emptyState();
        emit();
        unsubs.push(bus.on('discord', msg => { if (!isDemo && msg?.discord) { state = normalizeState(msg.discord, maxNotifs); emit(); } }));
        unsubs.push(bus.on('discord_notification', msg => {
            if (isDemo) return;
            const item = normalizeNotification(msg?.item);
            if (item) { state = {...state, notifications: [item, ...state.notifications.filter(n => n.id !== item.id)].slice(0, maxNotifs)}; emit(); }
        }));
        unsubs.push(bus.on('discord_frame', msg => {
            if (isDemo || decoding || !onFrame || !isSafeImageDataUrl(msg?.data) || typeof Image === 'undefined') return;
            decoding = true;
            const img = new Image();
            img.onload = () => { decoding = false; if (!destroyed && !isDemo && state.activeStreamKey) onFrame(img); };
            img.onerror = () => { decoding = false; };
            img.src = msg.data;
        }));
    };
    start();

    return {
        send(cmd) {
            if (destroyed || !cmd || !ALLOWED_ACTIONS.has(cmd.t)) return;
            if (!isDemo) {
                const payload = {t: 'discord_action', action: cmd.t};
                if (cmd.userId !== undefined) payload.userId = cmd.userId;
                if (cmd.streamKey !== undefined) payload.streamKey = cmd.streamKey;
                if (cmd.id !== undefined) payload.id = cmd.id;
                bus.send(payload);
                return;
            }
            const prevKey = state.activeStreamKey;
            state = demo.applyDemoAction(state, cmd);
            if (state.activeStreamKey !== prevKey) syncDemoFrames();
            emit();
        },
        setOptions(opts = {}) {
            const nextDemo = Boolean(opts.demoMode && demo);
            const nextMax = clampMaxNotifs(opts.maxNotifications);
            const maxChanged = nextMax !== maxNotifs;
            maxNotifs = nextMax;
            if (nextDemo !== isDemo) { isDemo = nextDemo; start(); }
            else if (maxChanged) { state = {...state, notifications: state.notifications.slice(0, maxNotifs)}; emit(); }
        },
        destroy() { destroyed = true; stopAll(); demoCanvas = null; },
    };
}
