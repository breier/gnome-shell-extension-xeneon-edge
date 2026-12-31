// SPDX-License-Identifier: GPL-2.0-or-later
import GObject from 'gi://GObject';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export const DeckIndicator = GObject.registerClass(
class DeckIndicator extends PanelMenu.Button {
    constructor({onToggleDashboard, onOpenPrefs}) {
        super(0.0, _('Xeneon Edge Widgets'));

        this._icon = new St.Icon({
            icon_name: 'video-display-symbolic',
            style_class: 'system-status-icon',
        });
        this.add_child(this._icon);

        this._statusItem = new PopupMenu.PopupMenuItem(_('Monitor: searching…'), {
            reactive: false,
        });
        this.menu.addMenuItem(this._statusItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._openItem = new PopupMenu.PopupSwitchMenuItem(_('Dashboard Window'), false);
        this._openSig = this._openItem.connect('toggled', (_item, state) => onToggleDashboard(state));
        this.menu.addMenuItem(this._openItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(_('Preferences…'), () => onOpenPrefs());
    }

    updateState({hasMonitor, monitorLabel, dashOpen, overlayActive}) {
        this._openItem.block_signal_handler(this._openSig);
        this._openItem.setToggleState(Boolean(dashOpen));
        this._openItem.unblock_signal_handler(this._openSig);

        if (!hasMonitor)
            this._statusItem.label.text = _('Target monitor: disconnected');
        else if (overlayActive)
            this._statusItem.label.text = _('Active on %s (focus guarded)').format(monitorLabel);
        else
            this._statusItem.label.text = _('Ready on %s').format(monitorLabel);

        this._icon.opacity = overlayActive ? 255 : 180;
    }

    destroy() {
        if (this._openSig && this._openItem) {
            this._openItem.disconnect(this._openSig);
            this._openSig = 0;
        }
        this._openItem = null;
        this._statusItem = null;
        this._icon = null;
        super.destroy();
    }
});
