// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {clampRect} from '../widgets/widgetLayout.js';
import {GRID_SPEC} from '../widgets/widgetManifest.js';

const esc = s => GLib.markup_escape_text(String(s ?? ''), -1);

function makeSpinButton(lower, upper, value) {
    return new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({lower, upper, step_increment: 1, page_increment: 1, value}),
        valign: Gtk.Align.CENTER,
        numeric: true,
        width_chars: 2,
    });
}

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
        const sync = () => {
            check.opacity = row.selected_item === item.item ? 1 : 0;
        };
        sync();
        handlers.set(item, row.connect('notify::selected-item', sync));
    });
    factory.connect('unbind', (_f, item) => {
        const id = handlers.get(item);
        if (id === undefined)
            return;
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

function makePairRow(title, subtitle, aLabel, aSpin, bLabel, bSpin) {
    const row = new Adw.ActionRow({title: esc(title), subtitle: esc(subtitle)});
    const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    box.append(new Gtk.Label({label: aLabel, css_classes: ['dim-label']}));
    box.append(aSpin);
    box.append(new Gtk.Label({label: bLabel, css_classes: ['dim-label']}));
    box.append(bSpin);
    row.add_suffix(box);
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
        if (schema.maxLength)
            row.max_length = schema.maxLength;
        row.connect('changed', () => onChange(schema.key, row.text));
        return row;
    }
    if (schema.type === 'string') {
        const row = new Adw.EntryRow({title, text: String(currentValue ?? '')});
        if (schema.maxLength)
            row.max_length = schema.maxLength;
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

export function createWidgetRow({widget, orientation, sensorCatalog = null, onToggle, onLayoutChange, onSettingChange}) {
    const spec = GRID_SPEC[orientation];
    const rect = widget[orientation];
    const originLabel = widget.source === 'builtin' ? _('Built-in') : _('Custom');
    const formatSubtitle = r => `${originLabel} v${widget.version} · ${_('Col')} ${r.x + 1}, ${_('Row')} ${r.y + 1} · ${r.w}×${r.h}`;

    const expander = new Adw.ExpanderRow({title: esc(widget.name), subtitle: esc(formatSubtitle(rect))});
    const toggle = new Gtk.Switch({active: Boolean(widget.enabled), valign: Gtk.Align.CENTER, tooltip_text: _('Enable or disable widget')});
    toggle.connect('state-set', (_sw, state) => {
        onToggle(widget.id, state);
        return false;
    });
    expander.add_suffix(toggle);

    const maxCols = spec.maxCols ?? spec.cols;
    const minW = Math.min(spec.cols, Math.max(1, widget.minSize?.w || 1));
    const minH = Math.min(spec.maxRows, Math.max(1, widget.minSize?.h || 1));
    const colSpin = makeSpinButton(1, maxCols, rect.x + 1);
    const rowSpin = makeSpinButton(1, spec.maxRows, rect.y + 1);
    const widthSpin = makeSpinButton(minW, spec.cols, rect.w);
    const heightSpin = makeSpinButton(minH, spec.maxRows, rect.h);

    let syncing = false;
    const emitRect = () => {
        if (syncing)
            return;
        const next = clampRect({
            x: colSpin.get_value_as_int() - 1, y: rowSpin.get_value_as_int() - 1,
            w: widthSpin.get_value_as_int(), h: heightSpin.get_value_as_int(),
        }, orientation, widget.minSize);
        syncing = true;
        colSpin.set_value(next.x + 1);
        rowSpin.set_value(next.y + 1);
        widthSpin.set_value(next.w);
        heightSpin.set_value(next.h);
        syncing = false;
        expander.subtitle = esc(formatSubtitle(next));
        onLayoutChange(widget.id, orientation, next);
    };

    for (const spin of [colSpin, rowSpin, widthSpin, heightSpin])
        spin.connect('value-changed', emitRect);

    const isPortrait = orientation === 'portrait';
    expander.add_row(makePairRow(isPortrait ? _('Portrait Position') : _('Landscape Position'), _('Starting column and row (1-based)'), _('Col'), colSpin, _('Row'), rowSpin));
    expander.add_row(makePairRow(isPortrait ? _('Portrait Size') : _('Landscape Size'), _('Column span and row span'), _('W'), widthSpin, _('H'), heightSpin));

    for (const schema of widget.settingsSchema || []) {
        const sRow = buildSettingRow(schema, widget.settings[schema.key], (key, value) => onSettingChange(widget.id, key, value), sensorCatalog);
        if (sRow)
            expander.add_row(sRow);
    }

    if (widget.permissions?.connect?.length) {
        expander.add_row(new Adw.ActionRow({
            title: esc(_('Local Network Access')),
            subtitle: esc(widget.permissions.connect.join(', ')),
        }));
    }

    return expander;
}
