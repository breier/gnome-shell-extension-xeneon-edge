// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {OpenMeteoClient} from '../weather/openMeteoClient.js';
import {resolveWidgetConfigs} from '../widgets/widgetLayout.js';
import {WidgetRegistry} from '../widgets/widgetRegistry.js';
import {PollScheduler} from './pollScheduler.js';
import {buildPublicConfig} from './publicConfig.js';
import {StaticHttpHandler, respondHttp} from './staticHandler.js';
import {WidgetServices} from './widgetServices.js';
import {WsHub} from './wsHub.js';

const MEDIA_FOLLOWUP_MS = 160;
const STATS_POLL_MS = 1000;
const MEDIA_POLL_MS = 1500;
const WEATHER_POLL_SEC = 900;

export class DashboardServer {
    constructor({
        webDir, userWidgetsDir = null, widgetRegistry = null, starCitizen = null, discord = null, youtube = null, cookieDbPath = null, watchedStorePath = null,
        getConfig, onMediaCommand, onVolume, onMute, onOpenYouTube = null, onIdle, getFps, stats, media, httpSession,
    }) {
        this._getConfig = getConfig; this._onIdle = onIdle; this._getFps = getFps;
        this._stats = stats; this._media = media; this._cancellable = new Gio.Cancellable();
        this._widgetRegistry = widgetRegistry || new WidgetRegistry({builtInDir: GLib.build_filenamev([webDir, 'widgets']), userDir: userWidgetsDir, ensureUserDir: Boolean(userWidgetsDir)});
        this._services = new WidgetServices({starCitizen, discord, youtube, httpSession, cookieDbPath, watchedStorePath, onOpenYouTube, broadcast: msg => this._hub.broadcast(msg)});
        this._weather = new OpenMeteoClient({httpSession, cancellable: this._cancellable});
        this._httpHandler = new StaticHttpHandler({
            webDir, getPublicConfig: () => this._publicConfig(false), getMediaClient: () => this._media,
            getYouTubeService: () => this._services.getYouTube(),
            widgetRegistry: this._widgetRegistry, getConnectOrigins: () => this._publicConfig(false).connectOrigins, cancellable: this._cancellable,
        });
        this._hub = new WsHub({
            onVolume, onMute,
            onScAction: (action, holdMs) => this._services.triggerScAction(action, holdMs),
            onDiscordAction: cmd => this._services.handleDiscordAction(cmd),
            onYouTubeOpen: id => this._services.openYouTube(id),
            onYouTubeFeed: feed => this._services.setYouTubeFeed(feed),
            onYouTubeSignIn: () => this._services.openYouTubeSignIn(),
            onYouTubeRefresh: () => this._services.refreshYouTube(),
            onYouTubeAction: (action, id) => this._services.handleYouTubeAction(action, id),
            onMediaCommand: cmd => { onMediaCommand?.(cmd); this._scheduleMediaFollowup(); },
            onClientCountChanged: count => this._onClientCount(count),
        });
        this._pollers = new PollScheduler([{ms: STATS_POLL_MS, run: () => this._tickStats()}, {ms: MEDIA_POLL_MS, run: () => this._tickMedia()}]);
        this._server = null;
        this._port = this._weatherTimerId = this._mediaFollowupId = 0;
        this._weatherKey = '';
        this._bridgeState = {t: 'bridge', connected: true, overlay: false, monitor: null};
        this._cache = {stats: null, media: null, volume: null, weather: null};
    }

    get port() { return this._port; }

