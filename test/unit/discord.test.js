// SPDX-License-Identifier: GPL-2.0-or-later
import Soup from 'gi://Soup?version=3.0';

import {selectDiscordTarget} from '../../lib/discord/cdpClient.js';
import {BINDING_NAME, buildBridgeScript} from '../../lib/discord/discordBridgeScript.js';
import {DiscordService, validateDiscordAction} from '../../lib/discord/discordService.js';
import {applyDemoAction, createDemoState} from '../../web/widgets/discord/demo.js';
import {createDiscordClient, isSafeImageDataUrl, normalizeNotification, normalizeState} from '../../web/widgets/discord/protocol.js';
import {wait} from '../fixtures.js';
import {assert, assertEquals, test} from '../harness.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');
const MOCK_CDP_PORT = 19222;

test('discord: isSafeImageDataUrl accepts only base64 raster data URLs', () => {
    assert(isSafeImageDataUrl('data:image/png;base64,iVBORw0KGgo='), 'png accepted');
    assert(isSafeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'), 'jpeg accepted');
    assert(isSafeImageDataUrl('data:image/webp;base64,UklGR'), 'webp accepted');
    assert(isSafeImageDataUrl('data:image/gif;base64,R0lGODlh'), 'gif accepted');
    assert(!isSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), 'svg rejected');
    assert(!isSafeImageDataUrl('https://cdn.discordapp.com/avatars/1.png'), 'remote url rejected');
    assert(!isSafeImageDataUrl('javascript:alert(1)'), 'javascript scheme rejected');
    assert(!isSafeImageDataUrl('data:image/png;base64,bad!chars'), 'invalid base64 rejected');
    assert(!isSafeImageDataUrl(null), 'null rejected');
});

test('discord: normalizeNotification validates required fields and strips unsafe avatars', () => {
    assertEquals(normalizeNotification(null), null, 'null returns null');
    assertEquals(normalizeNotification({author: 'A'}), null, 'missing id returns null');
    const item = normalizeNotification({
        id: 'n1',
        author: 'Maya',
        channel: '#general',
        content: 'hello',
        ts: 12345,
        read: false,
        kind: 'mention',
        avatar: 'https://evil.example/x.png',
    });
    assertEquals(item.id, 'n1', 'id preserved');
    assertEquals(item.kind, 'mention', 'kind preserved');
    assertEquals(item.avatar, null, 'unsafe avatar stripped');
    assertEquals(normalizeNotification({id: 'n2', kind: 'unknown'}).kind, 'message', 'unknown kind defaults to message');
});

test('discord: normalizeState clamps notifications and filters invalid entries', () => {
    const rawNotifs = Array.from({length: 12}, (_, i) => ({id: `n${i}`, author: `U${i}`, content: 'msg'}));
    const st = normalizeState({
        connected: true,
        channel: {id: 'c1', name: 'General', guild: 'G1'},
        members: [{id: 'u1', name: 'Alex', speaking: true, avatar: 'data:image/svg+xml;base64,AAA='}, {name: 'no-id'}],
        streams: [{key: 's1', ownerId: 'u1', ownerName: 'Alex'}, {ownerName: 'bad'}],
        notifications: rawNotifs,
        activeStreamKey: 's'.repeat(200),
        watchedStreamKey: 'w'.repeat(200),
    }, 5);
    assertEquals(st.connected, true, 'connected preserved');
    assertEquals(st.channel, {id: 'c1', name: 'General', guild: 'G1'}, 'channel normalized');
    assertEquals(st.members.length, 1, 'invalid member dropped');
    assertEquals(st.members[0].avatar, null, 'unsafe member avatar stripped');
    assertEquals(st.streams.length, 1, 'invalid stream dropped');
    assertEquals(st.notifications.length, 5, 'notifications clamped to maxNotifications');
    assertEquals(st.activeStreamKey.length, 128, 'activeStreamKey clipped to 128 chars');
    assertEquals(st.watchedStreamKey.length, 128, 'watchedStreamKey clipped to 128 chars');
});

