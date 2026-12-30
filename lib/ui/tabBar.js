// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DASHBOARD_TAB_ID} from '../config/tabs.js';

export function computeTabBarHeight(monitorGeometry) {
    if (!monitorGeometry)
        return 0;
    const shortSide = Math.min(monitorGeometry.width, monitorGeometry.height);
    return Math.round(Math.max(40, Math.min(54, shortSide * 0.082)));
}

export class ShellTabBar {
    constructor({onSelectTab, onReloadActive = null}) {
        this._onSelectTab = onSelectTab;
        this._onReloadActive = onReloadActive;
        this._box = null;
        this._tabsBox = null;
        this._reloadBtn = null;
        this._buttons = new Map();
        this._height = 0;
        this._signature = '';
    }

    get height() {
        return this._box ? this._height : 0;
    }

    contentGeometry(monitorGeometry) {
        if (!monitorGeometry)
            return null;
        const barH = this.height;
        if (barH <= 0)
            return monitorGeometry;
        return {
            x: monitorGeometry.x,
            y: monitorGeometry.y + barH,
            width: monitorGeometry.width,
            height: Math.max(1, monitorGeometry.height - barH),
        };
    }

    sync({visible, monitorGeometry, tabs, activeId}) {
        if (!visible || !monitorGeometry || !tabs.length) {
            this.destroy();
            return;
        }

        this._height = computeTabBarHeight(monitorGeometry);
        if (!this._box)
            this._createBox(monitorGeometry);
        else {
            this._box.set_position(monitorGeometry.x, monitorGeometry.y);
            this._box.set_size(monitorGeometry.width, this._height);
        }

        const entries = [{id: DASHBOARD_TAB_ID, label: _('Dashboard')}, ...tabs];
        const sig = entries.map(e => `${e.id}:${e.label}`).join('|');
        if (sig !== this._signature) {
            this._signature = sig;
            this._rebuildButtons(entries);
        }

        for (const [id, btn] of this._buttons) {
            if (id === activeId)
                btn.add_style_class_name('xeneon-edge-tab-active');
            else
                btn.remove_style_class_name('xeneon-edge-tab-active');
        }
        this._syncReloadButton(activeId !== DASHBOARD_TAB_ID);
        this._box.show();
    }

    destroy() {
        if (!this._box)
            return;
        const box = this._box;
        const reloadBtn = this._reloadBtn;
        this._box = null;
        this._tabsBox = null;
        this._reloadBtn = null;
        this._buttons.clear();
        this._signature = '';
        this._height = 0;
        Main.layoutManager.removeChrome(box);
        if (reloadBtn && !reloadBtn.get_parent())
            reloadBtn.destroy();
        box.destroy();
    }

    _createBox(monitorGeometry) {
        const box = new St.BoxLayout({
            name: 'xeneon-edge-tabbar',
            style_class: 'xeneon-edge-tabbar',
            reactive: true,
            can_focus: false,
            clip_to_allocation: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.set_position(monitorGeometry.x, monitorGeometry.y);
        box.set_size(monitorGeometry.width, this._height);

        const tabsBox = new St.BoxLayout({
            x_expand: true,
            clip_to_allocation: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const reloadBtn = new St.Button({
            label: '↻',
            style_class: 'xeneon-edge-tab xeneon-edge-tab-reload',
            reactive: true,
            can_focus: false,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        reloadBtn.connect('clicked', () => this._onReloadActive?.());
        box.add_child(tabsBox);

        this._box = box;
        this._tabsBox = tabsBox;
        this._reloadBtn = reloadBtn;
        Main.layoutManager.addTopChrome(box, {
            affectsStruts: true,
            trackFullscreen: false,
        });
    }

    _syncReloadButton(wantReload) {
        if (!this._reloadBtn || !this._box)
            return;
        const mounted = Boolean(this._reloadBtn.get_parent());
        if (wantReload && !mounted)
            this._box.add_child(this._reloadBtn);
        else if (!wantReload && mounted)
            this._box.remove_child(this._reloadBtn);
    }

    _rebuildButtons(entries) {
        this._buttons.clear();
        this._tabsBox.destroy_all_children();
        for (const entry of entries) {
            const btn = new St.Button({
                label: entry.label,
                style_class: 'xeneon-edge-tab',
                reactive: true,
                can_focus: false,
                track_hover: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const labelActor = btn.get_child();
            if (labelActor?.clutter_text)
                labelActor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            btn.connect('clicked', () => this._onSelectTab(entry.id));
            this._tabsBox.add_child(btn);
            this._buttons.set(entry.id, btn);
        }
    }
}
