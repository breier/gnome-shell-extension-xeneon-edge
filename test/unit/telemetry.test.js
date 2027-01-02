// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

import {FpsTracker, computeFrameMetrics} from '../../lib/telemetry/fpsTracker.js';
import {classifyGameWindow, cleanGameTitle} from '../../lib/telemetry/gameWindow.js';
import {discoverSensors, resolveSelectedSensors} from '../../lib/telemetry/sensorCatalog.js';
import {resolveSymlink} from '../../lib/telemetry/sysfs.js';
import {SystemStats, parseCpu, parseMemory, parseNetwork, parseSwap} from '../../lib/telemetry/systemStats.js';
import {parseWidgetsStateJson, resolveWidgetConfigs} from '../../lib/widgets/widgetLayout.js';
import {validateManifest} from '../../lib/widgets/widgetManifest.js';
import {compassDir, formatWind} from '../../web/widgets/clock/widget.js';
import {pickCeiling} from '../../web/widgets/fps/widget.js';
import {NET_CEILING_MBPS, barLevel, bytesPerSecToMbps, formatMbps} from '../../web/widgets/system/widget.js';
import {assert, assertEquals, test} from '../harness.js';

const fakeWin = (props = {}) => ({
    get_window_type: () => Meta.WindowType.NORMAL,
    get_wm_class: () => props.cls ?? '',
    get_wm_class_instance: () => props.cls ?? '',
    get_title: () => props.title ?? '',
    is_fullscreen: () => Boolean(props.fullscreen),
    showing_on_its_workspace: () => props.visible ?? true,
    minimized: Boolean(props.minimized),
});

test('fps: frame metrics from intervals', () => {
    const m = computeFrameMetrics(60, 1, new Float64Array(Array(59).fill(16.6)));
    assertEquals([m.fps, m.frameTimeMs, m.low1Fps], [60, 16.6, 60], 'steady 60 fps');
    const stutter = computeFrameMetrics(50, 1, new Float64Array([...Array(48).fill(16), 50, 100]));
    assert(stutter.low1Fps <= 20, '1% low reflects the worst frame');
    assertEquals(computeFrameMetrics(0, 1, []).fps, 0, 'no frames');
});

test('fps: classifies windows and ignores desktop browsers and apps', () => {
    const never = () => false;
    assertEquals(classifyGameWindow(fakeWin({cls: 'steam_app_1234'}), never), 'explicit', 'steam');
    assertEquals(classifyGameWindow(fakeWin({cls: 'dolphin-emu'}), never), 'explicit', 'dolphin-emu');
    assertEquals(classifyGameWindow(fakeWin({cls: 'game.exe'}), never), 'explicit', 'wine exe');
    assertEquals(classifyGameWindow(fakeWin({cls: 'mpv', fullscreen: true}), never), 'fullscreen', 'fullscreen');
    assertEquals(classifyGameWindow(fakeWin({cls: 'factorio'}), never), 'candidate', 'unknown native binary');
    assertEquals(classifyGameWindow(fakeWin({cls: 'firefox', fullscreen: true}), never), 'ignore', 'firefox ignored even fullscreen');
    assertEquals(classifyGameWindow(fakeWin({cls: 'org.mozilla.firefox'}), never), 'ignore', 'mozilla desktop id ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'gedit'}), never), 'ignore', 'editor ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'code'}), never), 'ignore', 'vscode ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'code_oss'}), never), 'ignore', 'underscore code_oss ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'vscode'}), never), 'ignore', 'vscode token ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'antigravity_app'}), never), 'ignore', 'underscore antigravity ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'google-antigravity'}), never), 'ignore', 'hyphen antigravity ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'Electron'}), never), 'ignore', 'electron ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'steam'}), never), 'ignore', 'steam client ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'steamwebhelper'}), never), 'ignore', 'steamwebhelper ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'obs'}), never), 'ignore', 'obs ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'blender'}), never), 'ignore', 'blender ignored');
    assertEquals(classifyGameWindow(fakeWin({cls: 'steam_app_1', minimized: true}), never), 'ignore', 'minimized');
    assertEquals(classifyGameWindow(fakeWin({cls: 'xeneon-edge'}), w => w.get_wm_class() === 'xeneon-edge'), 'ignore', 'dashboard');
});

