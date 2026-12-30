// SPDX-License-Identifier: GPL-2.0-or-later
import {defaultTabLabel, diffTabs, isValidTabUrl, moveTab, parseTabsJson} from '../../lib/config/tabs.js';
import {assert, assertEquals, test} from '../harness.js';

test('tabs: parses valid tabs, preserves rev, and defaults label to host', () => {
    const raw = '[{"id":"a","label":"Main","url":"http://10.0.0.2:8123/","rev":3},{"id":"b","url":"https://panel.example.org/dash"}]';
    assertEquals(parseTabsJson(raw), [
        {id: 'a', label: 'Main', url: 'http://10.0.0.2:8123/', rev: 3},
        {id: 'b', label: 'panel.example.org', url: 'https://panel.example.org/dash', rev: 1},
    ], 'valid tabs parsed');
});

test('tabs: rejects non-http urls, bad ids, duplicates and reserved id', () => {
    const raw = JSON.stringify([
        {id: 'a', url: 'javascript:alert(1)'},
        {id: 'b c', url: 'http://ok.dev'},
        {id: 'dashboard', url: 'http://ok.dev'},
        {id: 'd', url: 'http://ok.dev'},
        {id: 'd', url: 'http://dup.dev'},
        {id: 'e', url: 'http://a.dev/"onload'},
        {id: 'f', url: ''},
    ]);
    assertEquals(parseTabsJson(raw).map(t => t.id), ['d'], 'only valid tab survives');
});

test('tabs: tolerates malformed input and enforces limits', () => {
    assertEquals(parseTabsJson('not json'), [], 'garbage');
    assertEquals(parseTabsJson('{}'), [], 'non-array');
    assertEquals(parseTabsJson(42), [], 'non-string');
    assertEquals(parseTabsJson(`[${' '.repeat(9000)}]`), [], 'oversized payload');
    const many = Array.from({length: 20}, (_v, i) => ({id: `t${i}`, url: 'http://a.dev'}));
    assertEquals(parseTabsJson(JSON.stringify(many)).length, 8, 'tab count capped');
});

test('tabs: validates urls and derives host labels', () => {
    assert(isValidTabUrl('https://sub.example.ie/path'), 'https ok');
    assert(!isValidTabUrl(''), 'empty rejected');
    assert(!isValidTabUrl('ftp://x'), 'ftp rejected');
    assert(!isValidTabUrl(`http://${'a'.repeat(600)}`), 'overlong rejected');
    assertEquals(defaultTabLabel('https://sub.example.ie:8443/app', 't1'), 'sub.example.ie', 'host extracted');
});

test('tabs: diffTabs detects removed tabs and Save reloads via rev or url change', () => {
    const prev = [
        {id: 'a', label: 'A', url: 'https://a.example', rev: 1},
        {id: 'b', label: 'B', url: 'https://b.example', rev: 2},
    ];
    const next = [
        {id: 'a', label: 'A', url: 'https://a.example', rev: 2},
        {id: 'c', label: 'C', url: 'https://c.example', rev: 1},
    ];
    const diff = diffTabs(prev, next);
    assertEquals(diff.removedIds, ['b'], 'b removed');
    assertEquals(diff.reloadTabs.map(t => t.id), ['a', 'c'], 'rev bump on a and new c both reload');
});

test('tabs: moveTab reorders without mutating and triggers no reloads', () => {
    const original = [
        {id: 'a', label: 'A', url: 'https://a.example', rev: 1},
        {id: 'b', label: 'B', url: 'https://b.example', rev: 1},
        {id: 'c', label: 'C', url: 'https://c.example', rev: 1},
    ];
    const movedUp = moveTab(original, 2, -1);
    assertEquals(movedUp.map(t => t.id), ['a', 'c', 'b'], 'moved up');
    assertEquals(original.map(t => t.id), ['a', 'b', 'c'], 'input not mutated');

    const movedDown = moveTab(movedUp, 0, 1);
    assertEquals(movedDown.map(t => t.id), ['c', 'a', 'b'], 'moved down');

    assertEquals(moveTab(original, 0, -1).map(t => t.id), ['a', 'b', 'c'], 'top boundary no-op');
    assertEquals(moveTab(original, 2, 1).map(t => t.id), ['a', 'b', 'c'], 'bottom boundary no-op');
    assertEquals(moveTab(original, 1, 0).map(t => t.id), ['a', 'b', 'c'], 'zero delta no-op');

    assertEquals(diffTabs(original, movedDown), {removedIds: [], reloadTabs: []}, 'reordering causes no close or reload');
});