test('discord: applyDemoAction toggles mutes, stream viewer, and notifications', () => {
    let st = createDemoState(20, 1000000);
    assertEquals(st.self.muted, false, 'starts unmuted');

    st = applyDemoAction(st, {t: 'toggle_self_mute'});
    assertEquals(st.self.muted, true, 'self muted');
    assertEquals(st.members.find(m => m.isSelf).muted, true, 'self member synced');

    st = applyDemoAction(st, {t: 'toggle_self_deaf'});
    assertEquals(st.self.deafened, true, 'self deafened');
    assertEquals(st.self.muted, true, 'deafen keeps self muted');

    st = applyDemoAction(st, {t: 'toggle_user_mute', userId: 'demo-alex'});
    assertEquals(st.members.find(m => m.id === 'demo-alex').localMuted, true, 'alex muted');
    assertEquals(st.members.find(m => m.id === 'demo-alex').speaking, false, 'muted user stops speaking');

    st = applyDemoAction(st, {t: 'watch_stream', streamKey: 'demo:maya'});
    assertEquals(st.activeStreamKey, 'demo:maya', 'watching valid stream');
    assertEquals(st.watchedStreamKey, 'demo:maya', 'watchedStreamKey tracks watching stream');
    st = applyDemoAction(st, {t: 'hide_stream'});
    assertEquals(st.activeStreamKey, null, 'hide_stream closes overlay only');
    assertEquals(st.watchedStreamKey, 'demo:maya', 'hide_stream keeps watchedStreamKey active');
    st = applyDemoAction(st, {t: 'watch_stream', streamKey: 'demo:missing'});
    assertEquals(st.activeStreamKey, null, 'unknown stream ignored');
    assertEquals(st.watchedStreamKey, null, 'unknown stream clears watchedStreamKey');

    st = applyDemoAction(st, {t: 'watch_stream', streamKey: 'demo:maya'});
    st = applyDemoAction(st, {t: 'stop_stream'});
    assertEquals(st.activeStreamKey, null, 'stream stopped');
    assertEquals(st.watchedStreamKey, null, 'stop_stream clears watchedStreamKey');

    st = applyDemoAction(st, {t: 'watch_stream', streamKey: 'demo:maya'});
    st = applyDemoAction(st, {t: 'disconnect_voice'});
    assertEquals(st.channel, null, 'disconnect_voice clears channel');
    assertEquals(st.members.length, 0, 'disconnect_voice clears members');
    assertEquals(st.streams.length, 0, 'disconnect_voice clears streams');
    assertEquals(st.activeStreamKey, null, 'disconnect_voice clears activeStreamKey');
    assertEquals(st.watchedStreamKey, null, 'disconnect_voice clears watchedStreamKey');

    st = applyDemoAction(st, {t: 'read_notification', id: 'n1'});
    assertEquals(st.notifications.find(n => n.id === 'n1').read, true, 'notification marked read');

    st = applyDemoAction(st, {t: 'dismiss_notification', id: 'n1'});
    assertEquals(st.notifications.some(n => n.id === 'n1'), false, 'notification dismissed');

    st = applyDemoAction(st, {t: 'dismiss_all_notifications'});
    assertEquals(st.notifications.length, 0, 'all notifications cleared');
});

