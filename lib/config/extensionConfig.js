// SPDX-License-Identifier: GPL-2.0-or-later
import {parseWidgetsStateJson} from '../widgets/widgetLayout.js';
import {parseTabsJson} from './tabs.js';

const MONITOR_KEYS = ['monitor-match', 'monitor-width', 'monitor-height'];
const TOUCH_KEYS = ['map-touchscreen', 'touchscreen-usb-id'];

export class ExtensionConfig {
    constructor(settings) {
        this._settings = settings;
        this._signals = [];
    }

    get port() {
        return this._settings.get_int('port');
    }

    get autoOpen() {
        return this._settings.get_boolean('auto-open');
    }

    get firefoxBinary() {
        return this._settings.get_string('firefox-binary');
    }

    get mapTouchscreen() {
        return this._settings.get_boolean('map-touchscreen');
    }

    get touchscreenUsbId() {
        return this._settings.get_string('touchscreen-usb-id');
    }

    get monitorCriteria() {
        return {
            matchText: this._settings.get_string('monitor-match'),
            width: this._settings.get_int('monitor-width'),
            height: this._settings.get_int('monitor-height'),
        };
    }

    readTabs() {
        return parseTabsJson(this._settings.get_string('tabs-json'));
    }

    readWidgetsState() {
        return parseWidgetsStateJson(this._settings.get_string('widgets-json'));
    }

    snapshot() {
        return {
            port: this.port,
            tabs: this.readTabs(),
            widgetsState: this.readWidgetsState(),
        };
    }

    subscribe({onPort, onTabs, onWidgets, onMonitor, onTouchscreen}) {
        const bind = (keys, fn) => {
            for (const key of keys)
                this._signals.push(this._settings.connect(`changed::${key}`, fn));
        };
        bind(['port'], onPort);
        bind(['tabs-json'], onTabs);
        bind(['widgets-json'], onWidgets);
        bind(MONITOR_KEYS, onMonitor);
        bind(TOUCH_KEYS, onTouchscreen);
    }

    destroy() {
        if (this._settings) {
            for (const id of this._signals)
                this._settings.disconnect(id);
        }
        this._signals = [];
        this._settings = null;
    }
}
