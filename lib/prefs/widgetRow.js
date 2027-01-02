// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const esc = s => GLib.markup_escape_text(String(s ?? ''), -1);

function createFullTextListFactory(row) {
    const factory = new Gtk.SignalListItemFactory();
    const handlers = new Map();
    factory.connect('setup', (_f, item) => {
        const box = new Gtk.Box({spacing: 8, margin_top: 4, margin_bottom: 4});
        box.append(new Gtk.Label({xalign: 0, hexpand: true, ellipsize: Pango.EllipsizeMode.NONE}));
        box.append(new Gtk.Image({icon_name: 'object-select-symbolic'}));
        item.child = box;
    });
    factory.connect('bind', (_f, item) => {
        const label = item.child.get_first_child();
        const check = item.child.get_last_child();
        label.label = item.item?.string ?? '';
        const sync = () => { check.opacity = row.selected_item === item.item ? 1 : 0; };
        sync();
        handlers.set(item, row.connect('notify::selected-item', sync));
    });
    factory.connect('unbind', (_f, item) => {
        const id = handlers.get(item);
        if (id === undefined) return;
        row.disconnect(id);
        handlers.delete(item);
    });
    return factory;
}

function buildComboRow({title, subtitle, opts, currentValue, useSubtitle, onChange}) {
    const selected = Math.max(0, opts.findIndex(o => o.value === currentValue));
    const props = {title, use_subtitle: Boolean(useSubtitle)};
    if (!useSubtitle && subtitle)
        props.subtitle = subtitle;
    const row = new Adw.ComboRow(props);
    row.model = Gtk.StringList.new(opts.map(o => o.label));
    row.selected = selected;
    row.list_factory = createFullTextListFactory(row);
    row.connect('notify::selected', () => opts[row.selected] && onChange(opts[row.selected].value));
    return row;
}

function buildSettingRow(schema, currentValue, onChange, sensorCatalog) {
    const title = esc(schema.label);
    const subtitle = esc(schema.description || '');

    if (schema.type === 'boolean') {
        const row = new Adw.SwitchRow({title, subtitle, active: Boolean(currentValue)});
        row.connect('notify::active', () => onChange(schema.key, row.active));
        return row;
    }
    if (schema.type === 'number') {
        const step = schema.step || 1;
        const adjustment = new Gtk.Adjustment({
            lower: schema.min, upper: schema.max, step_increment: step, page_increment: step * 10, value: Number(currentValue),
        });
        const row = new Adw.SpinRow({title, subtitle, digits: schema.digits || 0, adjustment});
        row.connect('notify::value', () => onChange(schema.key, row.value));
        return row;
    }
    if (schema.type === 'password') {
        const row = new Adw.PasswordEntryRow({title, text: String(currentValue ?? '')});
        if (schema.maxLength) row.max_length = schema.maxLength;
        row.connect('changed', () => onChange(schema.key, row.text));
        return row;
    }
    if (schema.type === 'string') {
        const row = new Adw.EntryRow({title, text: String(currentValue ?? '')});
        if (schema.maxLength) row.max_length = schema.maxLength;
        row.connect('changed', () => onChange(schema.key, row.text));
        return row;
    }
    const onVal = value => onChange(schema.key, value);
    if (schema.type === 'select')
        return buildComboRow({title, subtitle, opts: schema.options, currentValue, useSubtitle: false, onChange: onVal});
    if (schema.type === 'sensor') {
        const list = schema.kind === 'gpu' ? (sensorCatalog?.gpus || []) : (sensorCatalog?.temps || []);
        const opts = [{value: 'auto', label: _('Auto')}, {value: 'off', label: _('Hidden')}, ...list.map(i => ({value: i.id, label: i.label}))];
        if (currentValue && !opts.some(o => o.value === currentValue))
            opts.push({value: currentValue, label: `${currentValue} (${_('unavailable — using Auto')})`});
        return buildComboRow({title, subtitle, opts, currentValue: currentValue || 'auto', useSubtitle: true, onChange: onVal});
    }
    return null;
}

export function createWidgetPlaceholderRow() {
    const row = new Adw.PreferencesRow({activatable: false, selectable: false});
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 6, halign: Gtk.Align.CENTER,
        margin_top: 22, margin_bottom: 22, margin_start: 16, margin_end: 16,
    });
    box.append(new Gtk.Image({icon_name: 'view-grid-symbolic', pixel_size: 28, opacity: 0.5}));
    box.append(new Gtk.Label({label: _('Select a widget to see its settings'), css_classes: ['heading']}));
    box.append(new Gtk.Label({
        label: _('Click any widget in the preview above, or drag widgets between the dashboard and the disabled tray.'),
        css_classes: ['dim-label'], wrap: true, justify: Gtk.Justification.CENTER,
    }));
    row.set_child(box);
    return row;
}

export function createWidgetDetailRows({widget, sensorCatalog = null, onToggle, onSettingChange}) {
    const rows = [];
    let syncing = false;

    const enabledSubtitle = on => (on ? _('Shown on dashboard') : _('Disabled — drag into dashboard to enable'));
    const enableRow = new Adw.SwitchRow({
        title: esc(_('Enabled')),
        subtitle: esc(enabledSubtitle(Boolean(widget.enabled))),
        active: Boolean(widget.enabled),
    });
    enableRow.connect('notify::active', () => {
        if (syncing) return;
        enableRow.subtitle = esc(enabledSubtitle(enableRow.active));
        onToggle(widget.id, enableRow.active);
    });
    rows.push(enableRow);

    for (const schema of widget.settingsSchema || []) {
        const sRow = buildSettingRow(schema, widget.settings[schema.key], (key, value) => onSettingChange(widget.id, key, value), sensorCatalog);
        if (sRow) rows.push(sRow);
    }
    if (widget.permissions?.connect?.length) {
        rows.push(new Adw.ActionRow({
            title: esc(_('Local Network Access')),
            subtitle: esc(widget.permissions.connect.join(', ')),
        }));
    }

    return {
        id: widget.id,
        rows,
        syncEnabled(enabled) {
            syncing = true;
            enableRow.active = Boolean(enabled);
            enableRow.subtitle = esc(enabledSubtitle(Boolean(enabled)));
            syncing = false;
        },
    };
}