test('discord: live client uses discord_action envelope and handles bus updates', () => {
    const listeners = new Map();
    const sent = [];
    const states = [];
    const bus = {
        on(type, fn) {
            listeners.set(type, fn);
            return () => listeners.delete(type);
        },
        send(obj) {
            sent.push(obj);
        },
    };
    const client = createDiscordClient({
        bus, demoMode: false, maxNotifications: 10,
        onState: s => states.push(s), onFrame: () => {},
    });
    assertEquals(states[0].connected, false, 'starts offline in live mode');
    listeners.get('discord')({discord: {connected: true, channel: {id: 'c1', name: 'Comms', guild: 'G'}, members: [], streams: [], notifications: []}});
    assertEquals(states.at(-1).channel.name, 'Comms', 'state snapshot received');
    listeners.get('discord_notification')({item: {id: 'm1', author: 'Maya', content: 'ping', kind: 'mention'}});
    assertEquals(states.at(-1).notifications.length, 1, 'incremental notification appended');

    client.send({t: 'toggle_self_mute'});
    client.send({t: 'toggle_user_mute', userId: 'u2'});
    assertEquals(sent[0], {t: 'discord_action', action: 'toggle_self_mute'}, 'self mute envelope preserves t');
    assertEquals(sent[1], {t: 'discord_action', action: 'toggle_user_mute', userId: 'u2'}, 'user mute envelope preserves userId');
    client.destroy();
});

test('discord: selectDiscordTarget prefers Discord page and enforces loopback port', () => {
    const targets = [
        {type: 'background_page', url: 'https://discord.com/bg', webSocketDebuggerUrl: `ws://127.0.0.1:${MOCK_CDP_PORT}/devtools/page/bg`},
        {type: 'page', url: 'https://example.com', webSocketDebuggerUrl: `ws://127.0.0.1:${MOCK_CDP_PORT}/devtools/page/1`},
        {type: 'page', url: 'https://discord.com/channels/@me', webSocketDebuggerUrl: `ws://127.0.0.1:${MOCK_CDP_PORT}/devtools/page/2`},
        {type: 'page', url: 'https://discord.com/evil', webSocketDebuggerUrl: `ws://evil.example:${MOCK_CDP_PORT}/devtools/page/3`},
    ];
    assertEquals(selectDiscordTarget(targets, MOCK_CDP_PORT).webSocketDebuggerUrl, `ws://127.0.0.1:${MOCK_CDP_PORT}/devtools/page/2`, 'discord page preferred');
    assertEquals(selectDiscordTarget(targets, 9999), null, 'mismatched port rejected');
    assertEquals(selectDiscordTarget([targets[3]], MOCK_CDP_PORT), null, 'non-loopback ws rejected');
});

test('discord: validateDiscordAction checks action allow-list and id format', () => {
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'toggle_self_mute'}), {t: 'toggle_self_mute'}, 'self mute accepted');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'toggle_user_mute', userId: '12345'}), {t: 'toggle_user_mute', userId: '12345'}, 'user mute accepted');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'toggle_user_mute', userId: 'bad;alert(1)'}), null, 'unsafe userId rejected');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'watch_stream', streamKey: 'guild:1:2:3'}), {t: 'watch_stream', streamKey: 'guild:1:2:3'}, 'stream key accepted');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'hide_stream'}), {t: 'hide_stream'}, 'hide_stream accepted');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'stop_stream'}), {t: 'stop_stream'}, 'stop_stream accepted');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'disconnect_voice'}), {t: 'disconnect_voice'}, 'disconnect_voice accepted');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'dismiss_notification', id: 'n1'}), {t: 'dismiss_notification', id: 'n1'}, 'notification id accepted');
    assertEquals(validateDiscordAction({t: 'discord_action', action: 'eval_js'}), null, 'unknown action rejected');
});

