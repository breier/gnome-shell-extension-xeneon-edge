// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {discoverSensors} from '../telemetry/sensorCatalog.js';
import {packWidgets, parseWidgetsStateJson, resetOrientationLayout, resolveWidgetConfigs} from '../widgets/widgetLayout.js';
import {WidgetRegistry} from '../widgets/widgetRegistry.js';
import {createLayoutPreview} from './layoutPreview.js';
import {createWidgetDetailRows, createWidgetPlaceholderRow} from './widgetRow.js';

const esc = s => GLib.markup_escape_text(String(s ?? ''), -1);
const hasOrientKey = settings => Boolean(settings.settings_schema?.has_key('prefs-orientation'));

export function buildWidgetsPage(settings, {extensionPath, uuid, window = null}) {
    const page = new Adw.PreferencesPage({title: _('Widgets'), icon_name: 'view-grid-symbolic'});
    const builtInDir = GLib.build_filenamev([extensionPath, 'web', 'widgets']);
    const userDir = GLib.build_filenamev([GLib.get_user_data_dir(), uuid, 'widgets']);
    const registry = new WidgetRegistry({builtInDir, userDir, ensureUserDir: true});
    const cancellable = new Gio.Cancellable();

    let state = parseWidgetsStateJson(settings.get_string('widgets-json'));
    let sensorCatalog = {temps: [], gpus: []};
    const savedOrient = hasOrientKey(settings) ? settings.get_string('prefs-orientation') : 'landscape';
    let orientation = savedOrient === 'portrait' ? 'portrait' : 'landscape';
    let selectedId = null, activeDetail = null, detailRows = [], invalidRows = [], invalidGroup = null;

    const persist = () => settings.set_string('widgets-json', JSON.stringify(state));
    const ensureEntry = id => (state.widgets[id] ||= {});

    const layoutGroup = new Adw.PreferencesGroup({
        title: _('Layout & Custom Widgets'),
        description: _('Click a widget for settings, drag edges or corners to resize, drag to rearrange, or drag between the dashboard and disabled tray.'),
    });
    page.add(layoutGroup);
    const orientRow = new Adw.ComboRow({
        title: _('Editing Orientation'),
        model: Gtk.StringList.new([_('Landscape (24×8)'), _('Portrait (4×16)')]),
        selected: orientation === 'portrait' ? 1 : 0,
    });
    layoutGroup.add(orientRow);

    const formatDesc = w => {
        const originLabel = w.source === 'builtin' ? _('Built-in') : _('Custom');
        const rect = w[orientation];
        return esc(`${originLabel} v${w.version} · ${rect.w}×${rect.h}${w.description ? ` · ${w.description}` : ''}`);
    };
    const syncDetail = resolved => {
        if (!activeDetail) return;
        const w = resolved.find(item => item.id === activeDetail.id);
        if (!w) return;
        detailsGroup.description = formatDesc(w);
        activeDetail.syncEnabled(w.enabled);
    };
    const applyRectMap = (orient, rectMap) => {
        for (const [id, rect] of rectMap)
            ensureEntry(id)[orient] = rect;
        persist();
        const resolved = resolveWidgetConfigs(registry.valid, state);
        preview.setModel({orientation, widgets: resolved});
        syncDetail(resolved);
    };
    const clearDetails = () => {
        for (const r of detailRows) detailsGroup.remove(r);
        detailRows = [];
        activeDetail = null;
    };

    const preview = createLayoutPreview({
        onSelect: id => {
            if (selectedId === id) return;
            selectedId = id;
            preview.setSelected(id);
            rebuildDetails(resolveWidgetConfigs(registry.valid, state));
        },
        onReorder: applyRectMap,
        onEnableDrop: (id, orient, rectMap) => { ensureEntry(id).enabled = true; applyRectMap(orient, rectMap); },
        onDisableDrop: (id, orient, rectMap) => { ensureEntry(id).enabled = false; applyRectMap(orient, rectMap); },
    });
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
    const folderRow = new Adw.ActionRow({title: _('Custom Widgets Folder'), subtitle: esc(displayDir)});
    const openBtn = new Gtk.Button({label: _('Open Folder'), valign: Gtk.Align.CENTER});
    openBtn.connect('clicked', () => {
        GLib.mkdir_with_parents(userDir, 0o755);
        try { Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(userDir).get_uri(), null); }
        catch (e) { console.warn(`[${uuid}] Failed to open widgets folder: ${e.message}`); }
    });
    const rescanBtn = new Gtk.Button({icon_name: 'view-refresh-symbolic', valign: Gtk.Align.CENTER, tooltip_text: _('Rescan custom widgets')});
    folderRow.add_suffix(rescanBtn);
    folderRow.add_suffix(openBtn);
    layoutGroup.add(folderRow);

    const detailsGroup = new Adw.PreferencesGroup({title: _('Widget Settings')});
    page.add(detailsGroup);

    const rebuildDetails = resolved => {
        clearDetails();
        const widget = selectedId ? resolved.find(w => w.id === selectedId) : null;
        if (!widget) {
            if (selectedId) { selectedId = null; preview.setSelected(null); }
            detailsGroup.title = esc(_('Widget Settings'));
            detailsGroup.description = '';
            const row = createWidgetPlaceholderRow();
            detailsGroup.add(row);
            detailRows.push(row);
            return;
        }
        detailsGroup.title = esc(widget.name);
        detailsGroup.description = formatDesc(widget);
        const detail = createWidgetDetailRows({
            widget, sensorCatalog,
            onToggle: (id, enabled) => {
                ensureEntry(id).enabled = Boolean(enabled);
                const next = resolveWidgetConfigs(registry.valid, state);
                const active = next.filter(w => w.enabled);
                applyRectMap(orientation, packWidgets(active.map(w => ({id: w.id, rect: w[orientation], minSize: w.minSize})), orientation));
            },
            onSettingChange: (id, key, value) => {
                const entry = ensureEntry(id);
                entry.settings ||= {};
                entry.settings[key] = value;
                persist();
            },
        });
        for (const r of detail.rows) { detailsGroup.add(r); detailRows.push(r); }
        activeDetail = detail;
    };

    const rebuildAll = () => {
        const resolved = resolveWidgetConfigs(registry.valid, state);
        preview.setModel({orientation, widgets: resolved});
        preview.setSelected(selectedId);
        rebuildDetails(resolved);
        if (invalidGroup) {
            for (const row of invalidRows) invalidGroup.remove(row);
            invalidRows = []; page.remove(invalidGroup); invalidGroup = null;
        }
        if (registry.invalid.length > 0) {
            invalidGroup = new Adw.PreferencesGroup({
                title: _('Invalid Custom Widgets'),
                description: _('Fix the errors below in manifest.json or the widget folder to enable loading.'),
            });
            for (const item of registry.invalid) {
                const row = new Adw.ActionRow({title: esc(item.id), subtitle: esc(item.error)});
                row.add_prefix(new Gtk.Image({icon_name: 'dialog-warning-symbolic'}));
                invalidGroup.add(row); invalidRows.push(row);
            }
            page.add(invalidGroup);
        }
    };

    const loadAll = async (refresh = false) => {
        const [, catalog] = await Promise.all([refresh ? registry.refresh() : registry.scan(), discoverSensors(cancellable)]);
        if (cancellable.is_cancelled()) return;
        sensorCatalog = catalog; rebuildAll();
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

    orientRow.connect('notify::selected', () => {
        orientation = orientRow.selected === 1 ? 'portrait' : 'landscape';
        if (hasOrientKey(settings)) settings.set_string('prefs-orientation', orientation);
        rebuildAll();
    });
    resetBtn.connect('clicked', () => { state = resetOrientationLayout(registry.valid, state, orientation); persist(); rebuildAll(); });
    rescanBtn.connect('clicked', () => runLoad(true));

    registry.startWatching(() => rebuildAll());
    destroyId = page.connect('destroy', cleanup);
    closeId = window ? window.connect('close-request', () => { cleanup(); return false; }) : 0;
    rebuildAll();
    runLoad(false);
    return page;
}