test('fps: cleans titles', () => {
    assertEquals(cleanGameTitle(fakeWin({title: '  Star Citizen  '})), 'Star Citizen', 'title');
    assertEquals(cleanGameTitle(fakeWin({cls: 'steam_app_42'})), 'Steam #42', 'steam fallback');
});

const FakeActor = GObject.registerClass({Signals: {damaged: {}, destroy: {}}}, class FakeActor extends GObject.Object {});

test('fps: tracker counts damage on an explicit game and detaches when idle', () => {
    const game = fakeWin({cls: 'steam_app_7', title: 'Spaceship'});
    const actor = new FakeActor();
    game.get_compositor_private = () => actor;
    game.meta_window = game;
    actor.meta_window = game;
    const tracker = new FpsTracker({
        isDashboardWindow: () => false,
        getFocusedWindow: () => game,
        getWindowActors: () => [actor],
    });
    const first = tracker.sample();
    assert(first.active && first.title === 'Spaceship', 'game detected');
    for (let i = 0; i < 30; i++)
        actor.emit('damaged');
    assert(tracker.sample().fps > 0, 'frames counted');
    tracker.pause();
    for (let i = 0; i < 5; i++)
        actor.emit('damaged');
    tracker.destroy();
});

function makeSimTracker(cls, {fullscreen = false, title = cls} = {}) {
    let clockUs = 1_000_000;
    const win = fakeWin({cls, fullscreen, title});
    const actor = new FakeActor();
    win.get_compositor_private = () => actor;
    actor.meta_window = win;
    const tracker = new FpsTracker({
        isDashboardWindow: () => false,
        getFocusedWindow: () => win,
        getWindowActors: () => [actor],
        nowUs: () => clockUs,
    });
    const stepWindow = (frames, activeMs, totalMs = 1000) => {
        const startUs = clockUs;
        if (frames > 0) {
            const gapUs = Math.round((activeMs * 1000) / frames);
            for (let i = 0; i < frames; i++) {
                clockUs = startUs + Math.round(i * gapUs);
                actor.emit('damaged');
            }
        }
        clockUs = startUs + totalMs * 1000;
        return tracker.sample();
    };
    return {tracker, stepWindow};
}

test('fps: rejects bursty scrolling, dead-zone leaks, and short animations on candidate windows', () => {
    const burst = makeSimTracker('custom-app');
    assertEquals(burst.tracker.sample().active, false, 'initial candidate attach inactive');
    for (let i = 0; i < 10; i++)
        assertEquals(burst.stepWindow(45, 350, 1000).active, false, `scroll burst tick ${i} stays inactive`);
    burst.tracker.destroy();

    const leak = makeSimTracker('custom-app');
    assertEquals(leak.tracker.sample().active, false, 'initial leak attach inactive');
    for (let i = 0; i < 2; i++)
        assertEquals(leak.stepWindow(40, 1000).active, false, '40 fps for 2s not yet promoted');
    assertEquals(leak.stepWindow(15, 1000).active, false, '15 fps resets streak');
    for (let i = 0; i < 4; i++)
        assertEquals(leak.stepWindow(40, 1000).active, false, `post-reset tick ${i} still below 5 consecutive`);
    leak.tracker.destroy();

    const brief = makeSimTracker('custom-app');
    assertEquals(brief.tracker.sample().active, false, 'initial brief attach inactive');
    for (let i = 0; i < 3; i++)
        assertEquals(brief.stepWindow(60, 1000).active, false, `3s animation tick ${i} inactive`);
    assertEquals(brief.stepWindow(0, 0).active, false, 'idle after 3s stays inactive');
    brief.tracker.destroy();
});