test('discord: DiscordService connects to loopback mock CDP, relays state/notifs, and sends actions', async () => {
    const server = new Soup.Server();
    const calls = [];
    const states = [];
    const notifs = [];
    const frames = [];
    let cdpWs = null;

    server.add_handler('/json', (_s, msg) => {
        msg.set_status(200, null);
        msg.set_response('application/json', Soup.MemoryUse.COPY, encoder.encode(JSON.stringify([{
            type: 'page',
            url: 'https://discord.com/channels/@me',
            webSocketDebuggerUrl: `ws://127.0.0.1:${MOCK_CDP_PORT}/devtools/page/1`,
        }])));
    });
    server.add_websocket_handler('/devtools/page/1', null, null, (_s, _msg, _path, conn) => {
        cdpWs = conn;
        conn.connect('message', (_c, type, gbytes) => {
            if (type !== Soup.WebsocketDataType.TEXT) return;
            const req = JSON.parse(decoder.decode(gbytes.toArray()));
            calls.push(req);
            conn.send_text(JSON.stringify({id: req.id, result: {}}));
            if (req.method === 'Runtime.evaluate' && req.params.expression.includes('__xeDiscordBridge =')) {
                conn.send_text(JSON.stringify({
                    method: 'Runtime.bindingCalled',
                    params: {
                        name: BINDING_NAME,
                        payload: JSON.stringify({
                            type: 'state',
                            state: {self: {id: 'u1', name: 'Me', muted: false, deafened: false}, channel: {id: 'vc1', name: 'Lobby', guild: 'Crew'}, members: [], streams: [], notifications: []},
                        }),
                    },
                }));
                conn.send_text(JSON.stringify({
                    method: 'Runtime.bindingCalled',
                    params: {
                        name: BINDING_NAME,
                        payload: JSON.stringify({type: 'notification', item: {id: 'm1', author: 'Maya', channel: 'DM', content: 'Ready?', ts: 1000, read: false, kind: 'dm'}}),
                    },
                }));
                conn.send_text(JSON.stringify({
                    method: 'Runtime.bindingCalled',
                    params: {name: BINDING_NAME, payload: JSON.stringify({type: 'frame', data: 'data:image/jpeg;base64,/9j/4AAQ'})},
                }));
                conn.send_text(JSON.stringify({
                    method: 'Runtime.bindingCalled',
                    params: {name: BINDING_NAME, payload: JSON.stringify({type: 'frame', data: 'data:image/svg+xml;base64,AAA='})},
                }));
            }
        });
    });
    server.listen_local(MOCK_CDP_PORT, Soup.ServerListenOptions.IPV4_ONLY);

    const svc = new DiscordService({
        onState: s => states.push(s),
        onNotification: n => notifs.push(n),
        onFrame: f => frames.push(f),
    });
    svc.configure({enabled: true, cdpPort: MOCK_CDP_PORT, demoMode: false, maxNotifications: 20});
    svc.setClientsConnected(true);
    await wait(200);

    assert(calls.some(c => c.method === 'Runtime.enable'), 'Runtime.enable sent');
    assert(calls.some(c => c.method === 'Runtime.addBinding' && c.params.name === BINDING_NAME), 'binding registered');
    assertEquals(states.at(-1)?.channel?.name, 'Lobby', 'voice state relayed from CDP');
    assertEquals(notifs.at(-1)?.author, 'Maya', 'notification relayed from CDP');
    assertEquals(svc.snapshot().notifications.map(n => n.id), ['m1'], 'incremental notification cached in snapshot');
    assertEquals(frames, ['data:image/jpeg;base64,/9j/4AAQ'], 'only valid JPEG frame relayed');

    const okMute = await svc.handleAction({t: 'discord_action', action: 'toggle_self_mute'});
    await wait(120);
    const okUser = await svc.handleAction({t: 'discord_action', action: 'toggle_user_mute', userId: 'u2'});
    await wait(120);
    const okDismiss = await svc.handleAction({t: 'discord_action', action: 'dismiss_notification', id: 'm1'});
    assert(okMute && okUser && okDismiss, 'actions sent successfully');
    assert(calls.some(c => c.params?.expression?.includes('toggle_self_mute')), 'self mute forwarded');
    assert(calls.some(c => c.params?.expression?.includes('toggle_user_mute')), 'user mute forwarded');
    assert(calls.some(c => c.params?.expression?.includes('dismiss_notification')), 'dismiss forwarded');

    svc.setClientsConnected(false);
    await wait(80);
    assertEquals(svc.snapshot().connected, false, 'disconnected when no dashboard clients');
    svc.destroy();
    if (cdpWs && cdpWs.get_state() === Soup.WebsocketState.OPEN) cdpWs.close(1000, null);
    server.disconnect();
});

