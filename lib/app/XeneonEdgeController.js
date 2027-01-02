// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {VolumeControl} from '../audio/volumeControl.js';
import {ExtensionConfig} from '../config/extensionConfig.js';
import {DASHBOARD_TAB_ID} from '../config/tabs.js';
import {DisplaySession} from '../display/displaySession.js';
import {ShellIntegration} from '../display/shellIntegration.js';
import {TouchscreenMapper} from '../display/touchscreenMapper.js';
import {isDashboardWindow} from '../display/windowMatcher.js';
import {WindowGuardian} from '../display/windowPlacement.js';
import {TouchOverlay} from '../input/touchOverlay.js';
import {FirefoxKiosk} from '../kiosk/firefoxKiosk.js';
import {MprisClient} from '../media/mprisClient.js';
import {DashboardServer} from '../server/dashboardServer.js';
import {FpsTracker} from '../telemetry/fpsTracker.js';
import {SystemStats} from '../telemetry/systemStats.js';
import {DeckIndicator} from '../ui/panelIndicator.js';
import {ShellTabBar} from '../ui/tabBar.js';
import {deriveDeckState} from './deckState.js';
import {bindSettingsReactions} from './settingsReactions.js';
import {TabOrchestrator} from './tabOrchestrator.js';

export class XeneonEdgeController {
    constructor(ext) {
        this._ext = ext;
        this._config = new ExtensionConfig(ext.getSettings());
        this._tabs = new TabOrchestrator({
            readTabs: () => this._config.readTabs(),
            isDashOpen: () => this._isDashOpen(),
            getWindows: () => this._windows,
            openUrl: url => this._openTabUrl(url),
            onSync: () => this._syncState(),
        });
    }

    start() {
        this._httpSession = new Soup.Session({timeout: 8});
        this._stats = new SystemStats();
        this._fps = new FpsTracker({isDashboardWindow, getFocusedWindow: () => global.display.focus_window, getWindowActors: () => global.get_window_actors()});
        this._touchMapper = new TouchscreenMapper();
        this._touchMapper.updateVendor(this._config.touchscreenUsbId);
        this._volume = new VolumeControl({mixer: Volume.getMixerControl(), onChanged: vol => this._server?.pushVolume(vol)});
        this._media = new MprisClient({httpSession: this._httpSession});
        const dataDir = GLib.build_filenamev([GLib.get_user_data_dir(), this._ext.uuid]);
        this._server = new DashboardServer({
            webDir: GLib.build_filenamev([this._ext.path, 'web']),
            userWidgetsDir: GLib.build_filenamev([dataDir, 'widgets']),
            cookieDbPath: GLib.build_filenamev([dataDir, 'firefox-profile', 'cookies.sqlite']),
            watchedStorePath: GLib.build_filenamev([dataDir, 'youtube-watched.json']),
            getConfig: () => this._config.snapshot(),
            onMediaCommand: cmd => this._media.sendCommand(cmd),
            onVolume: val => this._volume.setVolume(val),
            onMute: () => this._volume.toggleMute(),
            onOpenYouTube: url => this._tabs.openTransientTab({id: 'youtube', label: 'YouTube', url}),
            onIdle: () => this._fps.pause(),
            getFps: () => this._fps.sample() ?? null,
            stats: this._stats,
            media: this._media,
            httpSession: this._httpSession,
        });
        this._tabBar = new ShellTabBar({
            onSelectTab: id => this._tabs.select(id),
            onReloadActive: () => this._tabs.reloadActive(),
        });
        this._overlay = new TouchOverlay({onTouch: m => this._server.sendTouch(m), getTouchVendor: () => this._touchMapper.vendorId});
        this._shell = new ShellIntegration();
        this._windows = new WindowGuardian({
            uuid: this._ext.uuid,
            getTargetMonitor: () => this._displaySession.findTargetMonitor(),
            onStateChanged: () => this._syncState(),
            onDashWindowChanged: win => this._shell.notifyWindowChanged(win),
            onTabClosed: tabId => this._tabs.handleTabWindowClosed(tabId),
        });
        this._kiosk = new FirefoxKiosk({uuid: this._ext.uuid, onExit: () => { this._tabs.reset(); this._syncState(); }});
        this._displaySession = new DisplaySession({
            config: this._config,
            touchMapper: this._touchMapper,
            windows: this._windows,
            isDashOpen: () => this._isDashOpen(),
            onAutoOpen: () => this.openDashboard(),
            onStateChanged: () => this._syncState(),
        });
        this._indicator = new DeckIndicator({
            onToggleDashboard: open => (open ? this.openDashboard() : this.closeDashboard()),
            onOpenPrefs: () => this._ext.openPreferences(),
        });
        Main.panel.addToStatusArea(this._ext.uuid, this._indicator);

        this._startServer();
        this._server.pushVolume(this._volume.getVolume());
        this._subscribeSettings();
        this._shell.enable();
        this._displaySession.start();
        this._syncState();
        this._displaySession.maybeAutoOpen();
    }

