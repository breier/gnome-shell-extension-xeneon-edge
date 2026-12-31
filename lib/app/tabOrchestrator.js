// SPDX-License-Identifier: GPL-2.0-or-later
import {DASHBOARD_TAB_ID, MAX_LABEL_LENGTH, MAX_TABS, diffTabs, isValidTabId, isValidTabUrl} from '../config/tabs.js';
import {TabState} from './tabState.js';

export class TabOrchestrator {
    constructor({readTabs, isDashOpen, getWindows, openUrl, onSync}) {
        this._readTabs = readTabs;
        this._isDashOpen = isDashOpen;
        this._getWindows = getWindows;
        this._openUrl = openUrl;
        this._onSync = onSync;
        this._knownTabs = readTabs();
        this._transientTabs = new Map();
        this._state = new TabState({
            getTabs: () => this.tabs,
            onChange: id => this._onSelected(id),
        });
    }

    get tabs() {
        if (!this._transientTabs.size)
            return this._knownTabs;
        const knownIds = new Set(this._knownTabs.map(t => t.id));
        const extra = Array.from(this._transientTabs.values()).filter(t => !knownIds.has(t.id));
        return extra.length ? [...this._knownTabs, ...extra] : this._knownTabs;
    }

    get activeId() {
        return this._state.activeId;
    }

    get isExternal() {
        return this._state.isExternal;
    }

    select(id) {
        return this._state.select(id);
    }

    reset() {
        this._transientTabs.clear();
        return this._state.reset();
    }

    openTransientTab({id, label, url}) {
        if (!isValidTabId(id) || !isValidTabUrl(url))
            return false;
        if (!this._transientTabs.has(id) && this._transientTabs.size >= MAX_TABS)
            return false;
        const prev = this._transientTabs.get(id);
        const cleanLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, MAX_LABEL_LENGTH) : id;
        this._transientTabs.set(id, {id, label: cleanLabel, url, rev: (prev?.rev || 0) + 1});
        const windows = this._getWindows();
        if (windows?.hasTabWindow(id))
            windows.closeTab(id);
        if (this._isDashOpen()) {
            if (!this._state.select(id)) {
                this.openOrRaise(id);
                this._onSync();
            }
        }
        return true;
    }

    reloadActive() {
        const id = this._state.activeId;
        if (id === DASHBOARD_TAB_ID)
            return;
        const windows = this._getWindows();
        windows?.closeTab(id);
        if (this._isDashOpen())
            this.openOrRaise(id);
    }

    handleTabWindowClosed(tabId) {
        const hadTransient = this._transientTabs.delete(tabId);
        if (tabId !== DASHBOARD_TAB_ID && tabId === this._state.activeId)
            this._state.reset();
        else if (hadTransient)
            this._onSync();
    }

    handleConfigChanged() {
        const nextTabs = this._readTabs();
        const {removedIds, reloadTabs} = diffTabs(this._knownTabs, nextTabs);
        this._knownTabs = nextTabs;

        const windows = this._getWindows();
        for (const id of removedIds)
            windows?.closeTab(id);
        this._state.reconcile();

        for (const tab of reloadTabs) {
            windows?.closeTab(tab.id);
            if (this._isDashOpen()) {
                if (!this._state.select(tab.id))
                    this.openOrRaise(tab.id);
            }
        }
        this._onSync();
    }

    openOrRaise(id) {
        const windows = this._getWindows();
        if (!windows)
            return;
        if (id !== DASHBOARD_TAB_ID && !windows.hasTabWindow(id)) {
            const tab = this.tabs.find(t => t.id === id);
            if (tab) {
                windows.expectTabWindow(id);
                this._openUrl(tab.url);
            }
        }
        windows.setActiveTab(id);
    }

    _onSelected(id) {
        this._getWindows()?.setFocusPaused(this._state.isExternal);
        this.openOrRaise(id);
        this._onSync();
    }
}
