// SPDX-License-Identifier: GPL-2.0-or-later
import {DiscordService} from '../discord/discordService.js';
import {StarCitizenService} from '../starcitizen/starCitizenService.js';
import {isValidVideoId} from '../youtube/youtubeParser.js';
import {YouTubeService} from '../youtube/youtubeService.js';

export class WidgetServices {
    constructor({starCitizen = null, discord = null, youtube = null, httpSession = null, cookieDbPath = null, watchedStorePath = null, broadcast, onOpenYouTube = null}) {
        this._broadcast = broadcast;
        this._onOpenYouTube = onOpenYouTube;
        this._cache = {starcitizen: null, discord: null, youtube: null};
        this._sc = starCitizen || new StarCitizenService({
            onState: sc => { this._cache.starcitizen = {t: 'starcitizen', sc}; this._broadcast(this._cache.starcitizen); },
            onActionResult: res => this._broadcast({t: 'sc_action_result', ...res}),
        });
        this._discord = discord || new DiscordService({
            httpSession,
            onState: dc => { this._cache.discord = {t: 'discord', discord: dc}; this._broadcast(this._cache.discord); },
            onNotification: item => {
                if (this._discord) this._cache.discord = {t: 'discord', discord: this._discord.snapshot()};
                this._broadcast({t: 'discord_notification', item});
            },
            onFrame: data => this._broadcast({t: 'discord_frame', data}),
        });
        this._youtube = youtube || new YouTubeService({
            httpSession, cookieDbPath, watchedStorePath,
            onState: yt => { this._cache.youtube = {t: 'youtube', youtube: yt}; this._broadcast(this._cache.youtube); },
        });
    }

    initialPayloads() {
        return [this._cache.starcitizen, this._cache.discord, this._cache.youtube];
    }

    getYouTube() { return this._youtube; }

    sync(resolvedWidgets) {
        const sc = resolvedWidgets.find(w => w.id === 'starcitizen');
        this._sc.configure({
            enabled: Boolean(sc?.enabled),
            port: sc?.settings?.port ?? 2942,
            passphrase: sc?.settings?.passphrase ?? '',
        });
        const dc = resolvedWidgets.find(w => w.id === 'discord');
        this._discord.configure({
            enabled: Boolean(dc?.enabled),
            cdpPort: dc?.settings?.cdpPort ?? 9222,
            demoMode: dc?.settings?.demoMode !== false,
            maxNotifications: dc?.settings?.maxNotifications ?? 20,
        });
        const yt = resolvedWidgets.find(w => w.id === 'youtube');
        this._youtube.configure({
            enabled: Boolean(yt?.enabled),
            maxItems: yt?.settings?.maxItems ?? 16,
        });
    }

    setClientsConnected(hasClients) {
        this._sc.setClientsConnected(hasClients);
        this._discord.setClientsConnected(hasClients);
        this._youtube.setClientsConnected(hasClients);
    }

    triggerScAction(action, holdMs) { return this._sc.triggerAction(action, holdMs); }
    handleDiscordAction(cmd) { return this._discord.handleAction(cmd); }
    refreshYouTube() { return this._youtube.refresh(true); }
    setYouTubeFeed(feed) { return this._youtube.setFeed(feed); }
    openYouTubeSignIn() { this._onOpenYouTube?.('https://www.youtube.com/feed/subscriptions'); }

    handleYouTubeAction(action, videoId) {
        if (!isValidVideoId(videoId)) return false;
        if (action === 'watch_later') return this._youtube.toggleWatchLater(videoId);
        if (action === 'watched') return this._youtube.toggleWatched(videoId);
        return false;
    }

    openYouTube(videoId) {
        if (!isValidVideoId(videoId))
            return false;
        this._onOpenYouTube?.(`https://www.youtube.com/watch?v=${videoId}`);
        return true;
    }

    stop() {
        this._sc.stop();
        this._discord.stop();
        this._youtube.stop();
    }

    destroy() {
        this._sc.destroy(); this._sc = null;
        this._discord.destroy(); this._discord = null;
        this._youtube.destroy(); this._youtube = null;
        this._broadcast = this._onOpenYouTube = null;
    }
}
