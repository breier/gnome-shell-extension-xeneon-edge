// SPDX-License-Identifier: GPL-2.0-or-later
export const NOTIF_SNIPPET = `
  const UserGuildSettingsStore = findStore(req, 'UserGuildSettingsStore',
    m => has(m, ['allowAllMessages', 'isGuildOrCategoryOrChannelMuted']));
  const GuildMemberStore = findStore(req, 'GuildMemberStore', m => has(m, ['getSelfMember']));
  const RecentMentionsStore = findStore(req, 'RecentMentionsStore', m => has(m, ['getMentions']));
  const ReadStateStore = findStore(req, 'ReadStateStore', m => has(m, ['getMentionCount']));
  const addNotif = (item, silent = false) => {
    if (!item || !item.id) return;
    const dup = notifications.some(n => n.id === item.id ||
      (item.content && n.content === item.content && Math.abs((item.ts || 0) - (n.ts || 0)) < 3000));
    if (dup) return;
    notifications = [item, ...notifications].slice(0, MAX_NOTIFS);
    if (!silent) push({type: 'notification', item});
  };
  const chLabel = ch => {
    if (!ch) return '';
    if (ch.type === 1 || ch.type === 3) return ch.name || 'DM';
    const guild = ch.guild_id && GuildStore ? GuildStore.getGuild(ch.guild_id) : null;
    if (!ch.name) return '';
    return guild && guild.name ? guild.name + ' · #' + ch.name : '#' + ch.name;
  };
  const msgContent = msg => {
    if (typeof msg.content === 'string' && msg.content) return msg.content;
    const emb = Array.isArray(msg.embeds) && msg.embeds[0];
    if (emb) return String(emb.title || emb.description || '');
    return Array.isArray(msg.attachments) && msg.attachments.length ? '[Attachment]' : '';
  };
  const msgToNotif = (msg, kind) => {
    const chId = msg.channel_id || '';
    const ch = chId && ChannelStore ? ChannelStore.getChannel(chId) : null;
    const a = msg.author;
    const author = (a && (a.global_name || a.globalName || a.username)) || 'Unknown';
    const parsed = msg.timestamp ? Date.parse(String(msg.timestamp)) : NaN;
    const ts = Number.isFinite(parsed) ? parsed : Date.now();
    return {
      id: String(msg.id), author: String(author), channel: chLabel(ch),
      content: String(msgContent(msg)), ts, read: false, kind, avatar: null,
    };
  };
  const seedUnreadNotifs = () => {
    const raw = RecentMentionsStore && RecentMentionsStore.getMentions ? (RecentMentionsStore.getMentions() || []) : [];
    const me = UserStore && UserStore.getCurrentUser();
    const unread = raw.filter(m => m && m.id && m.author && (!me || m.author.id !== me.id) &&
      (!ReadStateStore || !ReadStateStore.getMentionCount || ReadStateStore.getMentionCount(m.channel_id) > 0)).slice(0, MAX_NOTIFS);
    for (let i = unread.length - 1; i >= 0; i--) addNotif(msgToNotif(unread[i], 'mention'), true);
  };
  const onNotifCreate = ev => {
    if (!ev || (!ev.title && !ev.body)) return;
    const tp = ev.trackingProps || {};
    const id = String(tp.message_id || (ev.options && ev.options.tag) || Date.now());
    const ch = tp.channel_id && ChannelStore ? ChannelStore.getChannel(tp.channel_id) : null;
    const isDm = Boolean(ch && (ch.type === 1 || ch.type === 3));
    addNotif({
      id, author: String(ev.title || 'Discord'), channel: isDm ? 'DM' : chLabel(ch),
      content: String(ev.body || ''), ts: Date.now(), read: false, kind: isDm ? 'dm' : 'mention', avatar: null,
    });
  };
  const onRpcNotif = ev => {
    const d = ev && ev.data;
    if (!d) return;
    const msg = d.message || d;
    const author = (msg.author && (msg.author.global_name || msg.author.globalName || msg.author.username)) || d.title || 'Discord';
    addNotif({id: String(msg.id || Date.now()), author: String(author), channel: String(d.channel_id || ''),
      content: String(d.body || msg.content || ''), ts: Date.now(), read: false, kind: d.channel_id ? 'mention' : 'message', avatar: null});
  };
  const onMsg = ev => {
    const msg = ev && ev.message, me = UserStore && UserStore.getCurrentUser();
    if (!msg || !me || !msg.author || msg.author.id === me.id || ev.optimistic) return;
    const chId = msg.channel_id || ev.channelId;
    const ch = chId && ChannelStore ? ChannelStore.getChannel(chId) : null;
    const gId = (ch && ch.guild_id) || msg.guild_id || null;
    const isDm = Boolean(ch && (ch.type === 1 || ch.type === 3));
    const ugs = UserGuildSettingsStore;
    const isMuted = Boolean(ch && ugs && ugs.isGuildOrCategoryOrChannelMuted && ugs.isGuildOrCategoryOrChannelMuted(gId, ch.id));
    const isDirect = Array.isArray(msg.mentions) && msg.mentions.some(u => (typeof u === 'string' ? u === me.id : Boolean(u && u.id === me.id)));
    const supEv = Boolean(gId && ugs && ugs.isSuppressEveryoneEnabled && ugs.isSuppressEveryoneEnabled(gId));
    const isEveryone = Boolean((msg.mention_everyone || msg.mentionEveryone) && !supEv);
    const mRoles = msg.mention_roles || msg.mentionRoles;
    const selfM = gId && GuildMemberStore && GuildMemberStore.getSelfMember ? GuildMemberStore.getSelfMember(gId) : null;
    const supRoles = Boolean(gId && ugs && ugs.isSuppressRolesEnabled && ugs.isSuppressRolesEnabled(gId));
    const isRole = Boolean(!supRoles && Array.isArray(mRoles) && mRoles.length && selfM && Array.isArray(selfM.roles) && mRoles.some(r => selfM.roles.includes(r)));
    const isAll = Boolean(ch && gId && !isMuted && ugs && ugs.allowAllMessages && ugs.allowAllMessages(ch));
    const isPush = Boolean(ev.isPushNotification);
    if (!isDirect && (isMuted || (!isDm && !isEveryone && !isRole && !isAll && !isPush))) return;
    const kind = isDm ? 'dm' : (isDirect || isEveryone || isRole ? 'mention' : 'message');
    addNotif(msgToNotif({...msg, channel_id: chId}, kind));
  };
`;
