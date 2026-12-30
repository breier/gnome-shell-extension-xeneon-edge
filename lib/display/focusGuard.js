// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

const FOCUS_RESTORE_DELAY_MS = 60;
const FOCUS_RESTORE_COOLDOWN_MS = 220;
const MAX_FOCUS_HISTORY = 6;

export class FocusGuard {
    constructor({isDashboardWindow, getActiveWorkspace = () => null, unsetFocus = null, onRestored = null}) {
        this._isDashboardWindow = isDashboardWindow;
        this._getActiveWorkspace = getActiveWorkspace;
        this._unsetFocus = unsetFocus;
        this._onRestored = onRestored;
        this._history = [];
        this._unmanagedSignals = new Map();
        this._timerId = 0;
        this._lastRestoreMs = 0;
        this._paused = false;
    }

    get isPaused() {
        return this._paused;
    }

    setPaused(paused, getCurrentFocused = null, currentTimeFn = null) {
        this._paused = Boolean(paused);
        this._cancelTimer();
        if (this._paused)
            return;
        this._lastRestoreMs = 0;
        if (getCurrentFocused && currentTimeFn)
            this._restoreNow(getCurrentFocused, currentTimeFn);
    }

    removeWindow(win) {
        this._disconnectUnmanaged(win);
        this._history = this._history.filter(w => w !== win);
    }

    onFocusChanged(focused, getCurrentFocused, currentTimeFn) {
        if (!focused)
            return;
        if (!this._isDashboardWindow(focused)) {
            this._recordWindow(focused);
            return;
        }
        if (this._paused)
            return;

        const now = GLib.get_monotonic_time() / 1000;
        if (this._timerId || now - this._lastRestoreMs < FOCUS_RESTORE_COOLDOWN_MS)
            return;
        this._lastRestoreMs = now;
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FOCUS_RESTORE_DELAY_MS, () => {
            this._timerId = 0;
            this._restoreNow(getCurrentFocused, currentTimeFn);
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this._cancelTimer();
        for (const win of Array.from(this._unmanagedSignals.keys()))
            this._disconnectUnmanaged(win);
        this._history = [];
        this._paused = false;
    }

    _cancelTimer() {
        if (!this._timerId)
            return;
        GLib.Source.remove(this._timerId);
        this._timerId = 0;
    }

    _restoreNow(getCurrentFocused, currentTimeFn) {
        if (this._paused)
            return;
        const current = getCurrentFocused();
        if (!current || !this._isDashboardWindow(current))
            return;
        const activeWs = this._getActiveWorkspace();
        const prev = this._history.find(
            w => w && !this._isDashboardWindow(w) && !w.minimized && w.showing_on_its_workspace() &&
                (w.is_on_all_workspaces() || (activeWs ? w.get_workspace() === activeWs : w.get_workspace() !== null))
        );
        if (prev)
            prev.focus(currentTimeFn());
        else if (this._unsetFocus)
            this._unsetFocus(currentTimeFn());
        this._onRestored?.();
    }

    _recordWindow(win) {
        if (!this._unmanagedSignals.has(win))
            this._unmanagedSignals.set(win, win.connect('unmanaged', () => this.removeWindow(win)));
        const next = [win, ...this._history.filter(w => w !== win)];
        while (next.length > MAX_FOCUS_HISTORY)
            this._disconnectUnmanaged(next.pop());
        this._history = next;
    }

    _disconnectUnmanaged(win) {
        const id = this._unmanagedSignals.get(win);
        if (id === undefined)
            return;
        this._unmanagedSignals.delete(win);
        if (GObject.signal_handler_is_connected(win, id))
            win.disconnect(id);
    }
}
