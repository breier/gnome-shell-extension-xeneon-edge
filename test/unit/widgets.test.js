// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {buildPublicConfig} from '../../lib/server/publicConfig.js';
import {
    clampRect,
    collectConnectOrigins,
    findFreeSlot,
    parseWidgetsStateJson,
    rectsOverlap,
    resetOrientationLayout,
    resolveWidgetConfigs,
} from '../../lib/widgets/widgetLayout.js';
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
    assertEquals(resolved[0].landscape, {x: 2, y: 0, w: 6, h: 4}, 'saved landscape rect preserved');
    assertEquals(resolved[0].portrait, {x: 0, y: 0, w: 4, h: 2}, 'default portrait rect kept separately');
    assertEquals(resolved[1].portrait, {x: 0, y: 4, w: 4, h: 3}, 'user portrait rect preserved');
    assertEquals(collectConnectOrigins(resolved), ['http://localhost:9002'], 'only enabled widget origins collected');

    const reset = resetOrientationLayout(manifests, state, 'landscape');
    assertEquals(reset.widgets.a.landscape, undefined, 'landscape cleared');
    assertEquals(reset.widgets.a.enabled, false, 'enabled flag preserved');
    assertEquals(reset.widgets.b.portrait, {x: 0, y: 4, w: 4, h: 3}, 'portrait untouched');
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