    start(port) {
        this.stopServerOnly();
        this._port = port;
        const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
        const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
        const srv = new Soup.Server();
        srv.add_early_handler('/ws', (_s, msg) => {
            const hdrs = msg.get_request_headers();
            if (!allowedHosts.has(hdrs.get_one('Host') || '') || !allowedOrigins.has(hdrs.get_one('Origin') || '') || this._hub.isFull)
                msg.set_status(403, 'Forbidden');
        });
        srv.add_websocket_handler('/ws', null, null, (_s, _msg, _path, conn) => {
            this._widgetRegistry.ensureReady().then(() => {
                if (this._server !== srv) { if (conn.get_state() === Soup.WebsocketState.OPEN) conn.close(1000, null); return; }
                this._syncServices();
                this._hub.addClient(conn, [this._bridgeState, this._cache.stats, this._cache.media, this._cache.volume, this._cache.weather, ...this._services.initialPayloads()]);
                this._tickStats(); this._tickMedia();
                if (!this._cache.weather) this.refreshWeather();
            }).catch(e => { console.warn(`[xeneon-edge] WS ready failed: ${e.message}`); if (conn.get_state() === Soup.WebsocketState.OPEN) conn.close(1011, null); });
        });
        srv.add_handler('/', (_s, msg, path, query) => {
            if (this._server !== srv) return;
            if (this._widgetRegistry.isReady) { this._httpHandler.handle({server: srv, port, msg, path, query, allowedHosts}); return; }
            srv.pause_message(msg);
            this._widgetRegistry.ensureReady().then(() => {
                if (this._server !== srv) return;
                srv.unpause_message(msg); this._httpHandler.handle({server: srv, port, msg, path, query, allowedHosts});
            }).catch(e => {
                console.warn(`[xeneon-edge] HTTP ready failed: ${e.message}`);
                if (this._server === srv) { respondHttp(msg, port, 500, 'text/plain; charset=utf-8', 'Internal Server Error'); srv.unpause_message(msg); }
            });
        });
        srv.listen_local(port, Soup.ServerListenOptions.IPV4_ONLY);
        this._server = srv;
        this._widgetRegistry.scan().then(() => { if (this._server === srv) this._syncServices(); }).catch(e => console.warn(`[xeneon-edge] Widget scan failed: ${e.message}`));
        this._widgetRegistry.startWatching(() => this.pushConfig());
        if (this._weatherTimerId) GLib.Source.remove(this._weatherTimerId);
        this._weatherTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, WEATHER_POLL_SEC, () => {
            if (this._hub.size > 0) this.refreshWeather();
            return GLib.SOURCE_CONTINUE;
        });
    }

    setOverlayState(overlay, monitor) { this._bridgeState = {t: 'bridge', connected: true, overlay: Boolean(overlay), monitor: monitor || null}; this._hub.broadcast(this._bridgeState); }

    pushVolume(volume) {
        if (!volume) return;
        this._cache.volume = {t: 'volume', volume}; this._hub.broadcast(this._cache.volume);
    }

    async pushConfig() {
        await this._widgetRegistry.refresh();
        if (this._server) this._hub.broadcast({t: 'config', config: this._publicConfig(true)});
    }
    sendTouch(touchMsg) { this._hub.broadcast(touchMsg); }
    async refreshWeather(resolved = null) {
        const wCfg = this._weatherConfig(resolved);
        if (!wCfg.weatherEnabled) { this._cache.weather = null; return; }
        const weather = await this._weather.fetch(wCfg);
        if (!this._server) return;
        this._cache.weather = weather ? {t: 'weather', weather} : null;
        if (this._cache.weather) this._hub.broadcast(this._cache.weather);
    }

    stopServerOnly() {
        this._pollers.stop();
        this._services.stop();
        this._widgetRegistry.stopWatching();
        if (this._weatherTimerId) { GLib.Source.remove(this._weatherTimerId); this._weatherTimerId = 0; }
        if (this._mediaFollowupId) { GLib.Source.remove(this._mediaFollowupId); this._mediaFollowupId = 0; }
        this._hub.closeAll();
        if (this._server) { this._server.disconnect(); this._server = null; }
    }

    destroy() {
        this._cancellable.cancel();
        this.stopServerOnly();
        this._services.destroy(); this._services = null;
        this._widgetRegistry.destroy(); this._widgetRegistry = null;
        this._stats = this._media = this._weather = null;
    }

    _resolveWidgets() {
        return resolveWidgetConfigs(this._widgetRegistry.valid, this._getConfig().widgetsState);
    }

    _weatherConfig(resolved = null) {
        const clock = (resolved || this._resolveWidgets()).find(w => w.id === 'clock');
        const s = clock?.settings || {};
        return {weatherEnabled: Boolean(clock?.enabled && s.weatherEnabled), weatherLat: s.weatherLatitude, weatherLon: s.weatherLongitude, weatherFahrenheit: Boolean(s.weatherFahrenheit)};
    }

    _syncServices(resolved = null) {
        const list = resolved || this._resolveWidgets();
        this._services.sync(list);
        const sys = list.find(w => w.id === 'system');
        this._stats?.setSensorPreferences(sys?.settings || {});
        const wCfg = this._weatherConfig(list);
        const key = JSON.stringify(wCfg);
        if (key !== this._weatherKey) {
            this._weatherKey = key;
            if (!wCfg.weatherEnabled) this._cache.weather = null;
            else if (this._server) this.refreshWeather(list);
        }
    }

    _publicConfig(syncServices = false) {
        const resolved = this._resolveWidgets();
        if (syncServices) this._syncServices(resolved);
        return buildPublicConfig(resolved);
    }

    _onClientCount(count) {
        this._services.setClientsConnected(count > 0);
        if (count > 0) {
            this._pollers.start();
            return;
        }
        this._pollers.stop();
        this._onIdle?.();
    }

    _scheduleMediaFollowup() {
        if (this._mediaFollowupId) GLib.Source.remove(this._mediaFollowupId);
        this._mediaFollowupId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MEDIA_FOLLOWUP_MS, () => { this._mediaFollowupId = 0; this._tickMedia(); return GLib.SOURCE_REMOVE; });
    }

    async _tickStats() {
        if (!this._hub.size || !this._stats)
            return;
        const sample = await this._stats.sample();
        if (!sample || !this._server)
            return;
        this._cache.stats = {t: 'stats', ...sample, fps: this._getFps?.() ?? null};
        this._hub.broadcast(this._cache.stats);
    }

    async _tickMedia() {
        if (!this._hub.size || !this._media)
            return;
        const media = await this._media.poll();
        if (media !== undefined && this._server) {
            this._cache.media = {t: 'media', media};
            this._hub.broadcast(this._cache.media);
        }
    }
}
