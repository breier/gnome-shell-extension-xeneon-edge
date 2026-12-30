// SPDX-License-Identifier: GPL-2.0-or-later
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

import {TabOrchestrator} from '../../lib/app/tabOrchestrator.js';
import {FocusGuard} from '../../lib/display/focusGuard.js';
import {WindowGuardian} from '../../lib/display/windowPlacement.js';
import {wait} from '../fixtures.js';
import {assert, assertEquals, test} from '../harness.js';

const ws1 = {};

const FakeWindow = GObject.registerClass({
    Properties: {
        title: GObject.ParamSpec.string('title', 'title', 'title', GObject.ParamFlags.READWRITE, ''),
    },
    Signals: {unmanaged: {}, shown: {}},
}, class FakeWindow extends GObject.Object {
    _init({cls = 'xeneon-edge', title = 'Xeneon Edge Dashboard', width = 2200, height = 1250, workspace = ws1} = {}) {
        super._init({title});
        this.cls = cls;
        this.workspace = workspace;
        this.monitor = 0;
        this.x = 0;
        this.y = 224;
        this.width = width;
        this.height = height;
        this.fullscreen = false;
        this.maximized = false;
        this.stuck = false;
        this.visible = false;
        this.moveCalls = 0;
        this.resizeCalls = 0;
        this.unmaximizeCalls = 0;
        this.unmakeCalls = 0;
        this.raiseCalls = 0;
        this.lowerCalls = 0;
        this.deleteCalls = 0;
        this.activated = 0;
        this.focused = 0;
        this.ignoreMove = false;
        this.requireFitForMove = false;
        this.minimized = false;
    }

    get_window_type() { return Meta.WindowType.NORMAL; }
    get_wm_class() { return this.cls; }
    get_wm_class_instance() { return this.cls; }
    get_title() { return this.title; }
    get_compositor_private() { return {}; }
    showing_on_its_workspace() { return this.visible; }
    get_monitor() { return this.monitor; }
    get_work_area_for_monitor(idx) {
        return idx === 1 ? {x: 3440, y: 44, width: 540, height: 1876} : {x: 0, y: 224, width: 3440, height: 1440};
    }
    is_fullscreen() { return this.fullscreen; }
    is_maximized() { return this.maximized; }
    get_maximize_flags() { return this.maximized ? Meta.MaximizeFlags.BOTH : 0; }
    is_on_all_workspaces() { return this.stuck; }
    get_workspace() { return this.workspace; }
    unmake_fullscreen() { this.unmakeCalls++; }
    maximize() { this.maximized = true; }
    unmaximize() { this.unmaximizeCalls++; this.maximized = false; }
    stick() { this.stuck = true; }
    raise() { this.raiseCalls++; }
    lower() { this.lowerCalls++; }
    delete() { this.deleteCalls++; }
    activate() { this.activated++; }
    focus() { this.focused++; }
    move_resize_frame(_userOp, x, y, w, h) {
        this.resizeCalls++;
        this.x = x;
        this.y = y;
        this.width = w;
        this.height = h;
    }
    move_to_monitor(idx) {
        this.moveCalls++;
        if (this.ignoreMove)
            return;
        if (this.requireFitForMove && idx === 1 && this.width > 540)
            return;
        this.monitor = idx;
    }
});

const target = {
    index: 1,
    label: 'Edge',
    edid: ['CRX', 'XENEON EDGE', '1'],
    geometry: {x: 3440, y: 0, width: 540, height: 1920},
    isSolePrimary: false,
};

function makeMockDisplay(overrides = {}) {
    return {
        focus_window: null,
        sort_windows_by_stacking: wins => [...wins],
        unset_input_focus: () => {},
        ...overrides,
    };
}

function makeGuardian(onStateChanged = () => {}) {
    globalThis.global = {display: makeMockDisplay(), workspace_manager: {get_active_workspace: () => ws1}, get_current_time: () => 0};
    return new WindowGuardian({uuid: 'test', getTargetMonitor: () => target, onStateChanged});
}

test('windowGuardian: waits until shown, maximizes on target without fullscreen toggle, and manages multi-tab windows', async () => {
    const guardian = makeGuardian();
    guardian.expectTabWindow('dashboard');
    const dashWin = new FakeWindow();
    guardian.watchWindow(dashWin);
    await wait(30);
    assertEquals(dashWin.moveCalls, 0, 'not moved while hidden');

    dashWin.visible = true;
    dashWin.emit('shown');
    await wait(30);
    assert(dashWin.monitor === 1 && dashWin.maximized && dashWin.stuck, 'moved, maximized, and stuck');
    assertEquals(dashWin.unmakeCalls, 0, 'unmake_fullscreen never used');

    guardian.expectTabWindow('tab1');
    const tabWin = new FakeWindow({title: 'External Dashboard'});
    tabWin.visible = true;
    guardian.watchWindow(tabWin);
    guardian.setActiveTab('tab1');
    await wait(30);
    assert(guardian.hasTabWindow('tab1') && tabWin.monitor === 1 && tabWin.raiseCalls > 0, 'external tab placed and raised');

    guardian.closeTab('tab1');
    assert(!guardian.hasTabWindow('tab1') && tabWin.deleteCalls === 1, 'tab window closed on closeTab');
    guardian.destroy();
});