    stop() {
        this._displaySession?.destroy();
        this._displaySession = null;
        const dashWins = this._windows?.destroy() ?? [];
        this._windows = null;
        this._touchMapper?.restore();
        this._touchMapper = null;
        this._httpSession?.abort();
        this._httpSession = null;

        for (const key of ['_tabBar', '_shell', '_config', '_overlay', '_server', '_volume', '_media', '_fps', '_stats', '_indicator']) {
            this[key]?.destroy();
            this[key] = null;
        }
        this._kiosk?.destroy(dashWins);
        this._kiosk = null;
        this._tabs = null;
        this._ext = null;
    }

    openDashboard() {
        if (this._isDashOpen())
            return;
        const port = this._server.port || this._config.port;
        try {
            this._kiosk.launch({firefoxBinary: this._config.firefoxBinary, url: `http://127.0.0.1:${port}/`});
            this._windows.expectTabWindow(DASHBOARD_TAB_ID);
            this._syncState();
        } catch (e) {
            Main.notifyError(_('Xeneon Edge Widgets'), e.message);
        }
    }

    closeDashboard() {
        const wins = this._windows.detach();
        this._kiosk.close(wins);
        this._tabs.reset();
        this._syncState();
    }

    _isDashOpen() {
        return Boolean(this._windows?.hasAnyWindow) || Boolean(this._kiosk?.isRunning);
    }

    _openTabUrl(url) {
        try {
            this._kiosk.openWindow({firefoxBinary: this._config.firefoxBinary, url});
        } catch (e) {
            Main.notifyError(_('Xeneon Edge Widgets'), e.message);
        }
    }

    _subscribeSettings() {
        bindSettingsReactions({
            config: this._config,
            server: this._server,
            displaySession: this._displaySession,
            touchMapper: this._touchMapper,
            windows: this._windows,
            onPortChanged: () => {
                const wasOpen = this._isDashOpen();
                this._startServer();
                if (!wasOpen)
                    return;
                this.closeDashboard();
                this.openDashboard();
            },
            onTabsChanged: () => this._tabs.handleConfigChanged(),
        });
    }

    _startServer() {
        const port = this._config.port;
        try {
            this._server.start(port);
        } catch (e) {
            const detail = _('Failed to bind 127.0.0.1:%d: %s').format(port, e.message);
            console.error(`[${this._ext.uuid}] ${detail}`);
            Main.notifyError(_('Xeneon Edge Widgets'), detail);
        }
    }

    _syncState() {
        if (!this._displaySession)
            return;
        const target = this._displaySession.findTargetMonitor();
        const state = deriveDeckState({
            target,
            dashWindow: this._windows.window ?? null,
            hasAnyWindow: this._windows.hasAnyWindow,
            kioskRunning: this._kiosk.isRunning,
            locked: Main.sessionMode.isLocked,
            externalTab: this._tabs.isExternal,
            tabCount: this._tabs.tabs.length,
        });
        const monGeom = state.hasMonitor ? Main.layoutManager.monitors[target.index] : null;
        this._tabBar.sync({visible: state.wantTabBar, monitorGeometry: monGeom, tabs: this._tabs.tabs, activeId: this._tabs.activeId});
        this._overlay.sync(state.wantOverlay, state.wantOverlay ? this._tabBar.contentGeometry(monGeom) : null);
        this._server.setOverlayState(this._overlay.isActive, this._overlay.monitorSize);
        this._indicator.updateState({hasMonitor: state.hasMonitor, monitorLabel: target.label, dashOpen: state.dashOpen, overlayActive: Boolean(this._overlay.isActive)});
    }
}