test('fps: verifies fullscreen windows and promotes sustained continuous candidate games', () => {
    const fs = makeSimTracker('mpv', {fullscreen: true, title: 'Video'});
    assertEquals(fs.tracker.sample().active, false, 'unknown fullscreen inactive on sample 0');
    assertEquals(fs.stepWindow(0, 0).active, false, 'static fullscreen stays inactive');
    assertEquals(fs.stepWindow(24, 1000).active, false, 'fullscreen tick 1 not yet promoted');
    const fsActive = fs.stepWindow(24, 1000);
    assert(fsActive.active && fsActive.fps === 24, 'fullscreen activates on 2nd tick >= 15 fps');
    fs.tracker.destroy();

    const game = makeSimTracker('factorio', {title: 'Factorio'});
    assertEquals(game.tracker.sample().active, false, 'factorio attach inactive');
    for (let i = 0; i < 4; i++)
        assertEquals(game.stepWindow(60, 1000).active, false, `factorio tick ${i + 1} warming up`);
    const promoted = game.stepWindow(60, 1000);
    assert(promoted.active && promoted.fps === 60 && promoted.title === 'Factorio', 'factorio promotes on tick 5');
    assertEquals(game.stepWindow(0, 0).active, true, 'first idle tick keeps active');
    assertEquals(game.stepWindow(0, 0).active, false, 'second idle tick demotes');
    game.tracker.destroy();
});

test('systemStats: parses cpu deltas', () => {
    const first = parseCpu('cpu  100 0 100 800 0 0 0 0', null);
    assertEquals(first.pct, 0, 'first sample has no delta');
    const second = parseCpu('cpu  200 0 200 1000 0 0 0 0', first.next);
    assertEquals(Math.round(second.pct), 50, 'cpu percent');
});

test('systemStats: parses memory, swap, and network, skipping virtual interfaces', () => {
    const memTxt = 'MemTotal: 1000 kB\nMemAvailable: 250 kB\nSwapTotal: 800 kB\nSwapFree: 600 kB\n';
    const mem = parseMemory(memTxt);
    assertEquals(Math.round(mem.pct), 75, 'memory used percent');
    const swap = parseSwap(memTxt);
    assertEquals([swap.total, swap.used, Math.round(swap.pct)], [800 * 1024, 200 * 1024, 25], 'swap used and percent');
    assertEquals(parseSwap('MemTotal: 1000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n').pct, 0, 'zero swap');
    const header = 'h1\nh2\n';
    const line = (name, rx, tx) => `${name}: ${rx} 0 0 0 0 0 0 0 ${tx} 0 0 0 0 0 0 0\n`;
    const a = parseNetwork(`${header}${line('eth0', 1000, 500)}${line('docker0', 9e9, 9e9)}${line('lo', 5, 5)}`, 0, null);
    const b = parseNetwork(`${header}${line('eth0', 3000, 1500)}${line('docker0', 9e9, 9e9)}`, 1000, a.next);
    assertEquals([b.net.down, b.net.up], [2000, 1000], 'bytes per second');
});

test('web: formats wind, 0-100 Mbps default network rates, and FPS graph ceilings', () => {
    assertEquals(compassDir(247), 'WSW', 'compass direction');
    assertEquals(formatWind({wind: 31.2, windDir: 247, windUnit: 'km/h'}), '31 km/h WSW', 'wind readout');
    assertEquals(formatWind({wind: null}), '', 'missing wind');
    assertEquals(NET_CEILING_MBPS, 100, 'default 0-100 Mbps network graph scale');
    assertEquals(bytesPerSecToMbps(125_000_000), 1000, '125 MB/s equals 1000 Mbps');
    assertEquals(formatMbps(245.4), '245 Mbps', '100+ Mbps');
    assertEquals(formatMbps(18.25), '18.3 Mbps', '10-100 Mbps');
    assertEquals(formatMbps(0.42), '0.42 Mbps', '<10 Mbps');
    assertEquals(barLevel(0), '', '0% bar normal');
    assertEquals(barLevel(64.9), '', '64.9% bar normal');
    assertEquals(barLevel(65), 'warn', '65% bar yellow');
    assertEquals(barLevel(84.9), 'warn', '84.9% bar yellow');
    assertEquals(barLevel(85), 'bad', '85% bar red');
    assertEquals(barLevel(100), 'bad', '100% bar red');
    assertEquals(pickCeiling([30, 59]), 60, 'low ceiling');
    assertEquals(pickCeiling([30, 143]), 144, 'mid ceiling');
    assertEquals(pickCeiling([500]), 540, 'beyond table');
});

