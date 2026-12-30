// SPDX-License-Identifier: GPL-2.0-or-later
import {DASHBOARD_TAB_ID, diffTabs} from '../config/tabs.js';
import {TabState} from './tabState.js';

export class TabOrchestrator {
    constructor({readTabs, isDashOpen, getWindows, openUrl, onSync}) {
        this._readTabs = readTabs;
        this._isDashOpen = isDashOpen;
        this._getWindows = getWindows;
        this._openUrl = openUrl;
        this._onSync = onSync;
        this._knownTabs = readTabs();
        this._state = new TabState({
            getTabs: () => this._knownTabs,
            onChange: id => this._onSelected(id),
        });
    }

    get tabs() {
        return this._knownTabs;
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
        return this._state.reset();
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
        if (tabId !== DASHBOARD_TAB_ID && tabId === this._state.activeId)
            this._state.reset();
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
            const tab = this._knownTabs.find(t => t.id === id);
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
