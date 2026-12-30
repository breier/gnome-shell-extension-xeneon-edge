// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';

const TOUCHSCREEN_SCHEMA = 'org.gnome.desktop.peripherals.touchscreen';
const USB_ID_RE = /^[0-9a-f]{4}:[0-9a-f]{4}$/;

export class TouchscreenMapper {
    constructor() {
        this._saved = null;
        this._vendor = '';
    }

    get vendorId() {
        return this._vendor;
    }

    updateVendor(rawUsbId) {
        const normalized = String(rawUsbId || '').trim().toLowerCase();
        this._vendor = USB_ID_RE.test(normalized) ? normalized.slice(0, 4) : '';
        return normalized;
    }

    apply({enabled, usbId, edid}) {
        const normalized = this.updateVendor(usbId);
        if (!enabled || !USB_ID_RE.test(normalized) || !edid?.[0])
            return;

        const source = Gio.SettingsSchemaSource.get_default();
        if (!source?.lookup(TOUCHSCREEN_SCHEMA, true))
            return;

        const path = `/org/gnome/desktop/peripherals/touchscreens/${normalized}/`;
        const ts = new Gio.Settings({schema_id: TOUCHSCREEN_SCHEMA, path});
        if (!this._saved) {
            this._saved = {
                path,
                hadUserValue: ts.get_user_value('output') !== null,
                prev: ts.get_strv('output'),
            };
        }
        ts.set_strv('output', edid);
    }

    restore() {
        if (!this._saved)
            return;
        const {path, hadUserValue, prev} = this._saved;
        this._saved = null;

        const source = Gio.SettingsSchemaSource.get_default();
        if (!source?.lookup(TOUCHSCREEN_SCHEMA, true))
            return;

        const ts = new Gio.Settings({schema_id: TOUCHSCREEN_SCHEMA, path});
        if (hadUserValue)
            ts.set_strv('output', prev);
        else
            ts.reset('output');
    }
}