test('sensorCatalog: resolves auto, explicit junction/mem, off, and fails safe on unknown IDs', async () => {
    const catalog = {
        gpus: [
            {id: 'amdgpu:0000:03:00.0', vram: 16e9, busyPath: '/sys/card1/busy', realDev: '/dev/gpu1'},
            {id: 'amdgpu:0000:13:00.0', vram: 512e6, busyPath: '/sys/card2/busy', realDev: '/dev/gpu2'},
        ],
        temps: [
            {id: 'k10temp:0000:00:18.3:temp1', driver: 'k10temp', tempLabel: 'Tctl', path: '/sys/cpu/t1', realDev: '/dev/cpu', gpuId: null, sampleC: 65},
            {id: 'amdgpu:0000:03:00.0:temp1', driver: 'amdgpu', tempLabel: 'edge', path: '/sys/gpu1/t1', realDev: '/dev/gpu1', gpuId: 'amdgpu:0000:03:00.0', sampleC: 58},
            {id: 'amdgpu:0000:03:00.0:temp2', driver: 'amdgpu', tempLabel: 'junction', path: '/sys/gpu1/t2', realDev: '/dev/gpu1', gpuId: 'amdgpu:0000:03:00.0', sampleC: 75},
            {id: 'amdgpu:0000:03:00.0:temp3', driver: 'amdgpu', tempLabel: 'mem', path: '/sys/gpu1/t3', realDev: '/dev/gpu1', gpuId: 'amdgpu:0000:03:00.0', sampleC: 84},
            {id: 'amdgpu:0000:13:00.0:temp1', driver: 'amdgpu', tempLabel: 'edge', path: '/sys/gpu2/t1', realDev: '/dev/gpu2', gpuId: 'amdgpu:0000:13:00.0', sampleC: 55},
        ],
    };

    assertEquals(
        resolveSelectedSensors(catalog, {}),
        {cpuTempPath: '/sys/cpu/t1', gpuBusyPath: '/sys/card1/busy', gpuTempPath: '/sys/gpu1/t1'},
        'auto picks discrete GPU, k10temp Tctl, and discrete GPU edge'
    );
    assertEquals(
        resolveSelectedSensors(catalog, {gpuTempSensor: 'amdgpu:0000:03:00.0:temp2'}).gpuTempPath,
        '/sys/gpu1/t2',
        'explicit junction sensor honored'
    );
    assertEquals(
        resolveSelectedSensors(catalog, {cpuTempSensor: 'off', gpuLoadSensor: 'off', gpuTempSensor: 'off'}),
        {cpuTempPath: null, gpuBusyPath: null, gpuTempPath: null},
        'off hides sensors cleanly'
    );
    assertEquals(
        resolveSelectedSensors(catalog, {cpuTempSensor: '../../etc/passwd', gpuTempSensor: 'nct6775:old:temp1'}),
        {cpuTempPath: '/sys/cpu/t1', gpuBusyPath: '/sys/card1/busy', gpuTempPath: '/sys/gpu1/t1'},
        'unknown/traversal IDs fail safely back to auto'
    );

    const live = await discoverSensors();
    assert(Array.isArray(live.temps) && Array.isArray(live.gpus), 'live sensor discovery returns structured arrays');
});

