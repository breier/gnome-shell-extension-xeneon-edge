// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    computeDragPreview,
    computePreviewMetrics,
    computeResizePreview,
    hitPreview,
    preferredPreviewHeight,
    resolveTargetZone,
} from '../../lib/prefs/layoutPreviewModel.js';
import {buildPublicConfig} from '../../lib/server/publicConfig.js';
import {
    clampRect,
    collectConnectOrigins,
    findFreeSlot,
    packWidgets,
    parseWidgetsStateJson,
    rectsOverlap,
    resetOrientationLayout,
    resolveWidgetConfigs,
} from '../../lib/widgets/widgetLayout.js';
import {computeMinimizedAnchors, packWidgets as webPackWidgets} from '../../web/gridPack.js';
import {widgetIconSvg} from '../../web/widgetIcons.js';
import {
    isAllowedLocalhostOrigin,
    isSafeRelativePath,
    sanitizeWidgetSettings,
    validateManifest,
} from '../../lib/widgets/widgetManifest.js';
import {WidgetRegistry} from '../../lib/widgets/widgetRegistry.js';
import {assert, assertEquals, test} from '../harness.js';

const encoder = new TextEncoder();

function writeFile(path, text) {
    const dir = GLib.path_get_dirname(path);
    GLib.mkdir_with_parents(dir, 0o755);
    Gio.File.new_for_path(path).replace_contents(encoder.encode(text), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}

function makeTempDir(prefix) {
    return GLib.dir_make_tmp(`${prefix}-XXXXXX`);
}

function removeTree(path) {
    const file = Gio.File.new_for_path(path);
    if (!file.query_exists(null))
        return;
    const info = file.query_info('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if (info.get_file_type() === Gio.FileType.DIRECTORY) {
        const en = file.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        let child;
        while ((child = en.next_file(null)) !== null)
            removeTree(GLib.build_filenamev([path, child.get_name()]));
        en.close(null);
    }
    file.delete(null);
}

test('widgetManifest: validates safe paths and localhost-only connect origins', () => {
    assert(isSafeRelativePath('widget.js'), 'simple js path');
    assert(isSafeRelativePath('sub/helper.js'), 'nested path');
    assert(!isSafeRelativePath('../secret.js'), 'parent traversal rejected');
    assert(!isSafeRelativePath('/etc/passwd'), 'absolute path rejected');
    assert(!isSafeRelativePath('a\0b.js'), 'null byte rejected');

    assert(isAllowedLocalhostOrigin('http://127.0.0.1:8123'), 'ipv4 http allowed');
    assert(isAllowedLocalhostOrigin('ws://localhost:2942'), 'localhost ws allowed');
    assert(isAllowedLocalhostOrigin('https://[::1]:8443'), 'ipv6 https allowed');
    assert(!isAllowedLocalhostOrigin('https://evil.example.com'), 'external host rejected');
    assert(!isAllowedLocalhostOrigin('http://127.0.0.1:99999'), 'bad port rejected');
    assert(!isAllowedLocalhostOrigin("http://127.0.0.1:8080; 'unsafe-inline'"), 'CSP injection rejected');
    assert(!isAllowedLocalhostOrigin('http://127.0.0.1:8080/api'), 'path suffix rejected');
    assert(!isAllowedLocalhostOrigin('*'), 'wildcard rejected');
});

test('widgetManifest: validates manifest schema, settings, and rejects mismatches', () => {
    const files = new Set(['widget.js', 'style.css']);
    const hasFile = f => files.has(f);

    const good = validateManifest({
        id: 'sample',
        name: 'Sample Widget',
        version: '1.2.0',
        permissions: {connect: ['http://127.0.0.1:8080']},
        settings: [
            {key: 'flag', label: 'Flag', type: 'boolean', default: true},
            {key: 'rate', label: 'Rate', type: 'number', min: 1, max: 60, default: 10},
            {key: 'title', label: 'Title', type: 'string', maxLength: 32, default: 'Hi'},
            {key: 'token', label: 'Token', type: 'password', maxLength: 64, default: ''},
            {key: 'mode', label: 'Mode', type: 'select', options: [{value: 'a', label: 'A'}, 'b'], default: 'a'},
        ],
    }, {dirName: 'sample', hasFile});
    assert(good.ok, 'valid manifest accepted');
    assertEquals(good.manifest.entry, 'widget.js', 'default entry');
    assertEquals(good.manifest.style, 'style.css', 'default style auto-detected');
    assertEquals(good.manifest.permissions.connect, ['http://127.0.0.1:8080'], 'origin preserved');
    assert(good.manifest.settings.find(s => s.key === 'token').secret === true, 'password marked secret');

    const pubCfg = buildPublicConfig([{...good.manifest, source: 'user', rev: '1', enabled: true, landscape: {x: 0, y: 0, w: 4, h: 4}, portrait: {x: 0, y: 0, w: 4, h: 2}, settings: {flag: true, rate: 10, title: 'Hi', token: 'top-secret', mode: 'a'}, settingsSchema: good.manifest.settings}]);
    assertEquals(pubCfg.widgets[0].settings.token, undefined, 'secret setting stripped from public config');
    assertEquals(pubCfg.widgets[0].settings.title, 'Hi', 'non-secret setting preserved');
    assertEquals(pubCfg.weather, null, 'weather null when clock absent or disabled');
    const withClockWeather = buildPublicConfig([{id: 'clock', name: 'Clock', source: 'builtin', entry: 'widget.js', style: null, rev: '1', enabled: true, landscape: {x: 0, y: 0, w: 4, h: 4}, portrait: {x: 0, y: 0, w: 4, h: 2}, settings: {weatherEnabled: true, weatherLabel: 'Paris', weatherLatitude: 48.85, weatherLongitude: 2.35, weatherFahrenheit: true}, settingsSchema: [], permissions: {connect: []}}]);
    assertEquals(withClockWeather.weather, {lat: 48.85, lon: 2.35, label: 'Paris', unit: 'fahrenheit'}, 'weather derived from clock widget settings');

    assert(!validateManifest({id: 'other', name: 'X', version: '1.0'}, {dirName: 'sample', hasFile}).ok, 'id mismatch rejected');
    assert(!validateManifest({id: 'sample', name: 'X', version: '1.0', entry: '../evil.js'}, {dirName: 'sample', hasFile}).ok, 'entry traversal rejected');
    assert(!validateManifest({id: 'sample', name: 'X', version: '1.0', style: 'missing.css'}, {dirName: 'sample', hasFile}).ok, 'missing style rejected');
    assert(!validateManifest({id: 'sample', name: 'X', version: '1.0', permissions: {connect: ['https://example.com']}}, {dirName: 'sample', hasFile}).ok, 'external origin rejected');
    assert(!validateManifest({id: 'sample', name: 'X', version: '1.0', settings: [{key: 'n', label: 'N', type: 'number', min: 5, max: 10, default: 2}]}, {dirName: 'sample', hasFile}).ok, 'out-of-range default rejected');
    assert(!validateManifest({id: 'sample', name: 'X', version: '1.0', settings: [{key: 's', label: 'S', type: 'select', options: ['a'], default: 'z'}]}, {dirName: 'sample', hasFile}).ok, 'bad select default rejected');

    const sanitized = sanitizeWidgetSettings(good.manifest.settings, {flag: 'yes', rate: 999, title: 'x'.repeat(100), token: 'abc', mode: 'invalid'});
    assertEquals(sanitized, {flag: true, rate: 60, title: 'x'.repeat(32), token: 'abc', mode: 'a'}, 'settings sanitized and clamped');
});

test('widgetLayout: parses state, clamps rects, avoids overlaps, and filters connect origins', () => {
    const empty = parseWidgetsStateJson('{bad json');
    assertEquals(empty, {widgets: {}}, 'malformed state falls back safely');
    const invalidIds = parseWidgetsStateJson('{"widgets":{"__proto__":{"enabled":true},"Bad ID":{"enabled":true},"valid_1":{"enabled":false}}}');
    assertEquals(Object.keys(invalidIds.widgets), ['valid_1'], 'rejects invalid and prototype-polluting widget IDs');

    assertEquals(clampRect({x: 30, y: -2, w: 6, h: 10}, 'landscape', {w: 2, h: 2}), {x: 30, y: 0, w: 6, h: 8}, 'landscape overflow x preserved');
    assertEquals(clampRect({x: 50, y: 0, w: 6, h: 4}, 'landscape', {w: 2, h: 2}), {x: 42, y: 0, w: 6, h: 4}, 'landscape x clamped to maxCols');
    assertEquals(clampRect({x: 0, y: 0, w: 30, h: 4}, 'landscape', {w: 2, h: 2}), {x: 0, y: 0, w: 24, h: 4}, 'single widget width capped at viewport');
    assert(rectsOverlap({x: 0, y: 0, w: 4, h: 2}, {x: 3, y: 1, w: 2, h: 2}), 'overlap detected');
    assertEquals(findFreeSlot([{x: 0, y: 0, w: 4, h: 2}], {w: 4, h: 2}, 'landscape'), {x: 4, y: 0, w: 4, h: 2}, 'free slot found');
    assertEquals(findFreeSlot([{x: 0, y: 0, w: 24, h: 8}], {w: 6, h: 4}, 'landscape'), {x: 24, y: 0, w: 6, h: 4}, 'landscape spills into overflow page');

    const manifests = [
        {id: 'a', name: 'A', version: '1', source: 'builtin', entry: 'widget.js', style: null, rev: '1', defaultEnabled: true, minSize: {w: 2, h: 2}, defaultLayout: {landscape: {x: 0, y: 0, w: 4, h: 4}, portrait: {x: 0, y: 0, w: 4, h: 2}}, permissions: {connect: ['http://127.0.0.1:9001']}, settings: []},
        {id: 'b', name: 'B', version: '1', source: 'user', entry: 'widget.js', style: null, rev: '1', defaultEnabled: true, minSize: {w: 2, h: 2}, defaultLayout: {}, permissions: {connect: ['http://localhost:9002']}, settings: []},
    ];
    const state = {widgets: {a: {enabled: false, landscape: {x: 2, y: 0, w: 6, h: 4}}, b: {portrait: {x: 0, y: 4, w: 4, h: 3}}}};
    const resolved = resolveWidgetConfigs(manifests, state);
    assertEquals(resolved[0].landscape, {x: 2, y: 0, w: 6, h: 4}, 'saved landscape rect preserved for disabled widget');
    assertEquals(resolved[0].portrait, {x: 0, y: 0, w: 4, h: 2}, 'default portrait rect kept separately for disabled widget');
    assertEquals(resolved[1].portrait, {x: 0, y: 0, w: 4, h: 3}, 'enabled widget auto-stacks to top in portrait');
    assertEquals(collectConnectOrigins(resolved), ['http://localhost:9002'], 'only enabled widget origins collected');

    const reset = resetOrientationLayout(manifests, state, 'landscape');
    assertEquals(reset.widgets.a.landscape, undefined, 'landscape cleared');
    assertEquals(reset.widgets.a.enabled, false, 'enabled flag preserved');
    assertEquals(reset.widgets.b.portrait, {x: 0, y: 4, w: 4, h: 3}, 'portrait untouched');
});

test('gridPack: auto-stacks without overlaps, supports drag priority, and reflows minimized widgets', () => {
    const landItems = [
        {id: 'clock', rect: {x: 0, y: 0, w: 6, h: 4}, minSize: {w: 2, h: 1}},
        {id: 'fps', rect: {x: 0, y: 4, w: 6, h: 4}, minSize: {w: 2, h: 2}},
        {id: 'sys', rect: {x: 10, y: 0, w: 8, h: 8}, minSize: {w: 2, h: 2}},
        {id: 'vol', rect: {x: 20, y: 0, w: 6, h: 8}, minSize: {w: 1, h: 1}},
    ];
    const packed = packWidgets(landItems, 'landscape');
    assertEquals(packed.get('clock'), {x: 0, y: 0, w: 6, h: 4}, 'clock stays at origin');
    assertEquals(packed.get('fps'), {x: 0, y: 4, w: 6, h: 4}, 'fps stacks under clock');
    assertEquals(packed.get('sys'), {x: 6, y: 0, w: 8, h: 8}, 'sys closes gap left of x=10');
    assertEquals(packed.get('vol'), {x: 14, y: 0, w: 6, h: 8}, 'vol closes gap left of x=20');

    const webPacked = webPackWidgets(landItems, 'landscape');
    assertEquals(Array.from(webPacked.entries()), Array.from(packed.entries()), 'web packWidgets matches lib/widgets/gridPack');

    const dragged = packWidgets(landItems, 'landscape', {priorityId: 'sys', priorityPos: {x: 0, y: 0}});
    assertEquals(dragged.get('sys'), {x: 0, y: 0, w: 8, h: 8}, 'dragged widget claims priority slot');
    assertEquals(dragged.get('clock'), {x: 8, y: 0, w: 6, h: 4}, 'clock shifts cleanly right of dragged widget');
    assertEquals(dragged.get('fps'), {x: 8, y: 4, w: 6, h: 4}, 'fps shifts under clock with no overlap');

    const minimized = webPackWidgets(landItems.filter(i => i.id !== 'sys'), 'landscape');
    assertEquals(minimized.get('vol'), {x: 6, y: 0, w: 6, h: 8}, 'minimizing middle widget pulls trailing widget left');

    const portItems = [
        {id: 'a', rect: {x: 0, y: 0, w: 4, h: 3}, minSize: {w: 1, h: 1}},
        {id: 'b', rect: {x: 0, y: 6, w: 4, h: 4}, minSize: {w: 1, h: 1}},
        {id: 'c', rect: {x: 0, y: 12, w: 4, h: 2}, minSize: {w: 1, h: 1}},
    ];
    const portPacked = packWidgets(portItems, 'portrait');
    assertEquals(portPacked.get('a'), {x: 0, y: 0, w: 4, h: 3}, 'portrait a at row 0');
    assertEquals(portPacked.get('b'), {x: 0, y: 3, w: 4, h: 4}, 'portrait b closes vertical gap');
    assertEquals(portPacked.get('c'), {x: 0, y: 7, w: 4, h: 2}, 'portrait c closes vertical gap');
    const portDrag = packWidgets(portItems, 'portrait', {priorityId: 'c', priorityPos: {x: 0, y: 0}});
    assertEquals(portDrag.get('c'), {x: 0, y: 0, w: 4, h: 2}, 'portrait drag moves c to top');
    assertEquals(portDrag.get('a'), {x: 0, y: 2, w: 4, h: 3}, 'portrait a shifts cleanly below c');
    assertEquals(portDrag.get('b'), {x: 0, y: 5, w: 4, h: 4}, 'portrait b shifts cleanly below a');
});

test('gridPack: computeMinimizedAnchors anchors badges at restored cells with edge-safe offsets', () => {
    const visible = [
        {id: 'clock', rect: {x: 0, y: 0, w: 6, h: 8}},
        {id: 'sys', rect: {x: 6, y: 0, w: 8, h: 8}},
    ];
    const single = computeMinimizedAnchors({
        visibleItems: visible,
        minimizedItems: [{id: 'fps', rect: {x: 10, y: 0, w: 6, h: 4}}],
        orientation: 'landscape',
        gridCols: 24,
        gridRows: 8,
    });
    assertEquals(single, [{id: 'fps', x: 14, y: 0, dx: 0, dy: 0}], 'single minimized anchors at restored slot');

    const pair = computeMinimizedAnchors({
        visibleItems: visible,
        minimizedItems: [
            {id: 'discord', rect: {x: 16, y: 0, w: 6, h: 8}},
            {id: 'sc', rect: {x: 14, y: 0, w: 6, h: 8}},
        ],
        orientation: 'landscape',
        gridCols: 24,
        gridRows: 8,
    });
    assertEquals(pair, [
        {id: 'sc', x: 14, y: 0, dx: 0, dy: 0},
        {id: 'discord', x: 14, y: 0, dx: 1, dy: 0},
    ], 'colliding minimized badges offset horizontally in grid order');

    const afterExpandSc = computeMinimizedAnchors({
        visibleItems: [...visible, {id: 'sc', rect: {x: 14, y: 0, w: 6, h: 8}}],
        minimizedItems: [{id: 'discord', rect: {x: 16, y: 0, w: 6, h: 8}}],
        orientation: 'landscape',
        gridCols: 24,
        gridRows: 8,
    });
    assertEquals(afterExpandSc, [{id: 'discord', x: 20, y: 0, dx: 0, dy: 0}], 'expanding one shifts remaining anchor');

    const rightEdge = computeMinimizedAnchors({
        visibleItems: [{id: 'wide', rect: {x: 0, y: 0, w: 24, h: 8}}],
        minimizedItems: [
            {id: 'a', rect: {x: 24, y: 0, w: 6, h: 4}},
            {id: 'b', rect: {x: 24, y: 4, w: 6, h: 4}},
        ],
        orientation: 'landscape',
        gridCols: 24,
        gridRows: 8,
    });
    assertEquals(rightEdge, [
        {id: 'a', x: 23, y: 0, dx: 0, dy: 0},
        {id: 'b', x: 23, y: 0, dx: 0, dy: 1},
    ], 'right-edge overflow clamps inside grid and stacks vertically');

    const portraitEdge = computeMinimizedAnchors({
        visibleItems: [{id: 'tall', rect: {x: 0, y: 0, w: 4, h: 16}}],
        minimizedItems: [
            {id: 'a', rect: {x: 0, y: 16, w: 4, h: 4}},
            {id: 'b', rect: {x: 0, y: 20, w: 4, h: 4}},
        ],
        orientation: 'portrait',
        gridCols: 4,
        gridRows: 16,
    });
    assertEquals(portraitEdge, [
        {id: 'a', x: 0, y: 15, dx: 0, dy: 0},
        {id: 'b', x: 0, y: 15, dx: 1, dy: 0},
    ], 'portrait bottom-edge overflow clamps and offsets horizontally');

    const allMin = computeMinimizedAnchors({
        visibleItems: [],
        minimizedItems: [
            {id: 'a', rect: {x: 0, y: 0, w: 6, h: 4}},
            {id: 'b', rect: {x: 6, y: 0, w: 6, h: 4}},
        ],
        orientation: 'landscape',
        gridCols: 24,
        gridRows: 8,
    });
    assertEquals(allMin, [
        {id: 'a', x: 0, y: 0, dx: 0, dy: 0},
        {id: 'b', x: 0, y: 0, dx: 1, dy: 0},
    ], 'all minimized anchors at origin without overlap');
});

test('WidgetRegistry: discovers built-ins, validates user widgets, blocks collisions and symlinks', async () => {
    const builtInDir = GLib.canonicalize_filename('../../web/widgets', GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
    const userDir = makeTempDir('xeneon-widgets-test');
    try {
        // Valid user widget
        const goodDir = GLib.build_filenamev([userDir, 'hello']);
        writeFile(GLib.build_filenamev([goodDir, 'manifest.json']), JSON.stringify({id: 'hello', name: 'Hello', version: '1.0.0'}));
        writeFile(GLib.build_filenamev([goodDir, 'widget.js']), 'export function mount(el) { el.textContent = "hi"; }\n');

        // Malformed manifest
        const badDir = GLib.build_filenamev([userDir, 'broken']);
        writeFile(GLib.build_filenamev([badDir, 'manifest.json']), '{not json');

        // Built-in ID collision
        const dupDir = GLib.build_filenamev([userDir, 'clock']);
        writeFile(GLib.build_filenamev([dupDir, 'manifest.json']), JSON.stringify({id: 'clock', name: 'Fake Clock', version: '1.0.0'}));
        writeFile(GLib.build_filenamev([dupDir, 'widget.js']), 'export function mount() {}\n');

        // Symlink asset escape
        const symDir = GLib.build_filenamev([userDir, 'symtest']);
        writeFile(GLib.build_filenamev([symDir, 'manifest.json']), JSON.stringify({id: 'symtest', name: 'Sym', version: '1.0.0'}));
        writeFile(GLib.build_filenamev([symDir, 'widget.js']), 'export function mount() {}\n');
        Gio.File.new_for_path(GLib.build_filenamev([symDir, 'escape.txt'])).make_symbolic_link('/etc/hosts', null);

        const registry = new WidgetRegistry({builtInDir, userDir});
        await registry.scan();

        const builtInIds = registry.valid.filter(w => w.source === 'builtin').map(w => w.id).sort();
        assertEquals(builtInIds, ['clock', 'discord', 'fps', 'media', 'starcitizen', 'system', 'volume', 'youtube'], 'all 8 built-ins discovered');
        for (const id of builtInIds)
            assert(widgetIconSvg(id, 14)?.startsWith('<svg '), `${id} exposes a shared SVG icon`);
        assertEquals(widgetIconSvg('unknown_custom_widget', 14), null, 'unknown widget returns null icon');
        for (const id of ['starcitizen', 'discord', 'fps', 'media']) {
            const setting = registry.valid.find(w => w.id === id).settings.find(s => s.key === 'minimizeWhenUnavailable');
            assert(setting && setting.type === 'boolean' && setting.default === false, `${id} exposes minimizeWhenUnavailable`);
        }
        for (const id of ['starcitizen', 'discord']) {
            const list = registry.valid.find(w => w.id === id).settings;
            assertEquals(list[list.length - 1].key, 'demoMode', `${id} places demoMode at the end of settings`);
        }
        const clockMeta = registry.valid.find(w => w.id === 'clock');
        const clockKeys = clockMeta.settings.map(s => s.key);
        assert(clockKeys.includes('weatherEnabled') && clockKeys.includes('weatherLatitude'), 'clock exposes weather settings');
        assertEquals(clockMeta.minSize, {w: 2, h: 1}, 'clock allows height 1');
        assertEquals(clampRect({x: 0, y: 0, w: 4, h: 1}, 'portrait', clockMeta.minSize).h, 1, 'clock portrait height 1 preserved');
        assert(registry.valid.some(w => w.id === 'hello' && w.source === 'user'), 'valid user widget discovered');
        assert(registry.invalid.some(w => w.id === 'broken'), 'malformed user widget reported invalid');
        assert(registry.invalid.some(w => w.id === 'clock' && w.error.includes('Conflicts')), 'collision rejected');

        assert(Boolean(registry.resolveAssetPath('hello', 'widget.js').path), 'valid asset resolved');
        assertEquals(registry.resolveAssetPath('hello', '../broken/manifest.json').error, 403, 'traversal rejected');
        assertEquals(registry.resolveAssetPath('symtest', 'escape.txt').error, 403, 'symlink rejected');

        const revBefore = registry.valid.find(w => w.id === 'hello').rev;
        writeFile(GLib.build_filenamev([goodDir, 'widget.js']), 'export function mount(el) { el.textContent = "updated!!"; }\n');
        await registry.refresh();
        const revAfter = registry.valid.find(w => w.id === 'hello').rev;
        assert(revAfter !== revBefore, 'rev changes when widget asset changes');
        registry.destroy();
    } finally {
        removeTree(userDir);
    }
});

test('WidgetRegistry: refresh picks up updated built-in widget rev', async () => {
    const fakeBuiltIn = makeTempDir('xeneon-builtin-test');
    try {
        const wDir = GLib.build_filenamev([fakeBuiltIn, 'demo']);
        writeFile(GLib.build_filenamev([wDir, 'manifest.json']), JSON.stringify({id: 'demo', name: 'Demo', version: '1.0.0'}));
        writeFile(GLib.build_filenamev([wDir, 'widget.js']), 'export function mount() {}\n');
        const registry = new WidgetRegistry({builtInDir: fakeBuiltIn, userDir: null, ensureUserDir: false});
        await registry.scan();
        const rev1 = registry.valid.find(w => w.id === 'demo').rev;
        writeFile(GLib.build_filenamev([wDir, 'style.css']), '[data-widget="demo"] { color: red; }\n');
        await registry.refresh();
        const rev2 = registry.valid.find(w => w.id === 'demo').rev;
        assert(rev2 !== rev1, 'refresh detects built-in widget asset changes');
        registry.destroy();
    } finally {
        removeTree(fakeBuiltIn);
    }
});

test('layoutPreviewModel: landscape/portrait geometry, hit testing, and bidirectional drag previews', () => {
    const widgets = [
        {id: 'clock', name: 'Clock', enabled: true, minSize: {w: 2, h: 1}, landscape: {x: 0, y: 0, w: 6, h: 8}, portrait: {x: 0, y: 0, w: 4, h: 3}},
        {id: 'sys', name: 'System', enabled: true, minSize: {w: 2, h: 2}, landscape: {x: 6, y: 0, w: 8, h: 8}, portrait: {x: 0, y: 3, w: 4, h: 5}},
        {id: 'discord', name: 'Discord', enabled: false, minSize: {w: 4, h: 3}, landscape: {x: 16, y: 0, w: 6, h: 8}, portrait: {x: 0, y: 8, w: 4, h: 4}},
        {id: 'youtube', name: 'YouTube', enabled: false, minSize: {w: 4, h: 3}, landscape: {x: 16, y: 0, w: 6, h: 8}, portrait: {x: 0, y: 12, w: 4, h: 4}},
    ];

    const landModel = {orientation: 'landscape', widgets};
    const landH = preferredPreviewHeight(600, landModel);
    const lm = computePreviewMetrics(600, landH, landModel);
    assert(lm.tray.y > lm.oy + lm.drawH, 'landscape tray sits below dashboard board');
    assertEquals(lm.trayChips.length, 2, 'landscape tray renders both disabled chips');

    const clockHit = hitPreview(lm, lm.ox + lm.cellW * 2, lm.oy + lm.cellH * 2);
    assertEquals(clockHit?.widget.id, 'clock', 'hitPreview detects board widget');
    assertEquals(clockHit?.zone, 'board', 'board hit reports board zone');

    const chip0 = lm.trayChips[0];
    const chipHit = hitPreview(lm, chip0.x + chip0.w / 2, chip0.y + chip0.h / 2);
    assertEquals(chipHit?.widget.id, 'discord', 'hitPreview detects tray chip');
    assertEquals(chipHit?.zone, 'tray', 'chip hit reports tray zone');
    assertEquals(hitPreview(lm, lm.tray.x + lm.tray.w - 2, lm.tray.y + lm.tray.h - 2), null, 'empty tray space returns null');

    assertEquals(resolveTargetZone(lm, 100, lm.oy + 20), 'board', 'pointer on board resolves board zone');
    assertEquals(resolveTargetZone(lm, 100, lm.tray.y + 10), 'tray', 'pointer on tray resolves tray zone');

    const reorder = computeDragPreview(lm, {id: 'sys', sourceZone: 'board', curX: lm.ox, curY: lm.oy}, lm.ox + 10, lm.oy + 10);
    assertEquals(reorder.targetZone, 'board', 'board->board drag stays in board');
    assertEquals(reorder.previewRects.get('sys'), {x: 0, y: 0, w: 8, h: 8}, 'dragged board widget claims target slot');
    assertEquals(reorder.previewRects.get('clock'), {x: 8, y: 0, w: 6, h: 8}, 'neighbor shifts cleanly without overlap');

    const enableDrop = computeDragPreview(lm, {id: 'discord', sourceZone: 'tray', curX: 0, curY: 0}, lm.ox + lm.cellW * 3, lm.oy + lm.cellH * 4);
    assertEquals(enableDrop.targetZone, 'board', 'tray->board drag targets board');
    assertEquals(enableDrop.previewRects.get('discord'), {x: 0, y: 0, w: 6, h: 8}, 'dropped tray widget placed at clamped target slot');
    assertEquals(enableDrop.previewRects.get('clock'), {x: 6, y: 0, w: 6, h: 8}, 'clock shifts right of newly enabled widget');
    assertEquals(enableDrop.previewRects.get('sys'), {x: 12, y: 0, w: 8, h: 8}, 'sys shifts right of clock');

    const disableDrop = computeDragPreview(lm, {id: 'clock', sourceZone: 'board', curX: 100, curY: lm.tray.y + 15}, 100, lm.tray.y + 15);
    assertEquals(disableDrop.targetZone, 'tray', 'board->tray drag targets tray');
    assertEquals(disableDrop.previewRects.has('clock'), false, 'disabled widget removed from board preview');
    assertEquals(disableDrop.previewRects.get('sys'), {x: 0, y: 0, w: 8, h: 8}, 'remaining widget auto-stacks to origin');

    const portModel = {orientation: 'portrait', widgets};
    const portH = preferredPreviewHeight(600, portModel);
    const pm = computePreviewMetrics(600, portH, portModel);
    assert(pm.tray.x > pm.ox + pm.drawW, 'portrait tray sits to the right of dashboard board');
    assert(Math.abs(pm.drawW / pm.drawH - 720 / 2560) < 0.02, 'portrait board matches Xeneon Edge 720:2560 aspect ratio');
    const overflowPort = {
        orientation: 'portrait',
        widgets: [
            ...widgets.slice(0, 2),
            {id: 'extra_tall', name: 'Tall', enabled: true, minSize: {w: 2, h: 2}, landscape: {x: 0, y: 0, w: 4, h: 4}, portrait: {x: 0, y: 16, w: 4, h: 8}},
        ],
    };
    const overflowPm = computePreviewMetrics(600, preferredPreviewHeight(600, overflowPort), overflowPort);
    assert(overflowPm.drawW < pm.drawW && overflowPm.drawW >= 86, 'portrait overflow narrows board while staying usable');
    assertEquals(resolveTargetZone(pm, pm.tray.x + 12, 40), 'tray', 'portrait pointer on right tray resolves tray zone');
    assertEquals(resolveTargetZone(pm, pm.ox + 20, 40), 'board', 'portrait pointer on left board resolves board zone');

    const clockX = lm.ox, clockY = lm.oy, clockW = 6 * lm.cellW, clockH = 8 * lm.cellH;
    assertEquals(hitPreview(lm, clockX + clockW / 2, clockY + clockH / 2)?.edge, null, 'board interior has no resize edge');
    assertEquals(hitPreview(lm, clockX + clockW - 2, clockY + clockH / 2)?.edge, 'e', 'right edge detected as e');
    assertEquals(hitPreview(lm, clockX + clockW / 2, clockY + clockH - 2)?.edge, 's', 'bottom edge detected as s');
    assertEquals(hitPreview(lm, clockX + clockW - 2, clockY + clockH - 2)?.edge, 'se', 'bottom-right corner detected as se');

    const resizeW = computeResizePreview(lm, {id: 'clock', edge: 'e'}, 2 * lm.cellW, 0);
    assertEquals(resizeW.get('clock'), {x: 0, y: 0, w: 8, h: 8}, 'right-edge resize snaps width to grid');
    assertEquals(resizeW.get('sys'), {x: 8, y: 0, w: 8, h: 8}, 'widening clock shifts neighbor right without overlap');

    const resizeMin = computeResizePreview(lm, {id: 'clock', edge: 'se'}, -10 * lm.cellW, -10 * lm.cellH);
    assertEquals(resizeMin.get('clock'), {x: 0, y: 0, w: 2, h: 1}, 'resize respects widget minSize');

    const resizeH = computeResizePreview(lm, {id: 'clock', edge: 's'}, 0, 5 * lm.cellH);
    assertEquals(resizeH.get('clock'), {x: 0, y: 0, w: 6, h: 8}, 'resize clamps height to landscape maxRows');

    const resizePort = computeResizePreview(pm, {id: 'clock', edge: 'se'}, 10 * pm.cellW, 2 * pm.cellH);
    assertEquals(resizePort.get('clock'), {x: 0, y: 0, w: 4, h: 5}, 'portrait corner resize clamps width and snaps height');
    assertEquals(resizePort.get('sys'), {x: 0, y: 5, w: 4, h: 5}, 'portrait taller widget pushes neighbor down');

    const manyDisabled = {
        orientation: 'landscape',
        widgets: [
            ...widgets,
            ...Array.from({length: 8}, (_, i) => ({
                id: `extra_${i}`, name: `Extra Widget ${i}`, enabled: false,
                minSize: {w: 2, h: 2}, landscape: {x: 0, y: 0, w: 4, h: 4}, portrait: {x: 0, y: 0, w: 4, h: 2},
            })),
        ],
    };
    assert(preferredPreviewHeight(600, manyDisabled) > preferredPreviewHeight(600, landModel), 'preferredPreviewHeight grows when tray chips wrap');
});
