// SPDX-License-Identifier: GPL-2.0-or-later
import {deriveDeckState} from '../../lib/app/deckState.js';
import {computeTabBarLayout} from '../../lib/app/tabBarLayout.js';
import {TabOrchestrator} from '../../lib/app/tabOrchestrator.js';
import {TabState} from '../../lib/app/tabState.js';
import {initTouch} from '../../web/touch.js';
import {assert, assertEquals, test} from '../harness.js';

function makeTabs(initial) {
    let tabs = initial;
    const changes = [];
    const state = new TabState({getTabs: () => tabs, onChange: id => changes.push(id)});
    return {state, changes, setTabs: next => { tabs = next; }};
}

test('tabState: selects known tabs and notifies once', () => {
    const {state, changes} = makeTabs([{id: 't1'}]);
    assert(state.select('t1') && state.isExternal, 'external tab selected');
    assert(!state.select('t1'), 'reselecting is a no-op');
    assertEquals(changes, ['t1'], 'single notification');
});

test('tabState: ignores unknown tabs and resets to dashboard', () => {
    const {state, changes} = makeTabs([{id: 't1'}]);
    assert(!state.select('nope'), 'unknown rejected');
    state.select('t1');
    state.reset();
    assertEquals([state.activeId, state.isExternal, changes], ['dashboard', false, ['t1', 'dashboard']], 'reset');
});

test('tabState: reconcile drops a removed active tab', () => {
    const {state, setTabs} = makeTabs([{id: 't1'}]);
    state.select('t1');
    setTabs([]);
    state.reconcile();
    assertEquals(state.activeId, 'dashboard', 'fell back to dashboard');
});

const win = monitor => ({get_monitor: () => monitor});
const target = {index: 1, isSolePrimary: false};

test('deckState: overlay and tabBar derived cleanly', () => {
    const base = {
        target,
        dashWindow: win(1),
        hasAnyWindow: true,
        kioskRunning: true,
        locked: false,
        externalTab: false,
        tabCount: 1,
    };
    assert(deriveDeckState(base).wantOverlay && deriveDeckState(base).wantTabBar, 'overlay and tabBar active');
    assert(!deriveDeckState({...base, tabCount: 0}).wantTabBar, 'no tabBar when 0 extra tabs');
    assert(!deriveDeckState({...base, externalTab: true}).wantOverlay, 'external tab disables overlay');
    assert(deriveDeckState({...base, externalTab: true}).wantTabBar, 'external tab keeps tabBar');
    assert(!deriveDeckState({...base, locked: true}).wantTabBar, 'locked session hides tabBar');
    assert(!deriveDeckState({...base, dashWindow: win(0)}).wantOverlay, 'wrong monitor disables overlay');
    assert(!deriveDeckState({...base, target: {index: 0, isSolePrimary: true}}).wantOverlay, 'sole primary disables overlay');
});

test('deckState: dashOpen reflects window or kiosk process', () => {
    const base = {target, dashWindow: null, hasAnyWindow: false, kioskRunning: false, locked: false, externalTab: false, tabCount: 0};
    assert(!deriveDeckState(base).dashOpen, 'closed');
    assert(deriveDeckState({...base, kioskRunning: true}).dashOpen, 'kiosk starting');
});

test('tabOrchestrator: Save rev bump closes and reloads active tab URL', () => {
    let tabs = [{id: 't1', label: 'Panel', url: 'https://panel.example/', rev: 1}];
    const closed = [];
    const opened = [];
    const openSet = new Set();
    const fakeWindows = {
        hasTabWindow: id => openSet.has(id),
        expectTabWindow: id => openSet.add(id),
        closeTab: id => { closed.push(id); openSet.delete(id); },
        setActiveTab: () => {},
        setFocusPaused: () => {},
    };
    const orch = new TabOrchestrator({
        readTabs: () => tabs,
        isDashOpen: () => true,
        getWindows: () => fakeWindows,
        openUrl: url => opened.push(url),
        onSync: () => {},
    });
    orch.select('t1');
    assertEquals(opened, ['https://panel.example/'], 'initial open');

    tabs = [{id: 't1', label: 'Panel', url: 'https://panel.example/', rev: 2}];
    orch.handleConfigChanged();
    assertEquals(closed, ['t1'], 'existing tab window closed');
    assertEquals(opened, ['https://panel.example/', 'https://panel.example/'], 'tab reloaded on Save rev bump');

    orch.reloadActive();
    assertEquals(closed, ['t1', 't1'], 'reloadActive closed tab');
    assertEquals(opened.length, 3, 'reloadActive reopened tab');

    orch.handleTabWindowClosed('t1');
    assertEquals(orch.activeId, 'dashboard', 'closing active external tab falls back to dashboard');
});

