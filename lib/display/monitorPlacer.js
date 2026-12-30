// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

const MAX_PLACE_ATTEMPTS = 3;
const PLACE_RETRY_MS = 450;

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
