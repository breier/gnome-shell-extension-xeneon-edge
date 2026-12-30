// SPDX-License-Identifier: GPL-2.0-or-later
import {listActiveMonitors, matchTargetMonitor} from '../../lib/display/monitorFinder.js';
import {EDGE_PORTRAIT, PRIMARY, fakeDisplay, fakeMonitorManager} from '../fixtures.js';
import {assert, assertEquals, test} from '../harness.js';

const both = [PRIMARY, EDGE_PORTRAIT];
const monitors = () => listActiveMonitors(fakeDisplay(both), fakeMonitorManager(both));

test('monitorFinder: derives physical size from fractional scale and rotation', () => {
    const edge = monitors()[1];
    assertEquals([edge.physW, edge.physH], [720, 2560], 'physical pixels');
});

test('monitorFinder: matches by EDID product with combined label', () => {
    const found = matchTargetMonitor(monitors(), {matchText: 'XENEON EDGE'});
    assertEquals([found.index, found.label], [1, 'Cyrix Corporation 15" (XENEON EDGE)'], 'edge matched');
});

test('monitorFinder: matches by GNOME display name and supports separators', () => {
    assertEquals(matchTargetMonitor(monitors(), {matchText: 'Cyrix Corporation'}).index, 1, 'display name');
    assertEquals(matchTargetMonitor(monitors(), {matchText: 'nothing | xeneon'}).index, 1, 'pipe separated');
});

test('monitorFinder: falls back to rotated resolution and keeps EDID', () => {
    const found = matchTargetMonitor(monitors(), {matchText: 'NONEXISTENT', width: 2560, height: 720});
    assertEquals([found.index, found.edid[0]], [1, 'CRX'], 'portrait fallback');
});

test('monitorFinder: never selects the primary by resolution', () => {
    const only = listActiveMonitors(fakeDisplay([PRIMARY]), fakeMonitorManager([PRIMARY]));
    assertEquals(matchTargetMonitor(only, {matchText: '', width: 3440, height: 1440}).index, -1, 'primary skipped');
});

test('monitorFinder: flags an explicit match on the only monitor', () => {
    const only = listActiveMonitors(fakeDisplay([PRIMARY]), fakeMonitorManager([PRIMARY]));
    assert(matchTargetMonitor(only, {matchText: 'PRIMARY DISPLAY'}).isSolePrimary, 'sole primary flagged');
});

test('monitorFinder: handles no monitors', () => {
    assertEquals(matchTargetMonitor([], {matchText: 'x'}).index, -1, 'no monitors');
});
