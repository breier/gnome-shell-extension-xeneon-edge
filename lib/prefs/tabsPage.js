// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {MAX_LABEL_LENGTH, MAX_TABS, defaultTabLabel, isValidTabUrl, moveTab, parseTabsJson} from '../config/tabs.js';

const esc = s => GLib.markup_escape_text(String(s ?? ''), -1);

export function buildTabsPage(settings) {
    const page = new Adw.PreferencesPage({title: _('Tabs'), icon_name: 'view-dual-symbolic'});
    const listGroup = new Adw.PreferencesGroup({
        title: _('Extra Tabs'),
        description: _(
            'Add web pages as top-level tabs next to the built-in dashboard. Click Save on a tab to load or reload its URL. ' +
            'While an extra tab is active, touching the display interacts with the page normally.'
        ),
    });
    page.add(listGroup);

    let items = parseTabsJson(settings.get_string('tabs-json')).map(t => ({...t, draft: false}));
    const expandedIds = new Set();
    let rows = [];

    const persistSaved = () => {
        const saved = items
            .filter(t => !t.draft && isValidTabUrl(t.url))
            .slice(0, MAX_TABS)
            .map(({id, label, url, rev}) => ({id, label, url, rev}));
        settings.set_string('tabs-json', JSON.stringify(saved));
    };

    const rebuild = () => {
        for (const row of rows)
            listGroup.remove(row);
        rows = [];
        items.forEach((tab, idx) => {
            const row = createTabRow({
                tab,
                canMoveUp: idx > 0,
                canMoveDown: idx < items.length - 1,
                expanded: expandedIds.has(tab.id),
                onExpandedChange: expanded => (expanded ? expandedIds.add(tab.id) : expandedIds.delete(tab.id)),
                onMove: delta => {
                    items = moveTab(items, idx, delta);
                    persistSaved();
                    rebuild();
                },
                onSave: ({label, url}) => {
                    items[idx] = {
                        id: tab.id,
                        label,
                        url,
                        rev: (tab.rev || 0) + 1,
                        draft: false,
                    };
                    persistSaved();
                },
                onDelete: () => {
                    const removed = items[idx];
                    if (removed)
                        expandedIds.delete(removed.id);
                    items.splice(idx, 1);
                    if (!removed?.draft)
                        persistSaved();
                    rebuild();
                },
            });
            listGroup.add(row);
            rows.push(row);
        });
    };

    const actions = new Adw.PreferencesGroup();
    page.add(actions);
    const addRow = new Adw.ActionRow({title: _('Add Tab')});
    const addBtn = new Gtk.Button({label: _('Add'), valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
    addBtn.connect('clicked', () => {
        if (items.length >= MAX_TABS)
            return;
        const id = `tab_${Date.now().toString(36)}`;
        expandedIds.add(id);
        items.push({
            id,
            label: '',
            url: '',
            rev: 0,
            draft: true,
        });
        rebuild();
    });
    addRow.add_suffix(addBtn);
    actions.add(addRow);

    rebuild();
    return page;
}

function createTabRow({tab, canMoveUp, canMoveDown, expanded, onExpandedChange, onMove, onSave, onDelete}) {
    const expander = new Adw.ExpanderRow({
        title: esc(tab.label || _('New Tab')),
        subtitle: esc(tab.url || _('Unsaved — enter URL and click Save')),
        expanded: Boolean(expanded),
    });
    expander.connect('notify::expanded', () => onExpandedChange(expander.expanded));

    const labelEntry = new Adw.EntryRow({title: _('Label'), text: tab.label});
    const urlEntry = new Adw.EntryRow({title: _('URL (http or https)'), text: tab.url});
    labelEntry.connect('changed', () => {
        if (tab.draft)
            tab.label = labelEntry.text;
    });
    urlEntry.connect('changed', () => {
        urlEntry.remove_css_class('error');
        if (tab.draft)
            tab.url = urlEntry.text;
    });

    const saveRow = new Adw.ActionRow({
        title: _('Load / Reload Tab'),
        subtitle: _('Saves this tab and loads or reloads its page'),
    });
    const saveBtn = new Gtk.Button({
        label: _('Save'),
        valign: Gtk.Align.CENTER,
        css_classes: ['suggested-action'],
    });

    const commitSave = () => {
        const url = urlEntry.text.trim();
        if (!isValidTabUrl(url)) {
            urlEntry.add_css_class('error');
            return;
        }
        urlEntry.remove_css_class('error');
        const label = labelEntry.text.trim().slice(0, MAX_LABEL_LENGTH) || defaultTabLabel(url, tab.id);
        labelEntry.text = label;
        expander.title = esc(label);
        expander.subtitle = esc(url);
        onSave({label, url});
    };

    saveBtn.connect('clicked', commitSave);
    urlEntry.connect('entry-activated', commitSave);
    saveRow.add_suffix(saveBtn);

    expander.add_row(labelEntry);
    expander.add_row(urlEntry);
    expander.add_row(saveRow);

    const upBtn = new Gtk.Button({
        icon_name: 'go-up-symbolic',
        sensitive: Boolean(canMoveUp),
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
        tooltip_text: _('Move tab up'),
    });
    upBtn.connect('clicked', () => onMove(-1));
    expander.add_suffix(upBtn);

    const downBtn = new Gtk.Button({
        icon_name: 'go-down-symbolic',
        sensitive: Boolean(canMoveDown),
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
        tooltip_text: _('Move tab down'),
    });
    downBtn.connect('clicked', () => onMove(1));
    expander.add_suffix(downBtn);

    const delBtn = new Gtk.Button({
        icon_name: 'user-trash-symbolic',
        valign: Gtk.Align.CENTER,
        css_classes: ['flat', 'destructive-action'],
        tooltip_text: _('Remove tab'),
    });
    delBtn.connect('clicked', onDelete);
    expander.add_suffix(delBtn);
    return expander;
}