test('windowGuardian: does not maximize on primary before async Wayland move completes, and never auto-switches tabs on focus change', async () => {
    const closedTabs = [];
    globalThis.global = {display: makeMockDisplay(), workspace_manager: {get_active_workspace: () => ws1}, get_current_time: () => 0};
    const guardian = new WindowGuardian({
        uuid: 'test',
        getTargetMonitor: () => target,
        onStateChanged: () => {},
        onTabClosed: id => closedTabs.push(id),
    });

    guardian.expectTabWindow('dashboard');
    const dashWin = new FakeWindow({title: 'Xeneon Edge Dashboard'});
    dashWin.visible = true;
    guardian.watchWindow(dashWin);

    guardian.expectTabWindow('tab1');
    const asyncWin = new FakeWindow({title: 'Home Assistant'});
    asyncWin.visible = true;
    asyncWin.ignoreMove = true;
    guardian.watchWindow(asyncWin);
    await wait(30);
    assert(!asyncWin.maximized, 'not maximized while still on primary monitor 0');

    asyncWin.monitor = 1;
    guardian.onWindowMonitorChanged(asyncWin);
    await wait(30);
    assert(asyncWin.maximized, 'maximized after entering target monitor 1');

    const prevDashRaises = dashWin.raiseCalls;
    guardian.onFocusChanged(asyncWin, () => 0);
    assert(dashWin.raiseCalls > prevDashRaises && asyncWin.lowerCalls > 0, 'workspace focus on inactive tab re-stacks active dashboard tab');

    asyncWin.emit('unmanaged');
    assertEquals(closedTabs, ['tab1'], 'unmanaged external tab notified controller');
    guardian.destroy();
});

test('windowGuardian: shrinks wide window into portrait work area, lowers inactive tabs, and reconciles out-of-order titles', async () => {
    const guardian = makeGuardian();
    guardian.expectTabWindow('dashboard');
    guardian.expectTabWindow('tab1');

    const externalFirst = new FakeWindow({title: 'Home Assistant', width: 2200, height: 1250});
    externalFirst.visible = true;
    externalFirst.maximized = true;
    externalFirst.requireFitForMove = true;
    guardian.watchWindow(externalFirst);

    const dashSecond = new FakeWindow({title: 'Mozilla Firefox', width: 2200, height: 1250});
    dashSecond.visible = true;
    dashSecond.requireFitForMove = true;
    guardian.watchWindow(dashSecond);
    await wait(30);

    assertEquals([externalFirst.monitor, externalFirst.width, externalFirst.maximized], [1, 540, true], 'wide window shrunk to 540px and moved to portrait monitor');
    assert(externalFirst.unmaximizeCalls > 0 && externalFirst.resizeCalls > 0, 'unmaximized on primary and resized to target work area');

    dashSecond.title = 'Xeneon Edge Dashboard';
    await wait(30);
    assert(guardian.window === dashSecond && guardian.hasTabWindow('tab1'), 'late dashboard title swapped tab entries cleanly');

    guardian.setActiveTab('dashboard');
    await wait(30);
    assert(dashSecond.raiseCalls > 0 && externalFirst.lowerCalls > 0, 'switching to dashboard raises dashboard and lowers external tab');
    guardian.destroy();
});

test('windowGuardian: circuit breaker caps retries for a stubborn window', async () => {
    const guardian = makeGuardian();
    const win = new FakeWindow();
    win.visible = true;
    win.ignoreMove = true;
    guardian.watchWindow(win);
    await wait(1100);
    assertEquals(win.moveCalls, 3, 'three attempts only');
    guardian.destroy();
});

test('windowGuardian: reports dash window changes', () => {
    const seen = [];
    globalThis.global = {display: makeMockDisplay(), workspace_manager: {get_active_workspace: () => ws1}, get_current_time: () => 0};
    const guardian = new WindowGuardian({
        uuid: 'test', getTargetMonitor: () => target, onStateChanged: () => {}, onDashWindowChanged: w => seen.push(Boolean(w)),
    });
    const win = new FakeWindow();
    guardian.watchWindow(win);
    guardian.detach();
    assert(seen.includes(true) && seen.includes(false), 'attach and detach reported');
    guardian.destroy();
});