test('discord: bridge script resolves mangled webpack exports, relays voice/notifs, and runs actions', () => {
    const pushed = [];
    const subs = new Map();
    const calls = [];
    const dispatcher = {
        subscribe(name, fn) {
            if (!subs.has(name)) subs.set(name, new Set());
            subs.get(name).add(fn);
        },
        unsubscribe(name, fn) {
            subs.get(name)?.delete(fn);
        },
        dispatch() {},
    };
    const makeStore = (name, extra) => ({getName: () => name, _dispatcher: dispatcher, ...extra});
    const modules = {
        0: {exports: new Proxy({}, {get: () => () => 'proxy-trap'})},
        1: {exports: {Ay: makeStore('UserStore', {getCurrentUser: () => ({id: 'u1', username: 'Me'}), getUser: id => ({id, username: id === 'u1' ? 'Me' : 'Maya'})})}},
        2: {exports: {A: makeStore('ChannelStore', {getChannel: () => ({id: 'vc1', name: 'Squad', guild_id: 'g1'}), getDMFromUserId: () => null})}},
        3: {exports: {h: makeStore('GuildStore', {getGuild: () => ({id: 'g1', name: 'Crew'}), getGuilds: () => ({})})}},
        4: {exports: {Ay: makeStore('SelectedChannelStore', {getVoiceChannelId: () => 'vc1', getChannelId: () => 'vc1'})}},
        5: {exports: {K: makeStore('VoiceStateStore', {getVoiceStatesForChannel: () => ({u1: {selfMute: false, selfDeaf: false}, u2: {selfMute: false, selfStream: true}})})}},
        6: {exports: {q: makeStore('MediaEngineStore', {isSelfMute: () => false, isSelfDeaf: () => false, isLocalMute: () => false})}},
        7: {exports: {z: makeStore('SpeakingStore', {isSpeaking: id => id === 'u2'})}},
        8: {exports: {p: makeStore('ApplicationStreamingStore', {
            getAllApplicationStreamsForChannel: () => [{ownerId: 'u2', streamType: 'guild', guildId: 'g1', channelId: 'vc1'}],
            getAllActiveStreamsForChannel: () => [],
        })}},
        9: {exports: {f: {
            toggleSelfMute: () => calls.push('selfMute'),
            toggleSelfDeaf: () => calls.push('selfDeaf'),
            toggleLocalMute: uid => calls.push(`localMute:${uid}`),
        }}},
        10: {exports: {c: {
            closeStream: (key, fb) => calls.push(`closeStream:${key}:${fb}`),
        }}},
        11: {exports: {v: {
            selectVoiceChannel: id => calls.push(`selectVC:${id}`),
        }}},
    };
    const mockWindow = {
        webpackChunkdiscord_app: {
            push(entry) {
                entry[2]({c: modules});
                entry[2]({});
                entry[2]({c: {1: {exports: {}}}});
            },
            pop() {},
        },
        [BINDING_NAME]: raw => pushed.push(JSON.parse(raw)),
    };
    const res = new Function('window', `return ${buildBridgeScript(10)}`)(mockWindow);
    assertEquals(res, {ok: true, missing: []}, 'all stores resolved from mangled keys');
    const st = pushed.find(p => p.type === 'state')?.state;
    assertEquals(st?.channel, {id: 'vc1', name: 'Squad', guild: 'Crew'}, 'voice channel picked up');
    assertEquals(st?.members.map(m => m.id), ['u2', 'u1'], 'active speakers sorted to top');
    assertEquals(st?.members[0].speaking, true, 'speaking flag read');
    assertEquals(st?.streams.length, 1, 'active stream detected');

    mockWindow.__xeDiscordBridge.handleAction({t: 'toggle_self_mute'});
    mockWindow.__xeDiscordBridge.handleAction({t: 'toggle_self_deaf'});
    mockWindow.__xeDiscordBridge.handleAction({t: 'toggle_user_mute', userId: 'u2'});
    mockWindow.__xeDiscordBridge.handleAction({t: 'toggle_user_mute', userId: 'u1'});
    assertEquals(calls, ['selfMute', 'selfDeaf', 'localMute:u2'], 'audio actions invoked and self localMute blocked');

    for (const fn of subs.get('RPC_NOTIFICATION_CREATE'))
        fn({data: {channel_id: 'c1', body: 'hi', message: {id: 'm1', author: {username: 'Maya'}}}});
    assertEquals(pushed.find(p => p.type === 'notification')?.item?.author, 'Maya', 'notification pushed');

    mockWindow.__xeDiscordBridge.handleAction({t: 'watch_stream', streamKey: 'guild:g1:vc1:u2'});
    mockWindow.__xeDiscordBridge.handleAction({t: 'hide_stream'});
    assert(!calls.some(c => c.startsWith('closeStream:')), 'hide_stream does not close stream in Discord');
    mockWindow.__xeDiscordBridge.handleAction({t: 'watch_stream', streamKey: 'guild:g1:vc1:u2'});
    mockWindow.__xeDiscordBridge.handleAction({t: 'stop_stream'});
    assert(calls.includes('closeStream:guild:g1:vc1:u2:false'), 'stop_stream calls closeStream with false feedback flag');
    mockWindow.__xeDiscordBridge.handleAction({t: 'disconnect_voice'});
    assert(calls.includes('selectVC:null'), 'disconnect_voice calls selectVoiceChannel(null)');
    mockWindow.__xeDiscordBridge.destroy();
    assertEquals(subs.get('STREAM_CLOSE').size, 0, 'STREAM_CLOSE unsubscribed on destroy');
    assertEquals(subs.get('RPC_NOTIFICATION_CREATE').size, 0, 'listeners unsubscribed on destroy');
    assertEquals(subs.get('NOTIFICATION_CREATE').size, 0, 'NOTIFICATION_CREATE unsubscribed on destroy');
    assertEquals(subs.get('MESSAGE_CREATE').size, 0, 'MESSAGE_CREATE unsubscribed on destroy');
});

