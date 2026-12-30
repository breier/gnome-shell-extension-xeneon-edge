// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

const MAX_PLACE_ATTEMPTS = 3;
const PLACE_RETRY_MS = 450;
const MAX_STACK_FIXES_PER_SEC = 8;
const STACK_WINDOW_US = 1_000_000;

export function isWindowMaximized(win) {
    return win.is_maximized();
}

export function isAnyMaximized(win) {
    return win.is_maximized() || win.get_maximize_flags() !== 0;
}

export function maximizeWindow(win) {
    win.maximize();
}

export function unmaximizeWindow(win) {
    win.unmaximize();
}

function targetWorkArea(win, target) {
    const area = win.get_work_area_for_monitor(target.index);
    if (area && area.width > 0 && area.height > 0)
        return area;
    const geom = target.geometry;
    return geom && geom.width > 0 && geom.height > 0 ? geom : null;
}

function scheduleRetry({entry, win, isStillTracked, retryPlace}) {
    if (entry.retryId || entry.attempts >= MAX_PLACE_ATTEMPTS)
        return;
    entry.retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PLACE_RETRY_MS, () => {
        entry.retryId = 0;
        if (isStillTracked(win))
            retryPlace();
        return GLib.SOURCE_REMOVE;
    });
}

export function syncTabStackOrder(entries, activeTabId, targetIndex = -1) {
    const activeWin = entries.get(activeTabId)?.win ?? null;
    if (!activeWin?.showing_on_its_workspace())
        return;
    if (targetIndex >= 0 && activeWin.get_monitor() !== targetIndex)
        return;
    for (const [tabId, {win}] of entries) {
        if (tabId !== activeTabId && win.showing_on_its_workspace() && (targetIndex < 0 || win.get_monitor() === targetIndex))
            win.lower();
    }
    activeWin.raise();
}

export function isActiveTabOnTop(entries, activeTabId, sortByStacking, targetIndex = -1) {
    const activeWin = entries.get(activeTabId)?.win ?? null;
    if (!activeWin?.showing_on_its_workspace())
        return true;
    if (targetIndex >= 0 && activeWin.get_monitor() !== targetIndex)
        return true;
    const windows = [];
    for (const {win} of entries.values()) {
        if (win.showing_on_its_workspace() && (targetIndex < 0 || win.get_monitor() === targetIndex))
            windows.push(win);
    }
    if (windows.length < 2)
        return true;
    const ordered = sortByStacking(windows);
    return ordered[ordered.length - 1] === activeWin;
}

export class TabStackGuard {
    constructor({entries, getActiveTabId, getTargetIndex, sortByStacking}) {
        this._entries = entries;
        this._getActiveTabId = getActiveTabId;
        this._getTargetIndex = getTargetIndex;
        this._sortByStacking = sortByStacking;
        this._syncing = false;
        this._idleId = 0;
        this._fixCount = 0;
        this._windowStartUs = 0;
    }

    ensureOnTop() {
        if (this._syncing || this._entries.size < 2)
            return false;
        const activeTabId = this._getActiveTabId();
        const targetIndex = this._getTargetIndex();
        if (isActiveTabOnTop(this._entries, activeTabId, this._sortByStacking, targetIndex))
            return false;
        const now = GLib.get_monotonic_time();
        if (now - this._windowStartUs > STACK_WINDOW_US) {
            this._windowStartUs = now;
            this._fixCount = 0;
        }
        if (this._fixCount >= MAX_STACK_FIXES_PER_SEC)
            return false;
        this._fixCount++;
        this._syncing = true;
        try {
            syncTabStackOrder(this._entries, activeTabId, targetIndex);
        } finally {
            this._syncing = false;
        }
        return true;
    }

    onRestacked(busy = false) {
        if (this._entries.size < 2)
            return;
        if (!busy && !this._syncing) {
            this.ensureOnTop();
            return;
        }
        if (this._idleId)
            return;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            this.ensureOnTop();
            return GLib.SOURCE_REMOVE;
        });
    }

    clear() {
        if (!this._idleId)
            return;
        GLib.Source.remove(this._idleId);
        this._idleId = 0;
    }
}

export function placeEntryOnTarget({uuid, entry, target, isStillTracked, retryPlace}) {
    const {win} = entry;
    if (!win.showing_on_its_workspace())
        return;
    if (win.get_monitor() === target.index && (isWindowMaximized(win) || win.is_fullscreen())) {
        entry.attempts = 0;
        return;
    }
    if (entry.attempts >= MAX_PLACE_ATTEMPTS) {
        console.warn(`[${uuid}] Halted placement after ${MAX_PLACE_ATTEMPTS} attempts`);
        return;
    }

    entry.attempts++;
    if (!win.is_on_all_workspaces())
        win.stick();

    if (win.get_monitor() !== target.index) {
        if (isAnyMaximized(win))
            unmaximizeWindow(win);
        const area = targetWorkArea(win, target);
        if (!win.is_fullscreen() && area)
            win.move_resize_frame(false, area.x, area.y, area.width, area.height);
        if (win.get_monitor() !== target.index)
            win.move_to_monitor(target.index);
        if (win.get_monitor() !== target.index) {
            scheduleRetry({entry, win, isStillTracked, retryPlace});
            return;
        }
    }

    if (!isWindowMaximized(win) && !win.is_fullscreen())
        maximizeWindow(win);
    if (isWindowMaximized(win) || win.is_fullscreen())
        entry.attempts = 0;
    else
        scheduleRetry({entry, win, isStillTracked, retryPlace});
}