test('sensorCatalog: system widget sensor prefs round-trip through widgets-json and SystemStats', () => {
    const manifestPath = GLib.canonicalize_filename(
        '../../web/widgets/system/manifest.json',
        GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])
    );
    const [, bytes] = Gio.File.new_for_path(manifestPath).load_contents(null);
    const rawManifest = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    const validated = validateManifest(rawManifest, {
        dirName: 'system',
        hasFile: f => f === 'widget.js' || f === 'style.css',
    });
    assert(validated.ok, 'system manifest validates');

    const chosen = {
        cpuTempSensor: 'k10temp:0000_00_18.3:temp3',
        gpuLoadSensor: 'amdgpu:0000_03_00.0',
        gpuTempSensor: 'amdgpu:0000_03_00.0:temp2',
    };
    const parsed = parseWidgetsStateJson(JSON.stringify({widgets: {system: {settings: chosen}}}));
    const resolved = resolveWidgetConfigs([validated.manifest], parsed);
    assertEquals(resolved[0].settings.cpuTempSensor, chosen.cpuTempSensor, 'cpuTempSensor preserved');
    assertEquals(resolved[0].settings.gpuLoadSensor, chosen.gpuLoadSensor, 'gpuLoadSensor preserved');
    assertEquals(resolved[0].settings.gpuTempSensor, chosen.gpuTempSensor, 'gpuTempSensor preserved');

    const edge = parseWidgetsStateJson(JSON.stringify({
        widgets: {system: {settings: {cpuTempSensor: 'off', gpuLoadSensor: '../bad', gpuTempSensor: 'off'}}},
    }));
    const edgeResolved = resolveWidgetConfigs([validated.manifest], edge);
    assertEquals(edgeResolved[0].settings.cpuTempSensor, 'off', 'off cpuTempSensor preserved');
    assertEquals(edgeResolved[0].settings.gpuLoadSensor, 'auto', 'invalid gpuLoadSensor falls back to auto');
    assertEquals(edgeResolved[0].settings.gpuTempSensor, 'off', 'off gpuTempSensor preserved');

    const stats = new SystemStats();
    const dummyCatalog = {temps: [], gpus: []};
    const dummySensors = {cpuTempPath: null, gpuBusyPath: null, gpuTempPath: null};
    stats._catalog = dummyCatalog;
    stats._sensors = dummySensors;
    stats.setSensorPreferences({cpuTempSensor: 'auto', gpuLoadSensor: 'auto', gpuTempSensor: 'auto'});
    assert(stats._catalog === dummyCatalog && stats._sensors === dummySensors, 'unchanged prefs keep cache');
    stats.setSensorPreferences(chosen);
    assertEquals(stats._catalog, null, 'changed prefs invalidate catalog');
    assertEquals(stats._sensors, null, 'changed prefs invalidate resolved sensors');
    stats.destroy();
});

test('sysfs: resolveSymlink resolves multi-level parent and relative symlinks', () => {
    const tmp = GLib.dir_make_tmp('xeneon-symlink-test-XXXXXX');
    const removeTree = p => {
        const f = Gio.File.new_for_path(p);
        if (!f.query_exists(null)) return;
        const info = f.query_info('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        if (info.get_file_type() === Gio.FileType.DIRECTORY) {
            const en = f.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            let child;
            while ((child = en.next_file(null)) !== null)
                removeTree(GLib.build_filenamev([p, child.get_name()]));
            en.close(null);
        }
        f.delete(null);
    };
    try {
        const realDev = GLib.build_filenamev([tmp, 'devices', 'pci', '0000:03:00.0']);
        const realCard = GLib.build_filenamev([realDev, 'drm', 'card1']);
        const clsDrm = GLib.build_filenamev([tmp, 'class', 'drm']);
        GLib.mkdir_with_parents(realCard, 0o755);
        GLib.mkdir_with_parents(clsDrm, 0o755);
        Gio.File.new_for_path(GLib.build_filenamev([realCard, 'device'])).make_symbolic_link('../..', null);
        Gio.File.new_for_path(GLib.build_filenamev([clsDrm, 'card1'])).make_symbolic_link(realCard, null);
        assertEquals(resolveSymlink(GLib.build_filenamev([clsDrm, 'card1', 'device'])), realDev, 'resolves nested relative symlink via real parent');
    } finally {
        removeTree(tmp);
    }
});