test('discord: bridge script seeds unread mentions and handles @everyone, role, allowAll, embeds, and NOTIFICATION_CREATE', () => {
    const pushed = [];
    const subs = new Map();
    const dispatcher = {
        subscribe(name, fn) { if (!subs.has(name)) subs.set(name, new Set()); subs.get(name).add(fn); },
        unsubscribe(name, fn) { subs.get(name)?.delete(fn); },
        dispatch() {},
    };
    const makeStore = (name, extra) => ({getName: () => name, _dispatcher: dispatcher, ...extra});
    const channels = {
        vc1: {id: 'vc1', name: 'Squad', guild_id: 'g1', type: 2},
        chAll: {id: 'chAll', name: 'news', guild_id: 'g1', type: 0},
        chMuted: {id: 'chMuted', name: 'spam', guild_id: 'g1', type: 0},
        chRead: {id: 'chRead', name: 'old', guild_id: 'g1', type: 0},
        chNorm: {id: 'chNorm', name: 'chat', guild_id: 'g1', type: 0},
        chSup: {id: 'chSup', name: 'quiet', guild_id: 'g2', type: 0},
    };
    const guilds = {g1: {id: 'g1', name: 'Crew'}, g2: {id: 'g2', name: 'MutedGuild'}};
    const mentions = [
        {id: 'seed-new', channel_id: 'chAll', author: {id: 'u2', username: 'Maya'}, content: 'Unread ping', timestamp: '2026-12-30T10:00:00Z', embeds: []},
        {id: 'seed-read', channel_id: 'chRead', author: {id: 'u2', username: 'Maya'}, content: 'Already read', timestamp: '2026-12-30T09:00:00Z', embeds: []},
    ];
    const modules = {
        1: {exports: {a: makeStore('UserStore', {getCurrentUser: () => ({id: 'u1', username: 'Me'}), getUser: () => null})}},
        2: {exports: {a: makeStore('ChannelStore', {getChannel: id => channels[id] || null, getDMFromUserId: () => null})}},
        3: {exports: {a: makeStore('GuildStore', {getGuild: id => guilds[id] || null, getGuilds: () => guilds})}},
        4: {exports: {a: makeStore('SelectedChannelStore', {getVoiceChannelId: () => null, getChannelId: () => null})}},
        5: {exports: {a: makeStore('VoiceStateStore', {getVoiceStatesForChannel: () => ({})})}},
        6: {exports: {a: makeStore('RecentMentionsStore', {getMentions: () => mentions})}},
        7: {exports: {a: makeStore('ReadStateStore', {getMentionCount: id => (id === 'chAll' ? 1 : 0)})}},
        8: {exports: {a: makeStore('GuildMemberStore', {getSelfMember: gid => (gid === 'g1' ? {roles: ['r1']} : {roles: []})})}},
        9: {exports: {a: makeStore('UserGuildSettingsStore', {
            allowAllMessages: ch => ch.id === 'chAll',
            isGuildOrCategoryOrChannelMuted: (_gid, cid) => cid === 'chMuted',
            isSuppressEveryoneEnabled: gid => gid === 'g2',
            isSuppressRolesEnabled: () => false,
        })}},
    };
    const mockWindow = {
        webpackChunkdiscord_app: {push(entry) { entry[2]({c: modules}); }, pop() {}},
        [BINDING_NAME]: raw => pushed.push(JSON.parse(raw)),
    };
    const res = new Function('window', `return ${buildBridgeScript(10)}`)(mockWindow);
    assertEquals(res, {ok: true, missing: []}, 'bridge initialized');
    const seeded = pushed.find(p => p.type === 'state')?.state?.notifications || [];
    assertEquals(seeded.map(n => n.id), ['seed-new'], 'seeds only unread mentions');
    assertEquals(seeded[0].channel, 'Crew · #news', 'includes guild and channel label');

    const emitMsg = ev => { for (const fn of subs.get('MESSAGE_CREATE')) fn(ev); };
    const emitNotif = ev => { for (const fn of subs.get('NOTIFICATION_CREATE')) fn(ev); };
    emitMsg({message: {id: 'm-ev', channel_id: 'chNorm', author: {id: 'u2', username: 'Alex'}, content: '@everyone raid', mentionEveryone: true}});
    emitMsg({message: {id: 'm-ev-sup', channel_id: 'chSup', author: {id: 'u2', username: 'Alex'}, content: '@everyone suppressed', mentionEveryone: true}});
    emitMsg({message: {id: 'm-role', channel_id: 'chNorm', author: {id: 'u2', username: 'Sam'}, content: '<@&r1> help', mentionRoles: ['r1']}});
    emitMsg({message: {id: 'm-all', channel_id: 'chAll', author: {id: 'u2', username: 'Bot'}, content: '', embeds: [{title: 'Server Update'}]}});
    emitMsg({message: {id: 'm-muted', channel_id: 'chMuted', author: {id: 'u2', username: 'Spam'}, content: '@everyone muted', mentionEveryone: true}});
    emitNotif({title: 'Kai', body: 'Desktop ping', trackingProps: {message_id: 'm-desk', channel_id: 'chNorm'}});
    emitNotif({title: 'Kai', body: 'Desktop ping', trackingProps: {message_id: 'm-desk-dup', channel_id: 'chNorm'}});
    const liveIds = pushed.filter(p => p.type === 'notification').map(p => p.item.id);
    assertEquals(liveIds, ['m-ev', 'm-role', 'm-all', 'm-desk'], 'filters suppressed/muted/dups and preserves embed/desktop notifs');
    assertEquals(pushed.find(p => p.type === 'notification' && p.item.id === 'm-all').item.content, 'Server Update', 'embed title fallback used');
    mockWindow.__xeDiscordBridge.destroy();
});
