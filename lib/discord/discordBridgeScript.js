// SPDX-License-Identifier: GPL-2.0-or-later
import {NOTIF_SNIPPET} from './discordNotifScript.js';
import {STREAM_CAPTURE_SNIPPET} from './discordStreamScript.js';

export const BINDING_NAME = '__xeDiscordPush';

export function buildBridgeScript(maxNotifications = 20) {
    const cap = Math.max(5, Math.min(50, Math.round(Number(maxNotifications) || 20)));
    return `(() => {
  if (window.__xeDiscordBridge && typeof window.__xeDiscordBridge.destroy === 'function')
    window.__xeDiscordBridge.destroy();
  const MAX_NOTIFS = ${cap};
  const PUSH_THROTTLE_MS = 100;
  const push = payload => {
    const fn = window[${JSON.stringify(BINDING_NAME)}];
    if (typeof fn === 'function') fn(JSON.stringify(payload));
  };
  const getRequire = () => {
    let best = null, bestLen = -1;
    try {
      const chunk = window.webpackChunkdiscord_app;
      if (chunk && typeof chunk.push === 'function') {
        const cid = Math.floor(Math.random() * 1e9) + 1;
        chunk.push([[cid], {}, r => {
          const len = r && r.c ? Object.keys(r.c).length : -1;
          if (len > bestLen) { best = r; bestLen = len; }
        }]);
        if (typeof chunk.pop === 'function') chunk.pop();
      }
    } catch (e) { console.warn('[xeneon-edge] webpack lookup failed:', e?.message); }
    return best;
  };
  const isReal = v => {
    if (!v || (typeof v !== 'object' && typeof v !== 'function') || v === window) return false;
    try { return typeof v.__xeNope === 'undefined'; } catch (e) { void e; return false; }
  };
  const eachExport = (req, fn) => {
    if (!req || !req.c) return null;
    for (const id of Object.keys(req.c)) {
      const m = req.c[id] && req.c[id].exports;
      if (!isReal(m)) continue;
      try { if (fn(m)) return m; } catch (e) { void e; }
      let keys = [];
      try { keys = Object.keys(m); } catch (e) { void e; }
      for (const k of keys) {
        let v;
        try { v = m[k]; } catch (e) { void e; continue; }
        if (!isReal(v)) continue;
        try { if (fn(v)) return v; } catch (e) { void e; }
      }
    }
    return null;
  };
  const has = (m, keys) => m && keys.every(k => typeof m[k] === 'function');
  const isStoreNamed = (v, name) => (typeof v.getName === 'function' && v.getName() === name) ||
    (v.constructor && v.constructor.displayName === name) || v.displayName === name;
  const findStore = (req, name, fb) => eachExport(req, v => isStoreNamed(v, name)) || eachExport(req, fb);
  const req = getRequire();
  const UserStore = findStore(req, 'UserStore', m => has(m, ['getCurrentUser', 'getUser']));
  const ChannelStore = findStore(req, 'ChannelStore', m => has(m, ['getChannel', 'getDMFromUserId']));
  const GuildStore = findStore(req, 'GuildStore', m => has(m, ['getGuild', 'getGuilds']));
  const SelectedChannelStore = findStore(req, 'SelectedChannelStore', m => has(m, ['getVoiceChannelId', 'getChannelId']));
  const RTCConnectionStore = findStore(req, 'RTCConnectionStore', m => has(m, ['getChannelId', 'getState']));
  const VoiceStateStore = findStore(req, 'VoiceStateStore', m => has(m, ['getVoiceStatesForChannel']));
  const MediaEngineStore = findStore(req, 'MediaEngineStore', m => has(m, ['isSelfMute', 'isSelfDeaf', 'isLocalMute']));
  const SpeakingStore = findStore(req, 'SpeakingStore', m => has(m, ['isSpeaking']));
  const StreamStore = findStore(req, 'ApplicationStreamingStore',
    m => has(m, ['getAllApplicationStreamsForChannel']) || has(m, ['getAllActiveStreamsForChannel']));
  const AudioActions = eachExport(req, m => has(m, ['toggleSelfMute', 'toggleSelfDeaf', 'toggleLocalMute']));
  const VoiceActions = eachExport(req, m => has(m, ['selectVoiceChannel']) || has(m, ['disconnect']));
  const Dispatcher = (VoiceStateStore && VoiceStateStore._dispatcher) ||
    (SelectedChannelStore && SelectedChannelStore._dispatcher) || (UserStore && UserStore._dispatcher) ||
    eachExport(req, m => has(m, ['subscribe', 'unsubscribe', 'dispatch']));
  const missing = [['SelectedChannelStore', SelectedChannelStore], ['VoiceStateStore', VoiceStateStore],
    ['Dispatcher', Dispatcher], ['UserStore', UserStore]].filter(p => !p[1]).map(p => p[0]);
  let notifications = [], activeStreamKey = null, timer = 0, lastPush = 0;
  let rawStreamMap = new Map();
${STREAM_CAPTURE_SNIPPET}
  const memberName = (u, vs) => (vs && vs.nick) || (u && (u.globalName || u.username)) || 'Unknown';
  const toEntries = raw => {
    if (!raw) return [];
    if (raw instanceof Map) return Array.from(raw.entries());
    if (Array.isArray(raw)) return raw.map(vs => [vs && vs.userId, vs]).filter(p => p[0]);
    return Object.keys(raw).map(k => [k, raw[k]]);
  };
  const channelStreams = vcId => {
    if (!vcId || !StreamStore) return [];
    const app = StreamStore.getAllApplicationStreamsForChannel ? (StreamStore.getAllApplicationStreamsForChannel(vcId) || []) : [];
    const act = StreamStore.getAllActiveStreamsForChannel ? (StreamStore.getAllActiveStreamsForChannel(vcId) || []) : [];
    const merged = [...app];
    for (const s of act) { if (s && !merged.some(x => x && x.ownerId === s.ownerId)) merged.push(s); }
    return merged;
  };
  const currentVcId = () => (SelectedChannelStore && SelectedChannelStore.getVoiceChannelId && SelectedChannelStore.getVoiceChannelId()) ||
    (RTCConnectionStore && RTCConnectionStore.getChannelId && RTCConnectionStore.getChannelId()) || null;
  const buildState = () => {
    const me = UserStore && UserStore.getCurrentUser();
    const vcId = currentVcId();
    const ch = vcId && ChannelStore ? ChannelStore.getChannel(vcId) : null;
    const guild = ch && ch.guild_id && GuildStore ? GuildStore.getGuild(ch.guild_id) : null;
    const selfMuted = Boolean(MediaEngineStore && MediaEngineStore.isSelfMute());
    const selfDeaf = Boolean(MediaEngineStore && MediaEngineStore.isSelfDeaf());
    const entries = toEntries(vcId && VoiceStateStore ? VoiceStateStore.getVoiceStatesForChannel(vcId) : null);
    const members = [], streams = [];
    const nextMap = new Map();
    const rawStreams = channelStreams(vcId);
    for (const [uid, vs] of entries) {
      const u = UserStore ? UserStore.getUser(uid) : null;
      const isSelf = Boolean(me && uid === me.id);
      const st = rawStreams.find(s => s && s.ownerId === uid) ||
        (StreamStore && StreamStore.getAnyStreamForUser ? StreamStore.getAnyStreamForUser(uid) : null);
      const sKey = st ? encodeStreamKey(st, ch && ch.guild_id, vcId, uid) : null;
      const name = memberName(u, vs);
      if (sKey) { streams.push({key: sKey, ownerId: uid, ownerName: name}); nextMap.set(sKey, st); }
      members.push({
        id: uid, name, isSelf,
        speaking: Boolean(SpeakingStore && SpeakingStore.isSpeaking(uid)),
        muted: Boolean(isSelf ? selfMuted : (vs && vs.selfMute)),
        deafened: Boolean(isSelf ? selfDeaf : (vs && vs.selfDeaf)),
        serverMuted: Boolean(vs && (vs.mute || vs.suppress)),
        localMuted: Boolean(!isSelf && MediaEngineStore && MediaEngineStore.isLocalMute(uid)),
        streaming: Boolean((vs && vs.selfStream) || sKey),
        streamKey: sKey, avatar: null,
      });
    }
    rawStreamMap = nextMap;
    members.sort((a, b) => (b.speaking - a.speaking) || a.name.localeCompare(b.name));
    const activeList = vcId && StreamStore && StreamStore.getAllActiveStreamsForChannel ? (StreamStore.getAllActiveStreamsForChannel(vcId) || []) : [];
    const watchedObj = activeList.find(s => s && (!me || s.ownerId !== me.id)) || null;
    const watchedStreamKey = watchedObj ? encodeStreamKey(watchedObj, ch && ch.guild_id, vcId, watchedObj.ownerId) : null;
    if (activeStreamKey && !streams.some(s => s.key === activeStreamKey)) { activeStreamKey = null; stopStreamCapture(); }
    return {
      connected: true, demo: false,
      self: {id: me ? me.id : '', name: me ? (me.globalName || me.username) : 'You', muted: selfMuted, deafened: selfDeaf},
      channel: vcId ? {id: vcId, name: (ch && ch.name) || 'Voice', guild: guild ? guild.name : 'Direct'} : null,
      members, streams, activeStreamKey, watchedStreamKey, notifications,
    };
  };
  const pushNow = () => { if (timer) { clearTimeout(timer); timer = 0; } lastPush = Date.now(); push({type: 'state', state: buildState()}); };
  const schedulePush = () => { if (!timer) timer = setTimeout(pushNow, Math.max(0, PUSH_THROTTLE_MS - (Date.now() - lastPush))); };
${NOTIF_SNIPPET}
  const events = [
    'VOICE_STATE_UPDATES', 'SPEAKING', 'AUDIO_TOGGLE_SELF_MUTE', 'AUDIO_TOGGLE_SELF_DEAF',
    'AUDIO_TOGGLE_LOCAL_MUTE', 'STREAM_CREATE', 'STREAM_DELETE', 'STREAM_UPDATE', 'STREAM_CLOSE',
    'RTC_CONNECTION_STATE', 'VOICE_CHANNEL_SELECT',
  ];
  if (Dispatcher) {
    for (const name of events) Dispatcher.subscribe(name, schedulePush);
    Dispatcher.subscribe('NOTIFICATION_CREATE', onNotifCreate);
    Dispatcher.subscribe('RPC_NOTIFICATION_CREATE', onRpcNotif);
    Dispatcher.subscribe('MESSAGE_CREATE', onMsg);
  }
  const handleAction = cmd => {
    if (!cmd || typeof cmd.t !== 'string') return;
    if (cmd.t === 'toggle_self_mute' && AudioActions) AudioActions.toggleSelfMute();
    else if (cmd.t === 'toggle_self_deaf' && AudioActions) AudioActions.toggleSelfDeaf();
    else if (cmd.t === 'toggle_user_mute' && AudioActions && typeof cmd.userId === 'string') {
      const me = UserStore && UserStore.getCurrentUser();
      if (!me || cmd.userId !== me.id) AudioActions.toggleLocalMute(cmd.userId);
    } else if (cmd.t === 'watch_stream' && typeof cmd.streamKey === 'string') {
      activeStreamKey = cmd.streamKey;
      startStreamCapture(rawStreamMap.get(cmd.streamKey) || null);
    } else if (cmd.t === 'hide_stream') { activeStreamKey = null; stopStreamCapture(); }
    else if (cmd.t === 'stop_stream') {
      const targetKey = activeStreamKey, me = UserStore && UserStore.getCurrentUser();
      activeStreamKey = null;
      closeWatchedStreams(targetKey, currentVcId(), me ? me.id : '');
    } else if (cmd.t === 'disconnect_voice') {
      activeStreamKey = null; stopStreamCapture();
      if (VoiceActions && typeof VoiceActions.selectVoiceChannel === 'function') VoiceActions.selectVoiceChannel(null);
      else if (VoiceActions && typeof VoiceActions.disconnect === 'function') VoiceActions.disconnect();
      else if (Dispatcher) Dispatcher.dispatch({type: 'VOICE_CHANNEL_SELECT', channelId: null, guildId: null});
    } else if (cmd.t === 'read_notification' && typeof cmd.id === 'string')
      notifications = notifications.map(n => (n.id === cmd.id ? {...n, read: true} : n));
    else if (cmd.t === 'dismiss_notification' && typeof cmd.id === 'string')
      notifications = notifications.filter(n => n.id !== cmd.id);
    else if (cmd.t === 'dismiss_all_notifications') notifications = [];
    pushNow();
  };
  const destroy = () => {
    stopStreamCapture();
    if (timer) { clearTimeout(timer); timer = 0; }
    if (Dispatcher) {
      for (const name of events) Dispatcher.unsubscribe(name, schedulePush);
      Dispatcher.unsubscribe('NOTIFICATION_CREATE', onNotifCreate);
      Dispatcher.unsubscribe('RPC_NOTIFICATION_CREATE', onRpcNotif);
      Dispatcher.unsubscribe('MESSAGE_CREATE', onMsg);
    }
  };
  window.__xeDiscordBridge = {handleAction, pushNow, destroy};
  const ok = Boolean(Dispatcher && VoiceStateStore && SelectedChannelStore);
  seedUnreadNotifs();
  if (ok) pushNow();
  return {ok, missing};
})()`;
}
