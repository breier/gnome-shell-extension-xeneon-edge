// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

import {DASHBOARD_TAB_ID} from '../config/tabs.js';
import {FocusGuard} from './focusGuard.js';
import {TabStackGuard, placeEntryOnTarget, syncTabStackOrder} from './monitorPlacer.js';
import {CandidateWindowWatcher, claimTabIdForWindow, disconnectSignals, isDashboardWindow, reconcileDashboardTitle} from './windowMatcher.js';

export class WindowGuardian {
    constructor({uuid, getTargetMonitor, onStateChanged, onDashWindowChanged = null, onTabClosed = null}) {
        this._uuid = uuid;
        this._getTargetMonitor = getTargetMonitor;
        this._onStateChanged = onStateChanged;
        this._onDashWindowChanged = onDashWindowChanged;
        this._onTabClosed = onTabClosed;
        this._focusGuard = new FocusGuard({
            isDashboardWindow,
            getActiveWorkspace: () => global.workspace_manager.get_active_workspace(),
            unsetFocus: ts => global.display.unset_input_focus(ts),
            onRestored: () => this._stackGuard.ensureOnTop(),
        });
        this._watcher = new CandidateWindowWatcher({onMatched: win => this._attach(win)});
        this._entries = new Map();
        this._pendingTabs = [];
        this._activeTabId = DASHBOARD_TAB_ID;
        this._placeIdleId = 0;
        this._placing = false;
        this._stackGuard = new TabStackGuard({
            entries: this._entries,
            getActiveTabId: () => this._activeTabId,
            getTargetIndex: () => this._targetIndex(),
            sortByStacking: wins => global.display.sort_windows_by_stacking(wins),
        });
    }

    get window() { return this._entries.get(DASHBOARD_TAB_ID)?.win ?? null; }
    get hasAnyWindow() { return this._entries.size > 0; }
    hasTabWindow(tabId) { return this._entries.has(tabId); }
    watchWindow(win) { this._watcher.observe(win); }
    expectTabWindow(tabId) { this._pendingTabs = [...this._pendingTabs.filter(id => id !== tabId), tabId]; }

    _targetIndex() {
        const target = this._getTargetMonitor();
        return target.index >= 0 && !target.isSolePrimary ? target.index : -1;
    }

    setActiveTab(tabId) {
        this._activeTabId = tabId;
        syncTabStackOrder(this._entries, this._activeTabId);
        this.schedulePlacement();
    }

    setFocusPaused(paused) {
        this._focusGuard.setPaused(paused, () => global.display.focus_window, () => global.get_current_time());
    }

    onWindowMonitorChanged(win) {
        if (!this._findTabId(win))
            return;
        this.schedulePlacement();
        this._onStateChanged();
    }

    resetAndSchedulePlacement() {
        for (const entry of this._entries.values())
            entry.attempts = 0;
        this.schedulePlacement();
    }

    schedulePlacement() {
        if (!this._entries.size || this._placeIdleId)
            return;
        this._placeIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._placeIdleId = 0;
            this.placeNow();
            return GLib.SOURCE_REMOVE;
        });
    }

    placeNow() {
        if (this._placing)
            return;
        const target = this._getTargetMonitor();
        if (target.index < 0 || target.isSolePrimary || !this._entries.size) {
            this._onStateChanged();
            return;
        }
        this._placing = true;
        try {
            const isStillTracked = w => Boolean(this._findTabId(w));
            const retryPlace = () => this.placeNow();
            for (const entry of this._entries.values())
                placeEntryOnTarget({uuid: this._uuid, entry, target, isStillTracked, retryPlace});
            syncTabStackOrder(this._entries, this._activeTabId, target.index);
        } finally {
            this._placing = false;
        }
        this._onStateChanged();
    }

    onRestacked() {
        this._stackGuard.onRestacked(this._placing);
    }

    onFocusChanged(focused, currentTimeFn) {
        this._stackGuard.ensureOnTop();
        this._focusGuard.onFocusChanged(focused, () => global.display.focus_window, currentTimeFn);
    }

    closeTab(tabId) {
        this._pendingTabs = this._pendingTabs.filter(id => id !== tabId);
        const entry = this._entries.get(tabId);
        if (!entry)
            return;
        this._detachEntry(tabId, entry);
        if (entry.win.get_compositor_private())
            entry.win.delete(global.get_current_time());
    }

    detach() {
        if (this._placeIdleId) {
            GLib.Source.remove(this._placeIdleId);
            this._placeIdleId = 0;
        }
        this._stackGuard.clear();
        const windows = [];
        for (const [tabId, entry] of Array.from(this._entries)) {
            windows.push(entry.win);
            this._detachEntry(tabId, entry);
        }
        this._pendingTabs = [];
        this._focusGuard.setPaused(false);
        if (windows.length)
            this._onDashWindowChanged?.(null);
        return windows;
    }

    destroy() {
        this._watcher.destroy();
        this._focusGuard.destroy();
        return this.detach();
    }

    _findTabId(win) {
        for (const [tabId, entry] of this._entries) {
            if (entry.win === win)
                return tabId;
        }
        return null;
    }

    _reconcileDashTitle(win) {
        if (!reconcileDashboardTitle(win, this._entries, this._findTabId(win)))
            return;
        this.schedulePlacement();
        this._onStateChanged();
    }

    _attach(win) {
        if (this._findTabId(win))
            return;
        const claimed = claimTabIdForWindow(win, this._entries, this._pendingTabs);
        this._pendingTabs = claimed.pendingTabs;
        const {tabId} = claimed;
        if (this._entries.has(tabId))
            this.closeTab(tabId);

        const entry = {win, signals: [], attempts: 0, retryId: 0};
        entry.signals = [
            win.connect('unmanaged', () => {
                const closedId = this._findTabId(win);
                this._detachEntry(closedId, entry);
                this._onDashWindowChanged?.(null);
                if (closedId)
                    this._onTabClosed?.(closedId);
                this._onStateChanged();
            }),
            win.connect('shown', () => this.schedulePlacement()),
            win.connect('notify::title', () => this._reconcileDashTitle(win)),
            win.connect('notify::wm-class', () => this._onDashWindowChanged?.(win)),
        ];
        this._entries.set(tabId, entry);
        this._focusGuard.removeWindow(win);
        this._onDashWindowChanged?.(win);
        this.schedulePlacement();
        this.onFocusChanged(global.display.focus_window, () => global.get_current_time());
    }

    _detachEntry(tabId, entry) {
        if (entry.retryId) {
            GLib.Source.remove(entry.retryId);
            entry.retryId = 0;
        }
        disconnectSignals(entry.win, entry.signals);
        entry.signals = [];
        if (tabId)
            this._entries.delete(tabId);
    }
}
