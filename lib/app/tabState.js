// SPDX-License-Identifier: GPL-2.0-or-later
import {DASHBOARD_TAB_ID} from '../config/tabs.js';

export class TabState {
    constructor({getTabs, onChange}) {
        this._getTabs = getTabs;
        this._onChange = onChange;
        this._active = DASHBOARD_TAB_ID;
    }

    get activeId() {
        return this._active;
    }

    get isExternal() {
        return this._active !== DASHBOARD_TAB_ID;
    }

    select(id) {
        if (id === this._active)
            return false;
        if (id !== DASHBOARD_TAB_ID && !this._getTabs().some(tab => tab.id === id))
            return false;
        this._active = id;
        this._onChange(id);
        return true;
    }

    reset() {
        return this.select(DASHBOARD_TAB_ID);
    }

    reconcile() {
        if (this.isExternal && !this._getTabs().some(tab => tab.id === this._active))
            this.reset();
    }
}
