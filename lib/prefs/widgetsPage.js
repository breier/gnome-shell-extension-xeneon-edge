// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {discoverSensors} from '../telemetry/sensorCatalog.js';
import {parseWidgetsStateJson, resetOrientationLayout, resolveWidgetConfigs} from '../widgets/widgetLayout.js';
import {WidgetRegistry} from '../widgets/widgetRegistry.js';
import {createLayoutPreview} from './layoutPreview.js';
import {createWidgetRow} from './widgetRow.js';

export function buildWidgetsPage(settings, {extensionPath, uuid, window = null}) {
    const page = new Adw.PreferencesPage({
        title: _('Widgets'),
        icon_name: 'view-grid-symbolic',
    });

    const builtInDir = GLib.build_filenamev([extensionPath, 'web', 'widgets']);
    const userDir = GLib.build_filenamev([GLib.get_user_data_dir(), uuid, 'widgets']);
    const registry = new WidgetRegistry({builtInDir, userDir, ensureUserDir: true});
    const cancellable = new Gio.Cancellable();

    let state = parseWidgetsStateJson(settings.get_string('widgets-json'));
    let sensorCatalog = {temps: [], gpus: []};
    let orientation = 'landscape';
    let widgetRows = [];
    let invalidRows = [];
    let invalidGroup = null;

    const persist = () => settings.set_string('widgets-json', JSON.stringify(state));
    const ensureEntry = id => {
        if (!state.widgets[id])
            state.widgets[id] = {};
        return state.widgets[id];
    };

    const layoutGroup = new Adw.PreferencesGroup({
        title: _('Layout & Custom Widgets'),
        description: _('Enable or disable widgets on the fly and customize separate 2D grid layouts for landscape and portrait orientations.'),
    });
    page.add(layoutGroup);

    const orientRow = new Adw.ComboRow({
        title: _('Editing Orientation'),
        model: Gtk.StringList.new([_('Landscape (24×8)'), _('Portrait (4×16)')]),
        selected: 0,
    });
    layoutGroup.add(orientRow);

    const preview = createLayoutPreview();
    const previewRow = new Adw.PreferencesRow({activatable: false, selectable: false});
    previewRow.set_child(preview.widget);
    layoutGroup.add(previewRow);

    const resetRow = new Adw.ActionRow({
        title: _('Reset Orientation Layout'),
        subtitle: _('Restore default widget positions and sizes for the selected orientation'),
    });
    const resetBtn = new Gtk.Button({label: _('Reset'), valign: Gtk.Align.CENTER});
    resetRow.add_suffix(resetBtn);
    layoutGroup.add(resetRow);

    const home = GLib.get_home_dir();
    const displayDir = userDir.startsWith(home) ? `~${userDir.slice(home.length)}` : userDir;
    const folderRow = new Adw.ActionRow({
        title: _('Custom Widgets Folder'),
        subtitle: GLib.markup_escape_text(displayDir, -1),
    });
    const openBtn = new Gtk.Button({label: _('Open Folder'), valign: Gtk.Align.CENTER});
    openBtn.connect('clicked', () => {
        GLib.mkdir_with_parents(userDir, 0o755);
        try {
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(userDir).get_uri(), null);
        } catch (e) {
            console.warn(`[${uuid}] Failed to open widgets folder: ${e.message}`);
        }
    });
    const rescanBtn = new Gtk.Button({
        icon_name: 'view-refresh-symbolic',
        valign: Gtk.Align.CENTER,
        tooltip_text: _('Rescan custom widgets'),
    });
    folderRow.add_suffix(rescanBtn);
    folderRow.add_suffix(openBtn);
    layoutGroup.add(folderRow);

    const widgetsGroup = new Adw.PreferencesGroup({
        title: _('Installed Widgets'),
        description: _('Changes apply immediately to the live dashboard.'),
    });
    page.add(widgetsGroup);

    const updatePreview = () => {
        const resolved = resolveWidgetConfigs(registry.valid, state);
        preview.setModel({orientation, widgets: resolved});
    };

    const rebuildLists = () => {
        for (const row of widgetRows)
            widgetsGroup.remove(row);
        widgetRows = [];

        const resolved = resolveWidgetConfigs(registry.valid, state);
        preview.setModel({orientation, widgets: resolved});

        for (const widget of resolved) {
            const row = createWidgetRow({
                widget,
                orientation,
                sensorCatalog,
                onToggle: (id, enabled) => {
                    ensureEntry(id).enabled = Boolean(enabled);
                    persist();
                    updatePreview();
                },
                onLayoutChange: (id, orient, rect) => {
                    ensureEntry(id)[orient] = rect;
                    persist();
                    updatePreview();
                },
                onSettingChange: (id, key, value) => {
                    const entry = ensureEntry(id);
                    if (!entry.settings)
                        entry.settings = {};
                    entry.settings[key] = value;
                    persist();
                },
            });
            widgetsGroup.add(row);
            widgetRows.push(row);
        }

        if (invalidGroup) {
            for (const row of invalidRows)
                invalidGroup.remove(row);
            invalidRows = [];
            page.remove(invalidGroup);
            invalidGroup = null;
        }
        if (registry.invalid.length > 0) {
            invalidGroup = new Adw.PreferencesGroup({
                title: _('Invalid Custom Widgets'),
                description: _('Fix the errors below in manifest.json or the widget folder to enable loading.'),
            });
            for (const item of registry.invalid) {
                const row = new Adw.ActionRow({
                    title: GLib.markup_escape_text(String(item.id ?? ''), -1),
                    subtitle: GLib.markup_escape_text(String(item.error ?? ''), -1),
                });
                row.add_prefix(new Gtk.Image({icon_name: 'dialog-warning-symbolic'}));
                invalidGroup.add(row);
                invalidRows.push(row);
            }
            page.add(invalidGroup);
        }
    };

    const loadAll = async (refresh = false) => {
        const [, catalog] = await Promise.all([
            refresh ? registry.refresh() : registry.scan(),
            discoverSensors(cancellable),
        ]);
        if (cancellable.is_cancelled())
            return;
        sensorCatalog = catalog;
        rebuildLists();
    };
    let destroyId = 0, closeId = 0;
    const cleanup = () => {
        if (destroyId && GObject.signal_handler_is_connected(page, destroyId)) page.disconnect(destroyId);
        if (closeId && window && GObject.signal_handler_is_connected(window, closeId)) window.disconnect(closeId);
        destroyId = closeId = 0;
        cancellable.cancel();
        registry.destroy();
    };
    const runLoad = (refresh = false) => loadAll(refresh).catch(e => console.warn(`[${uuid}] Failed to load widgets: ${e.message}`));

    orientRow.connect('notify::selected', () => { orientation = orientRow.selected === 1 ? 'portrait' : 'landscape'; rebuildLists(); });
    resetBtn.connect('clicked', () => { state = resetOrientationLayout(registry.valid, state, orientation); persist(); rebuildLists(); });
    rescanBtn.connect('clicked', () => runLoad(true));

    registry.startWatching(() => rebuildLists());
    destroyId = page.connect('destroy', cleanup);
    closeId = window ? window.connect('close-request', () => { cleanup(); return false; }) : 0;

    rebuildLists();
    runLoad(false);
    return page;
}
