// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {computeTabBarLayout} from '../app/tabBarLayout.js';
import {DASHBOARD_TAB_ID} from '../config/tabs.js';

const MAX_VERT_TAB_LENGTH = 170;

const RotatedLabel = GObject.registerClass(
class RotatedLabel extends St.Widget {
    constructor(text, maxLength = MAX_VERT_TAB_LENGTH) {
        super({layout_manager: null, clip_to_allocation: true});
        this._maxLength = maxLength;
        this._label = new St.Label({text});
        this._label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._label.set_pivot_point(0.5, 0.5);
        this._label.rotation_angle_z = -90;
        this.add_child(this._label);
    }

    vfunc_get_preferred_width(_forHeight) {
        return this._label.get_preferred_height(-1);
    }

    vfunc_get_preferred_height(_forWidth) {
        const [minW, natW] = this._label.get_preferred_width(-1);
        return [Math.min(minW, this._maxLength), Math.min(natW, this._maxLength)];
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const w = box.get_width();
        const h = box.get_height();
        const [, natH] = this._label.get_preferred_height(h);
        const lh = Math.min(w, natH);
        this._label.allocate(new Clutter.ActorBox({x1: (w - h) / 2, y1: (h - lh) / 2, x2: (w + h) / 2, y2: (h + lh) / 2}));
    }
});

export class ShellTabBar {
    constructor({onSelectTab, onReloadActive = null}) {
        this._onSelectTab = onSelectTab;
        this._onReloadActive = onReloadActive;
        this._box = this._tabsBox = this._reloadBtn = null;
        this._buttons = new Map();
        this._vertical = false;
        this._signature = '';
    }

    contentGeometry(monitorGeometry) {
        if (!monitorGeometry)
            return null;
        return this._box ? computeTabBarLayout(monitorGeometry).content : monitorGeometry;
    }

    sync({visible, monitorGeometry, tabs, activeId}) {
        if (!visible || !monitorGeometry || !tabs.length) {
            this.destroy();
            return;
        }

        const layout = computeTabBarLayout(monitorGeometry);
        if (this._box && this._vertical !== layout.vertical)
            this.destroy();

        this._vertical = layout.vertical;
        if (!this._box)
            this._createBox(layout);
        else {
            this._box.set_position(layout.bar.x, layout.bar.y);
            this._box.set_size(layout.bar.width, layout.bar.height);
        }

        const entries = [{id: DASHBOARD_TAB_ID, label: _('Dashboard')}, ...tabs];
        const sig = `${layout.vertical ? 'V' : 'H'}|${entries.map(e => `${e.id}:${e.label}`).join('|')}`;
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
        Main.layoutManager.removeChrome(box);
        if (reloadBtn && !reloadBtn.get_parent())
            reloadBtn.destroy();
        box.destroy();
    }

    _createBox(layout) {
        const vertical = layout.vertical;
        const orientation = vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
        const align = vertical ? {x_align: Clutter.ActorAlign.CENTER} : {y_align: Clutter.ActorAlign.CENTER};
        const box = new St.BoxLayout({
            name: 'xeneon-edge-tabbar',
            style_class: vertical ? 'xeneon-edge-tabbar xeneon-edge-tabbar-vertical' : 'xeneon-edge-tabbar',
            orientation, reactive: true, can_focus: false, clip_to_allocation: true, ...align,
        });
        box.set_position(layout.bar.x, layout.bar.y);
        box.set_size(layout.bar.width, layout.bar.height);

        const tabsBox = new St.BoxLayout({orientation, x_expand: !vertical, y_expand: vertical, clip_to_allocation: true, ...align});
        const reloadBtn = new St.Button({
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 14}),
            style_class: vertical ? 'xeneon-edge-tab xeneon-edge-tab-vertical xeneon-edge-tab-reload' : 'xeneon-edge-tab xeneon-edge-tab-reload',
            reactive: true, can_focus: false, track_hover: true, ...align,
        });
        reloadBtn.connect('clicked', () => this._onReloadActive?.());
        box.add_child(tabsBox);

        this._box = box;
        this._tabsBox = tabsBox;
        this._reloadBtn = reloadBtn;
        Main.layoutManager.addTopChrome(box, {affectsStruts: true, trackFullscreen: false});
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
        const shared = {reactive: true, can_focus: false, track_hover: true};
        for (const entry of entries) {
            const btn = this._vertical
                ? new St.Button({
                    ...shared,
                    style_class: 'xeneon-edge-tab xeneon-edge-tab-vertical',
                    x_align: Clutter.ActorAlign.CENTER,
                    child: new RotatedLabel(entry.label),
                })
                : new St.Button({
                    ...shared,
                    label: entry.label,
                    style_class: 'xeneon-edge-tab',
                    y_align: Clutter.ActorAlign.CENTER,
                });
            if (!this._vertical) {
                const labelActor = btn.get_child();
                if (labelActor?.clutter_text)
                    labelActor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            }
            btn.connect('clicked', () => this._onSelectTab(entry.id));
            this._tabsBox.add_child(btn);
            this._buttons.set(entry.id, btn);
        }
    }
}
