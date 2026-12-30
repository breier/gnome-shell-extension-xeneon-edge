// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export function buildGeneralPage(settings) {
    const page = new Adw.PreferencesPage({
        title: _('General'),
        icon_name: 'video-display-symbolic',
    });

    page.add(buildDashboardGroup(settings));
    page.add(buildMonitorGroup(settings));
    return page;
}

function buildDashboardGroup(settings) {
    const group = new Adw.PreferencesGroup({
        title: _('Dashboard & Kiosk'),
        description: _('Runs an embedded loopback service (127.0.0.1) and opens an isolated Firefox kiosk profile on your touch display.'),
    });

    const autoOpenRow = new Adw.SwitchRow({
        title: _('Open Dashboard Automatically'),
        subtitle: _('Launch the Firefox kiosk window when the target monitor is connected'),
    });
    settings.bind('auto-open', autoOpenRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(autoOpenRow);

    const portRow = new Adw.SpinRow({
        title: _('Local Loopback Port'),
        subtitle: _('Bound strictly to 127.0.0.1'),
        adjustment: new Gtk.Adjustment({
            lower: 1024,
            upper: 65535,
            step_increment: 1,
            page_increment: 100,
            value: settings.get_int('port'),
        }),
    });
    settings.bind('port', portRow, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(portRow);

    const firefoxRow = new Adw.EntryRow({title: _('Firefox Executable')});
    settings.bind('firefox-binary', firefoxRow, 'text', Gio.SettingsBindFlags.DEFAULT);
    group.add(firefoxRow);
    return group;
}

function buildMonitorGroup(settings) {
    const group = new Adw.PreferencesGroup({
        title: _('Target Monitor & Touchscreen'),
        description: _('Matches by monitor name or EDID first (supports comma-separated terms), falling back to physical pixel resolution.'),
    });

    const matchRow = new Adw.EntryRow({title: _('Monitor Name / EDID Match')});
    settings.bind('monitor-match', matchRow, 'text', Gio.SettingsBindFlags.DEFAULT);
    group.add(matchRow);

    const widthRow = new Adw.SpinRow({
        title: _('Fallback Width (px)'),
        adjustment: new Gtk.Adjustment({
            lower: 320,
            upper: 15360,
            step_increment: 10,
            value: settings.get_int('monitor-width'),
        }),
    });
    settings.bind('monitor-width', widthRow, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(widthRow);

    const heightRow = new Adw.SpinRow({
        title: _('Fallback Height (px)'),
        adjustment: new Gtk.Adjustment({
            lower: 240,
            upper: 8640,
            step_increment: 10,
            value: settings.get_int('monitor-height'),
        }),
    });
    settings.bind('monitor-height', heightRow, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(heightRow);

    const mapTsRow = new Adw.SwitchRow({
        title: _('Bind USB Touchscreen to Target Monitor'),
        subtitle: _('Maps the touchscreen in GNOME settings while enabled and restores it on disable'),
    });
    settings.bind('map-touchscreen', mapTsRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(mapTsRow);

    const usbRow = new Adw.EntryRow({title: _('Touchscreen USB ID (vendor:product)')});
    settings.bind('touchscreen-usb-id', usbRow, 'text', Gio.SettingsBindFlags.DEFAULT);
    group.add(usbRow);
    return group;
}