test('focusGuard: restores previous focus unless paused', async () => {
    globalThis.global = {display: {}, get_current_time: () => 0};
    const guard = new FocusGuard({isDashboardWindow: w => w.cls === 'xeneon-edge', getActiveWorkspace: () => ws1});
    const dash = new FakeWindow();
    const editor = new FakeWindow({cls: 'editor'});
    editor.visible = true;
    let focused = editor;

    guard.onFocusChanged(editor, () => focused, () => 0);
    focused = dash;
    guard.onFocusChanged(dash, () => focused, () => 0);
    await wait(150);
    assert(editor.focused === 1 && editor.activated === 0, 'focus returned to editor via focus()');

    guard.setPaused(true);
    await wait(260);
    guard.onFocusChanged(dash, () => focused, () => 0);
    await wait(150);
    assert(editor.focused === 1 && editor.activated === 0, 'paused guard leaves focus alone');
    guard.destroy();
});

test('focusGuard: drops unmanaged windows from history and does not reactivate them', async () => {
    globalThis.global = {display: {}, get_current_time: () => 0};
    const guard = new FocusGuard({isDashboardWindow: w => w.cls === 'xeneon-edge', getActiveWorkspace: () => ws1});
    const dash = new FakeWindow();
    const editor = new FakeWindow({cls: 'editor'});
    editor.visible = true;
    let focused = editor;

    guard.onFocusChanged(editor, () => focused, () => 0);
    editor.emit('unmanaged');
    focused = dash;
    guard.onFocusChanged(dash, () => focused, () => 0);
    await wait(150);
    assert(editor.focused === 0 && editor.activated === 0, 'unmanaged window not refocused');
    guard.destroy();
});

test('focusGuard: ignores windows on other workspaces and uses focus() on active workspace', async () => {
    const ws2 = {};
    const ws3 = {};
    let activeWs = ws1;
    globalThis.global = {display: {}, get_current_time: () => 0};
    const guard = new FocusGuard({isDashboardWindow: w => w.cls === 'xeneon-edge', getActiveWorkspace: () => activeWs});
    const dash = new FakeWindow();
    const browser = new FakeWindow({cls: 'browser', workspace: ws2});
    const editor = new FakeWindow({cls: 'editor', workspace: ws1});
    browser.visible = true;
    editor.visible = true;
    let focused = browser;

    guard.onFocusChanged(browser, () => focused, () => 0);
    focused = editor;
    guard.onFocusChanged(editor, () => focused, () => 0);

    activeWs = ws3;
    focused = dash;
    guard.onFocusChanged(dash, () => focused, () => 0);
    await wait(150);
    assert(editor.focused === 0 && editor.activated === 0 && browser.focused === 0 && browser.activated === 0, 'empty workspace leaves off-workspace windows alone');

    await wait(260);
    activeWs = ws2;
    guard.onFocusChanged(dash, () => focused, () => 0);
    await wait(150);
    assert(browser.focused === 1 && browser.activated === 0 && editor.focused === 0 && editor.activated === 0, 'restores most recent window on active workspace via focus()');
    guard.destroy();
});

test('windowGuardian: unmaximizes partially maximized windows before moving monitors', async () => {
    const guardian = makeGuardian();
    guardian.expectTabWindow('dashboard');
    const win = new FakeWindow({title: 'Xeneon Edge Dashboard', width: 1720, height: 1440});
    win.visible = true;
    win.get_maximize_flags = () => Meta.MaximizeFlags.HORIZONTAL;
    win.unmaximize = () => { win.unmaximizeCalls++; win.get_maximize_flags = () => 0; };
    win.maximize = () => { win.maximized = true; win.get_maximize_flags = () => Meta.MaximizeFlags.BOTH; };
    guardian.watchWindow(win);
    await wait(30);

    assert(win.unmaximizeCalls === 1 && win.monitor === 1 && win.maximized, 'half-tiled window unmaximized before move and maximized on target');
    guardian.destroy();
});

