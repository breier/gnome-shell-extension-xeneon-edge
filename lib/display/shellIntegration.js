// SPDX-License-Identifier: GPL-2.0-or-later
import Shell from 'gi://Shell';

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

import {isDashboardWindow} from './windowMatcher.js';

function isExclusivelyDashboardApp(app) {
    const wins = app ? app.get_windows() : [];
    return wins.length > 0 && wins.every(w => isDashboardWindow(w));
}

export class ShellIntegration {
    constructor() {
        this._injections = new InjectionManager();
        this._trackedApps = new Set();
    }

    enable() {
        this._injections.overrideMethod(Shell.AppSystem.prototype, 'get_running', original => {
            return function (...args) {
                return original.call(this, ...args).filter(app => !isExclusivelyDashboardApp(app));
            };
        });
    }

    notifyWindowChanged(win) {
        const appSystem = Shell.AppSystem.get_default();
        if (win) {
            const app = Shell.WindowTracker.get_default().get_window_app(win);
            if (app) {
                this._trackedApps.add(app);
                appSystem.emit('app-state-changed', app);
            }
            return;
        }
        for (const app of Array.from(this._trackedApps)) {
            appSystem.emit('app-state-changed', app);
            if (app.state === Shell.AppState.STOPPED)
                this._trackedApps.delete(app);
        }
    }

    destroy() {
        this._injections.clear();
        const appSystem = Shell.AppSystem.get_default();
        for (const app of Array.from(this._trackedApps)) {
            appSystem.emit('app-state-changed', app);
            if (app.state === Shell.AppState.STOPPED)
                this._trackedApps.delete(app);
        }
        this._trackedApps.clear();
    }
}
