// SPDX-License-Identifier: GPL-2.0-or-later
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {XeneonEdgeController} from './lib/app/XeneonEdgeController.js';

export default class XeneonEdgeExtension extends Extension {
    enable() {
        this._controller = new XeneonEdgeController(this);
        this._controller.start();
    }

    disable() {
        this._controller?.stop();
        this._controller = null;
    }
}