test('mock compositor: Dashboard stays on top across tab alternation, focus changes, MRU close, empty workspace, and restacks', async () => {
    const ws2 = {};
    let activeWs = ws1;
    let clock = 1;
    const stack = [];
    let focusWindow = null;
    let unsetCalls = 0;

    let guardian;
    const display = {
        get focus_window() { return focusWindow; },
        sort_windows_by_stacking: wins => stack.filter(w => wins.includes(w)),
        unset_input_focus: () => {
            unsetCalls++;
            focusWindow = null;
            guardian.onFocusChanged(null, () => ++clock);
        },
    };
    globalThis.global = {
        display,
        workspace_manager: {get_active_workspace: () => activeWs},
        get_current_time: () => ++clock,
    };

    const moveTop = w => {
        const idx = stack.indexOf(w);
        if (idx >= 0) stack.splice(idx, 1);
        stack.push(w);
    };
    const moveBottom = w => {
        const idx = stack.indexOf(w);
        if (idx >= 0) stack.splice(idx, 1);
        stack.unshift(w);
    };
    const setFocus = w => {
        focusWindow = w;
        if (w) moveTop(w);
        guardian.onFocusChanged(w, () => ++clock);
    };
    const makeWin = props => {
        const w = new FakeWindow(props);
        w.visible = true;
        w.raise = () => {
            w.raiseCalls++;
            moveTop(w);
            guardian.onRestacked();
        };
        w.lower = () => {
            w.lowerCalls++;
            moveBottom(w);
            guardian.onRestacked();
        };
        w.focus = () => {
            w.focused++;
            setFocus(w);
        };
        stack.push(w);
        return w;
    };

    const tabsCfg = [{id: 'ha', label: 'Home Assistant', url: 'http://127.0.0.1:8123/', rev: 1}];
    guardian = new WindowGuardian({uuid: 'test', getTargetMonitor: () => target, onStateChanged: () => {}});
    const orch = new TabOrchestrator({
        readTabs: () => tabsCfg,
        isDashOpen: () => guardian.hasAnyWindow,
        getWindows: () => guardian,
        openUrl: () => {},
        onSync: () => {},
    });

    const dashWin = makeWin({cls: 'xeneon-edge', title: 'Xeneon Edge Dashboard'});
    const haWin = makeWin({cls: 'xeneon-edge', title: 'Home Assistant'});
    const appA = makeWin({cls: 'editor', title: 'App A'});
    const appB = makeWin({cls: 'terminal', title: 'App B'});
    const appC = makeWin({cls: 'browser', title: 'App C'});

    const topTab = () => stack.filter(w => w === dashWin || w === haWin).at(-1);
    const assertInvariant = label => {
        if (orch.activeId === 'dashboard') {
            assertEquals(topTab(), dashWin, `${label}: dashboard on top`);
            assert(focusWindow !== haWin, `${label}: haWin does not keep focus`);
        } else {
            assertEquals(topTab(), haWin, `${label}: haWin on top`);
        }
    };

    guardian.expectTabWindow('dashboard');
    guardian.watchWindow(dashWin);
    guardian.expectTabWindow('ha');
    guardian.watchWindow(haWin);
    await wait(30);
    setFocus(appA);
    assertInvariant('initial');

    orch.select('ha');
    setFocus(haWin);
    assertInvariant('switch to ha');
    orch.select('dashboard');
    assertInvariant('switch back to dashboard');

    // Rapid alternation (< 100 ms, inside 220 ms FocusGuard cooldown)
    for (let i = 0; i < 4; i++) {
        orch.select('ha');
        setFocus(haWin);
        assertInvariant(`rapid ha ${i}`);
        orch.select('dashboard');
        assertInvariant(`rapid dashboard ${i}`);
    }

    // Focus external windows while compositor tries to float last-focused haWin
    for (const app of [appB, appC, appA]) {
        setFocus(app);
        moveTop(haWin);
        guardian.onRestacked();
        assertInvariant(`focus ${app.title} + spurious restack`);
    }

    // Closing appA with Mutter MRU fallback focusing and raising haWin
    appA.emit('unmanaged');
    focusWindow = haWin;
    moveTop(haWin);
    guardian.onFocusChanged(haWin, () => ++clock);
    guardian.onRestacked();
    assertEquals(topTab(), dashWin, 'MRU fallback after appA close: dashboard re-raised immediately');
    await wait(100);
    assertInvariant('MRU fallback after appA close');

    // Switch to empty workspace: unpausing from ha must unset_input_focus off haWin
    activeWs = ws2;
    orch.select('ha');
    setFocus(haWin);
    assertInvariant('ha on empty ws');
    const prevUnset = unsetCalls;
    orch.select('dashboard');
    assert(unsetCalls > prevUnset && focusWindow === null, 'unset_input_focus cleared haWin on empty workspace');
    assertInvariant('dashboard on empty ws');

    // Cancel pending FocusGuard timer when switching Dashboard -> HA within 30 ms
    activeWs = ws1;
    setFocus(appB);
    focusWindow = dashWin;
    guardian.onFocusChanged(dashWin, () => ++clock);
    await wait(15);
    orch.select('ha');
    setFocus(haWin);
    const prevAppBFocus = appB.focused;
    await wait(120);
    assertEquals(appB.focused, prevAppBFocus, 'pending FocusGuard timer cancelled on switch to HA');
    assertInvariant('HA kept focus after cancelled timer');

    guardian.destroy();
});
