// SPDX-License-Identifier: GPL-2.0-or-later
import {deriveDeckState} from '../../lib/app/deckState.js';
import {computeTabBarLayout} from '../../lib/app/tabBarLayout.js';
import {TabOrchestrator} from '../../lib/app/tabOrchestrator.js';
import {TabState} from '../../lib/app/tabState.js';
import {computeGridStep, computeJumpTarget, computeSnapTarget} from '../../web/gridScroll.js';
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

test('tabOrchestrator: openTransientTab creates, reloads, and cleans up transient YouTube tab', () => {
    const opened = [];
    const closed = [];
    const openSet = new Set();
    let syncs = 0;
    const fakeWindows = {
        hasTabWindow: id => openSet.has(id),
        expectTabWindow: id => openSet.add(id),
        closeTab: id => { closed.push(id); openSet.delete(id); },
        setActiveTab: () => {},
        setFocusPaused: () => {},
    };
    const orch = new TabOrchestrator({
        readTabs: () => [],
        isDashOpen: () => true,
        getWindows: () => fakeWindows,
        openUrl: url => opened.push(url),
        onSync: () => { syncs++; },
    });

    assert(orch.openTransientTab({id: 'youtube', label: 'YouTube', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk'}), 'first open accepted');
    assertEquals(orch.activeId, 'youtube', 'youtube tab activated');
    assertEquals(orch.tabs.map(t => t.id), ['youtube'], 'transient tab exposed in bar');

    assert(orch.openTransientTab({id: 'youtube', label: 'YouTube', url: 'https://www.youtube.com/watch?v=4xDzrJKXOOY'}), 'second open replaces URL');
    assertEquals(closed, ['youtube'], 'previous youtube window closed');
    assertEquals(opened.length, 2, 'new URL opened');

    const syncsBefore = syncs;
    orch.handleTabWindowClosed('youtube');
    assertEquals(orch.activeId, 'dashboard', 'closing youtube falls back to dashboard');
    assertEquals(orch.tabs, [], 'transient tab removed on close');
    assert(syncs > syncsBefore, 'onSync called on transient close');

    orch.openTransientTab({id: 'youtube', label: 'YouTube', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk'});
    assertEquals(orch.openTransientTab({id: 'bad|id', label: 'Bad', url: 'https://example.com/'}), false, 'rejects invalid transient tab ID');
    assertEquals(orch.openTransientTab({id: 'dashboard', label: 'Dash', url: 'https://example.com/'}), false, 'rejects reserved dashboard ID');
    for (let i = 1; i <= 7; i++)
        assert(orch.openTransientTab({id: `t${i}`, label: `T${i}`, url: `https://example.com/${i}`}), `transient tab ${i} accepted up to MAX_TABS`);
    assertEquals(orch.openTransientTab({id: 't8', label: 'T8', url: 'https://example.com/8'}), false, 'rejects transient tab beyond MAX_TABS');
    orch.reset();
    assertEquals(orch.tabs, [], 'transient tabs cleared on reset');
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

test('gridScroll: computes grid cell step and snaps swipes with flick momentum', () => {
    const step = computeGridStep({clientSize: 1000, pad: 10, gap: 10, visibleCells: 24});
    const expected = (1000 - 20 - 230) / 24 + 10;
    assert(Math.abs(step - expected) < 0.001, 'step equals col width + gap');
    assertEquals(computeGridStep({clientSize: 0, pad: 10, gap: 10, visibleCells: 24}), 0, 'invalid size returns 0');

    assertEquals(computeSnapTarget({startScroll: 0, currentScroll: 0, velocity: 0, step: 50, maxScroll: 200}), 0, 'stays at 0');
    assertEquals(computeSnapTarget({startScroll: 0, currentScroll: 26, velocity: 0, step: 50, maxScroll: 200}), 50, 'rounds to nearest cell');
    assertEquals(computeSnapTarget({startScroll: 0, currentScroll: 24, velocity: 0, step: 50, maxScroll: 200}), 50, 'short swipe nudges forward 1 cell');
    assertEquals(computeSnapTarget({startScroll: 100, currentScroll: 76, velocity: 0, step: 50, maxScroll: 200}), 50, 'short swipe nudges back 1 cell');
    assertEquals(computeSnapTarget({startScroll: 0, currentScroll: 40, velocity: -1.5, step: 50, maxScroll: 200}), 200, 'flick clamped to maxScroll');
    assertEquals(computeSnapTarget({startScroll: 0, currentScroll: 10, velocity: 2.0, step: 50, maxScroll: 200}), 0, 'negative flick clamped to 0');

    assertEquals(computeJumpTarget({currentScroll: 0, direction: 1, step: 50, maxScroll: 600, jumpCells: 8}), 400, 'jumps forward 8 cells');
    assertEquals(computeJumpTarget({currentScroll: 400, direction: 1, step: 50, maxScroll: 600, jumpCells: 8}), 600, 'forward jump clamped to maxScroll');
    assertEquals(computeJumpTarget({currentScroll: 500, direction: -1, step: 50, maxScroll: 600, jumpCells: 8}), 100, 'jumps backward 8 cells');
    assertEquals(computeJumpTarget({currentScroll: 100, direction: -1, step: 50, maxScroll: 600, jumpCells: 8}), 0, 'backward jump clamped to 0');
    assertEquals(computeJumpTarget({currentScroll: 0, direction: 1, step: 50, maxScroll: 0, jumpCells: 8}), 0, 'zero overflow returns 0');
});

test('touch: scroller cancels pointer and suppresses click when swiping', () => {
    const prevW = globalThis.innerWidth;
    const prevH = globalThis.innerHeight;
    const prevDocument = globalThis.document;
    const prevPointerEvent = globalThis.PointerEvent;
    try {
        let clicks = 0;
        const events = [];
        const scrollCalls = [];
        const btn = {
            disabled: false,
            isConnected: true,
            classList: {toggle: () => {}},
            closest: () => btn,
            click: () => { clicks++; },
            dispatchEvent: ev => { events.push(ev.type); return true; },
        };
        globalThis.innerWidth = 100;
        globalThis.innerHeight = 100;
        globalThis.document = {body: btn, elementFromPoint: () => btn};
        globalThis.PointerEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };

        const listeners = new Map();
        const bus = {
            on: (t, fn) => { (listeners.get(t) || listeners.set(t, []).get(t)).push(fn); },
            emit: (t, m) => { for (const fn of listeners.get(t) || []) fn(m); },
        };
        const scroller = {
            onDown: () => scrollCalls.push('down'),
            onMove: x => { scrollCalls.push('move'); return x > 30; },
            onEnd: cancelled => scrollCalls.push(`end:${cancelled}`),
            cancel: () => scrollCalls.push('cancel'),
        };
        initTouch(bus, scroller);
        bus.emit('touch', {t: 'touch', ph: 'down', id: 0, x: 0.2, y: 0.5, src: 'touch'});
        bus.emit('touch', {t: 'touch', ph: 'move', id: 0, x: 0.6, y: 0.5, src: 'touch'});
        bus.emit('touch', {t: 'touch', ph: 'up', id: 0, x: 0.6, y: 0.5, src: 'touch'});

        assertEquals(clicks, 0, 'swipe suppresses click');
        assertEquals(events, ['pointerdown', 'pointercancel'], 'pointer cancelled on scroll lock');
        assertEquals(scrollCalls, ['down', 'move', 'end:false'], 'scroller lifecycle invoked');
    } finally {
        globalThis.innerWidth = prevW;
        globalThis.innerHeight = prevH;
        globalThis.document = prevDocument;
        globalThis.PointerEvent = prevPointerEvent;
    }
});
