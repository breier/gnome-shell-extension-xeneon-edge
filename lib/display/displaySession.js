// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {listActiveMonitors, matchTargetMonitor} from './monitorFinder.js';

const AUTO_OPEN_DELAY_SEC = 2;

export class DisplaySession {
    constructor({config, touchMapper, windows, isDashOpen, onAutoOpen, onStateChanged}) {
        this._config = config;
        this._touchMapper = touchMapper;
        this._windows = windows;
        this._isDashOpen = isDashOpen;
        this._onAutoOpen = onAutoOpen;
        this._onStateChanged = onStateChanged;
        this._displaySignals = [];
        this._monitorsId = 0;
        this._sessionId = 0;
        this._workspaceId = 0;
        this._autoOpenTimerId = 0;
    }

    start() {
        this.applyTouchscreenMapping();
        const d = global.display;
        this._displaySignals = [
            d.connect('window-created', (_d, win) => this._windows.watchWindow(win)),
            d.connect('notify::focus-window', () =>
                this._windows.onFocusChanged(d.focus_window, () => global.get_current_time())
            ),
            d.connect('restacked', () => this._windows.onRestacked()),
            d.connect('window-entered-monitor', (_d, _idx, win) => this._windows.onWindowMonitorChanged(win)),
            d.connect('window-left-monitor', (_d, _idx, win) => this._windows.onWindowMonitorChanged(win)),
        ];
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
            this.applyTouchscreenMapping();
            this._windows.resetAndSchedulePlacement();
            this.maybeAutoOpen();
        });
        this._sessionId = Main.sessionMode.connect('updated', () => this._onStateChanged());
        this._workspaceId = global.workspace_manager.connect('active-workspace-changed', () =>
            this._windows.schedulePlacement()
        );

        for (const actor of global.get_window_actors())
            this._windows.watchWindow(actor.meta_window);
    }

    findTargetMonitor() {
        const monitors = listActiveMonitors(global.display, global.backend.get_monitor_manager());
        return matchTargetMonitor(monitors, this._config.monitorCriteria);
    }

    applyTouchscreenMapping() {
        const target = this.findTargetMonitor();
        this._touchMapper.apply({
            enabled: this._config.mapTouchscreen,
            usbId: this._config.touchscreenUsbId,
            edid: target.edid,
        });
    }

    maybeAutoOpen() {
        if (!this._config.autoOpen || this._isDashOpen() || this._autoOpenTimerId)
            return;
        const target = this.findTargetMonitor();
        if (target.index < 0 || target.isSolePrimary)
            return;
        this._autoOpenTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, AUTO_OPEN_DELAY_SEC, () => {
            this._autoOpenTimerId = 0;
            if (!this._config?.autoOpen || this._isDashOpen())
                return GLib.SOURCE_REMOVE;
            const current = this.findTargetMonitor();
            if (current.index >= 0 && !current.isSolePrimary)
                this._onAutoOpen();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._autoOpenTimerId) {
            GLib.Source.remove(this._autoOpenTimerId);
            this._autoOpenTimerId = 0;
        }
        for (const id of this._displaySignals)
            global.display.disconnect(id);
        this._displaySignals = [];

        if (this._monitorsId) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = 0;
        }
        if (this._sessionId) {
            Main.sessionMode.disconnect(this._sessionId);
            this._sessionId = 0;
        }
        if (this._workspaceId) {
            global.workspace_manager.disconnect(this._workspaceId);
            this._workspaceId = 0;
        }
        this._config = null;
    }
}