test('tabOrchestrator: reordering tabs preserves open windows and active tab', () => {
    let tabs = [
        {id: 't1', label: 'One', url: 'https://one.example/', rev: 1},
        {id: 't2', label: 'Two', url: 'https://two.example/', rev: 1},
    ];
    const closed = [];
    const opened = [];
    let syncs = 0;
    const openSet = new Set();
    const fakeWindows = {
        hasTabWindow: id => openSet.has(id),
        expectTabWindow: id => openSet.add(id),
        closeTab: id => { closed.push(id); openSet.delete(id); },
        setActiveTab: () => {},
        setFocusPaused: () => {},
    };
    const orch = new TabOrchestrator({
        readTabs: () => tabs,
        isDashOpen: () => true,
        getWindows: () => fakeWindows,
        openUrl: url => opened.push(url),
        onSync: () => { syncs++; },
    });
    orch.select('t1');
    const syncsBefore = syncs;
    const opensBefore = opened.length;

    tabs = [tabs[1], tabs[0]];
    orch.handleConfigChanged();
    assertEquals(orch.tabs.map(t => t.id), ['t2', 't1'], 'tab order updated');
    assertEquals(orch.activeId, 't1', 'active tab preserved');
    assertEquals(closed, [], 'no tab windows closed');
    assertEquals(opened.length, opensBefore, 'no tab windows reopened');
    assertEquals(syncs, syncsBefore + 1, 'onSync called to update tab bar');
});

test('touch: single tap clicks despite edge shrink, respects slop, and recovers stale slot', () => {
    const prevW = globalThis.innerWidth;
    const prevH = globalThis.innerHeight;
    const prevDocument = globalThis.document;
    const prevPointerEvent = globalThis.PointerEvent;
    try {
        let clicks = 0;
        const classes = new Set();
        const btn = {
            disabled: false,
            isConnected: true,
            classList: {toggle: (k, on) => (on ? classes.add(k) : classes.delete(k))},
            closest: () => btn,
            click: () => { clicks++; },
            dispatchEvent: () => true,
        };
        const outside = {closest: () => null, dispatchEvent: () => true};
        let hitOnPoint = btn;
        globalThis.innerWidth = 100;
        globalThis.innerHeight = 100;
        globalThis.document = {body: outside, elementFromPoint: () => hitOnPoint};
        globalThis.PointerEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };

        const listeners = new Map();
        const bus = {
            on: (t, fn) => { (listeners.get(t) || listeners.set(t, []).get(t)).push(fn); },
            emit: (t, m) => { for (const fn of listeners.get(t) || []) fn(m); },
        };
        initTouch(bus);

        // Edge tap: down hits button, up misses (simulating scale(.94) shrink)
        hitOnPoint = btn;
        bus.emit('touch', {t: 'touch', ph: 'down', id: 0, x: 0.5, y: 0.5, src: 'touch'});
        hitOnPoint = outside;
        bus.emit('touch', {t: 'touch', ph: 'up', id: 0, x: 0.55, y: 0.55, src: 'touch'});
        assertEquals(clicks, 1, 'single edge tap fires click once');

        // Drag past slop (36 px): no click
        hitOnPoint = btn;
        bus.emit('touch', {t: 'touch', ph: 'down', id: 0, x: 0.2, y: 0.2, src: 'touch'});
        bus.emit('touch', {t: 'touch', ph: 'up', id: 0, x: 0.7, y: 0.2, src: 'touch'});
        assertEquals(clicks, 1, 'drag past slop does not click');

        // Stale down without up: next down+up recovers and clicks immediately
        bus.emit('touch', {t: 'touch', ph: 'down', id: 0, x: 0.5, y: 0.5, src: 'touch'});
        bus.emit('touch', {t: 'touch', ph: 'down', id: 0, x: 0.5, y: 0.5, src: 'touch'});
        bus.emit('touch', {t: 'touch', ph: 'up', id: 0, x: 0.5, y: 0.5, src: 'touch'});
        assertEquals(clicks, 2, 'stale slot recovers and clicks on first tap');
    } finally {
        globalThis.innerWidth = prevW;
        globalThis.innerHeight = prevH;
        globalThis.document = prevDocument;
        globalThis.PointerEvent = prevPointerEvent;
    }
});

test('tabBarLayout: places tab bar at top in portrait and on left in landscape', () => {
    const portrait = computeTabBarLayout({x: 3440, y: 0, width: 540, height: 1920});
    assertEquals(portrait.vertical, false, 'portrait uses horizontal top bar');
    assertEquals(portrait.bar, {x: 3440, y: 0, width: 540, height: 44}, 'portrait bar geometry');
    assertEquals(portrait.content, {x: 3440, y: 44, width: 540, height: 1876}, 'portrait content geometry');

    const landscape = computeTabBarLayout({x: 0, y: 1440, width: 1920, height: 540});
    assertEquals(landscape.vertical, true, 'landscape uses vertical left bar');
    assertEquals(landscape.bar, {x: 0, y: 1440, width: 44, height: 540}, 'landscape bar geometry');
    assertEquals(landscape.content, {x: 44, y: 1440, width: 1876, height: 540}, 'landscape content geometry');
});
