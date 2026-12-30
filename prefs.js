// SPDX-License-Identifier: GPL-2.0-or-later
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {buildGeneralPage} from './lib/prefs/generalPage.js';
import {buildTabsPage} from './lib/prefs/tabsPage.js';
import {buildWidgetsPage} from './lib/prefs/widgetsPage.js';

export default class XeneonEdgePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;
        window.set_default_size(680, 720);
        window.add(buildGeneralPage(settings));
        window.add(buildWidgetsPage(settings, {extensionPath: this.path, uuid: this.uuid, window}));
        window.add(buildTabsPage(settings));
    }
}
