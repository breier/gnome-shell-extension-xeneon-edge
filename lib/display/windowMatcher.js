// SPDX-License-Identifier: GPL-2.0-or-later
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

import {DASHBOARD_TAB_ID} from '../config/tabs.js';

const DASH_CLASS = /^xeneon-edge$/i;
const FIREFOX_CLASS = /firefox/i;
const DASH_TITLE = 'Xeneon Edge Dashboard';
const MAX_CANDIDATE_WATCHERS = 16;

export function disconnectSignals(obj, ids) {
    if (!obj)
        return;
    for (const id of ids) {
        if (GObject.signal_handler_is_connected(obj, id))
            obj.disconnect(id);
    }
}

export function isDashboardTitle(win) {
    return (win ? win.get_title() || '' : '').startsWith(DASH_TITLE);
}

export function claimTabIdForWindow(win, entries, pendingTabs) {
    if (isDashboardTitle(win) && !entries.has(DASHBOARD_TAB_ID)) {
        const nextPending = pendingTabs.filter(id => id !== DASHBOARD_TAB_ID);
        return {tabId: DASHBOARD_TAB_ID, pendingTabs: nextPending};
    }
    const nextPending = [...pendingTabs];
    const tabId = nextPending.shift() || (!entries.has(DASHBOARD_TAB_ID) ? DASHBOARD_TAB_ID : `tab_${Date.now()}`);
    return {tabId, pendingTabs: nextPending};
}

export function reconcileDashboardTitle(win, entries, currentId) {
    if (!isDashboardTitle(win) || !currentId || currentId === DASHBOARD_TAB_ID)
        return false;
    const prevDash = entries.get(DASHBOARD_TAB_ID);
    if (prevDash && isDashboardTitle(prevDash.win))
        return false;
    entries.set(DASHBOARD_TAB_ID, entries.get(currentId));
    if (prevDash)
        entries.set(currentId, prevDash);
    else
        entries.delete(currentId);
    return true;
}

export function isDashboardWindow(win) {
    if (!win || win.get_window_type() !== Meta.WindowType.NORMAL)
        return false;
    const cls = win.get_wm_class() || '';
    const inst = win.get_wm_class_instance() || '';
    if (DASH_CLASS.test(cls) || DASH_CLASS.test(inst))
        return true;
    const title = win.get_title() || '';
    return title.startsWith(DASH_TITLE) && FIREFOX_CLASS.test(cls);
}

function canBecomeDashboard(win) {
    if (!win || win.get_window_type() !== Meta.WindowType.NORMAL)
        return false;
    const cls = win.get_wm_class() || '';
    return cls === '' || FIREFOX_CLASS.test(cls) || DASH_CLASS.test(cls);
}

export class CandidateWindowWatcher {
    constructor({onMatched}) {
        this._onMatched = onMatched;
        this._candidates = new Map();
    }

    observe(win) {
        if (!win || win.get_window_type() !== Meta.WindowType.NORMAL)
            return;
        if (isDashboardWindow(win)) {
            this._onMatched(win);
            return;
        }
        if (!canBecomeDashboard(win) || this._candidates.has(win) || this._candidates.size >= MAX_CANDIDATE_WATCHERS)
            return;

        const clear = () => {
            const ids = this._candidates.get(win);
            if (!ids)
                return;
            this._candidates.delete(win);
            disconnectSignals(win, ids);
        };
        const check = () => {
            if (!isDashboardWindow(win))
                return;
            clear();
            this._onMatched(win);
        };
        this._candidates.set(win, [
            win.connect('notify::title', check),
            win.connect('notify::wm-class', check),
            win.connect('unmanaged', clear),
        ]);
    }

    destroy() {
        for (const [win, ids] of this._candidates)
            disconnectSignals(win, ids);
        this._candidates.clear();
    }
}
