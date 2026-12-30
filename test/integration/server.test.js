// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {DashboardServer} from '../../lib/server/dashboardServer.js';
import {SystemStats} from '../../lib/telemetry/systemStats.js';
import {wait} from '../fixtures.js';
import {assert, assertEquals, test} from '../harness.js';

const PORT = 17779;
const decoder = new TextDecoder('utf-8');

function rawHttpGet(rawPath, hostHeader, port = PORT) {
    return new Promise((resolve, reject) => {
        new Gio.SocketClient().connect_to_host_async('127.0.0.1', port, null, (c, r) => {
            try {
                const conn = c.connect_to_host_finish(r);
                conn.get_output_stream().write_all(`GET ${rawPath} HTTP/1.1\r\nHost: ${hostHeader}\r\nConnection: close\r\n\r\n`, null);
                const dis = new Gio.DataInputStream({base_stream: conn.get_input_stream()});
                dis.read_line_async(GLib.PRIORITY_DEFAULT, null, (d, res) => {
                    try {
                        const [line] = d.read_line_finish_utf8(res);
                        conn.close(null);
                        resolve(parseInt((line || '').split(' ')[1], 10));
                    } catch (e) {
                        reject(e);
                    }
                });
            } catch (e) {
                reject(e);
            }
        });
    });
}

function httpGet(session, url) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (s, r) => {
            try {
                const bytes = s.send_and_read_finish(r);
                resolve({
                    status: msg.get_status(),
                    body: decoder.decode(bytes.toArray()),
                    csp: msg.get_response_headers().get_one('Content-Security-Policy'),
                    xfo: msg.get_response_headers().get_one('X-Frame-Options'),
                });
            } catch (e) {
                reject(e);
            }
        });
    });
}

function wsConnect(session, headers) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', `ws://127.0.0.1:${PORT}/ws`);
        for (const [k, v] of Object.entries(headers))
            msg.get_request_headers().replace(k, v);
        session.websocket_connect_async(msg, null, [], GLib.PRIORITY_DEFAULT, null, (s, r) => {
            try {
                resolve(s.websocket_connect_finish(r));
            } catch (e) {
                reject(e);
            }
        });
    });
}

test('server: serves config, enforces Host/Origin/path rules, relays messages', async () => {
    const stats = new SystemStats();
    const session = new Soup.Session();
    const volumes = [];
    const webDir = GLib.canonicalize_filename('../../web', GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
    const srv = new DashboardServer({
        webDir,
        getConfig: () => ({port: PORT, widgetsState: {widgets: {starcitizen: {enabled: false, settings: {passphrase: 'super-secret-xyz'}}}}}),
        onVolume: v => volumes.push(v),
        getFps: () => ({active: true, title: 'Test Game', fps: 61, frameTimeMs: 16.4, low1Fps: 48}),
        stats,
        media: null,
        httpSession: session,
    });
    srv.start(PORT);

    const root = await httpGet(session, `http://127.0.0.1:${PORT}/`);
    assert(root.status === 200 && root.body.includes('"title":"Xeneon Edge"'), 'index inlines config');
    assert(!root.body.includes('"debug"'), 'debug flag removed from public config');
    assert(!root.body.includes('super-secret-xyz'), 'passphrase never leaked in inline HTML');
    assert(root.csp.includes("frame-ancestors 'none'"), 'strict CSP header set');
    assertEquals(root.xfo, 'DENY', 'X-Frame-Options DENY set');
    assert(!root.body.includes('<!--CONFIG-->'), 'placeholder replaced');

    assertEquals(await rawHttpGet('/', 'evil.example.com'), 403, 'DNS rebinding blocked');
    const traversal = await rawHttpGet('/..%2flib/server/dashboardServer.js', `127.0.0.1:${PORT}`);
    assert(traversal === 403 || traversal === 400, `traversal blocked (${traversal})`);

    let evilBlocked = false;
    try {
        await wsConnect(session, {Origin: 'http://evil.example.com'});
    } catch (e) {
        evilBlocked = Boolean(e);
    }
    assert(evilBlocked, 'foreign Origin rejected');

    const received = [];
    const ws = await wsConnect(session, {Origin: `http://127.0.0.1:${PORT}`});
    ws.connect('message', (_c, _t, gbytes) => received.push(JSON.parse(decoder.decode(gbytes.toArray()))));
    srv.setOverlayState(true, {w: 540, h: 1920});
    srv.sendTouch({t: 'touch', ph: 'down', id: 1, x: 0.4, y: 0.6, src: 'touch'});
    ws.send_text(JSON.stringify({t: 'volume', value: 0.5}));
    ws.send_text(JSON.stringify({t: 'volume', value: 'loud'}));
    await wait(1300);

    assert(received.some(m => m.t === 'bridge' && m.overlay === true), 'bridge carries overlay state');
    assert(received.some(m => m.t === 'touch' && m.id === 1 && m.x === 0.4), 'touch relayed');
    assert(received.some(m => m.t === 'stats' && m.fps?.title === 'Test Game'), 'stats include fps');
    assertEquals(volumes, [0.5], 'valid volume forwarded, non-numeric rejected');

    ws.close(1000, null);
    srv.destroy();
    stats.destroy();
    session.abort();
});

test('server: serves widgets, dynamic CSP connect-src, and pushes live user widget updates', async () => {
    const encoder = new TextEncoder();
    const port = 17780;
    const session = new Soup.Session();
    const webDir = GLib.canonicalize_filename('../../web', GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
    const userDir = GLib.dir_make_tmp('xeneon-srv-widgets-XXXXXX');
    const outsideDir = GLib.dir_make_tmp('xeneon-srv-outside-XXXXXX');
    const writeFile = (path, content) => {
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        Gio.File.new_for_path(path).replace_contents(encoder.encode(content), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    };
    const removeTree = path => {
        const f = Gio.File.new_for_path(path);
        if (!f.query_exists(null))
            return;
        const info = f.query_info('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        if (info.get_file_type() === Gio.FileType.DIRECTORY) {
            const en = f.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            let child;
            while ((child = en.next_file(null)) !== null)
                removeTree(GLib.build_filenamev([path, child.get_name()]));
            en.close(null);
        }
        f.delete(null);
    };

    let customEnabled = true;
    const customDir = GLib.build_filenamev([userDir, 'demo']);
    writeFile(GLib.build_filenamev([outsideDir, 'leak.js']), 'export default 42;\n');
    writeFile(GLib.build_filenamev([customDir, 'manifest.json']), JSON.stringify({
        id: 'demo',
        name: 'Demo',
        version: '1.0.0',
        permissions: {connect: ['http://127.0.0.1:9999']},
    }));
    writeFile(GLib.build_filenamev([customDir, 'widget.js']), 'export function mount(el) { el.textContent = "ok"; }\n');
    writeFile(GLib.build_filenamev([customDir, 'evil.html']), '<script>alert(1)</script>\n');
    Gio.File.new_for_path(GLib.build_filenamev([customDir, 'linked'])).make_symbolic_link(outsideDir, null);

    const srv = new DashboardServer({
        webDir,
        userWidgetsDir: userDir,
        getConfig: () => ({
            port,
            widgetsState: {widgets: {demo: {enabled: customEnabled}}},
        }),
        stats: null,
        media: null,
        httpSession: session,
    });

    try {
        srv.start(port);

        const clockJs = await httpGet(session, `http://127.0.0.1:${port}/widgets/clock/widget.js`);
        const clockCss = await httpGet(session, `http://127.0.0.1:${port}/widgets/clock/style.css`);
        const demoJs = await httpGet(session, `http://127.0.0.1:${port}/widgets/demo/widget.js`);
        const apiWidgets = await httpGet(session, `http://127.0.0.1:${port}/api/widgets`);
        const blockedHtml = await httpGet(session, `http://127.0.0.1:${port}/widgets/demo/evil.html`);
        const blockedSymlink = await httpGet(session, `http://127.0.0.1:${port}/widgets/demo/linked/leak.js`);
        const badTraversal = await rawHttpGet('/widgets/demo/..%2f..%2fetc/passwd', `127.0.0.1:${port}`, port);

        assertEquals(clockJs.status, 200, 'built-in widget.js served');
        assertEquals(clockCss.status, 200, 'built-in style.css served');
        assertEquals(demoJs.status, 200, 'user widget.js served');
        assertEquals(blockedHtml.status, 403, 'html inside widget folder blocked');
        assertEquals(blockedSymlink.status, 403, 'intermediate symlink directory blocked');
        assert(apiWidgets.status === 200 && JSON.parse(apiWidgets.body).valid.some(w => w.id === 'demo'), '/api/widgets lists demo');
        assert(badTraversal === 403 || badTraversal === 400 || badTraversal === 404, `widget traversal blocked (${badTraversal})`);
        assert(demoJs.csp.includes('http://127.0.0.1:9999'), 'CSP includes enabled custom widget connect origin');

        customEnabled = false;
        const disabledCfg = await httpGet(session, `http://127.0.0.1:${port}/api/config`);
        assert(!disabledCfg.csp.includes('http://127.0.0.1:9999'), 'CSP drops origin when widget disabled');

        const received = [];
        const wsMsg = Soup.Message.new('GET', `ws://127.0.0.1:${port}/ws`);
        wsMsg.get_request_headers().replace('Origin', `http://127.0.0.1:${port}`);
        const ws = await new Promise((resolve, reject) => {
            session.websocket_connect_async(wsMsg, null, [], GLib.PRIORITY_DEFAULT, null, (s, r) => {
                try {
                    resolve(s.websocket_connect_finish(r));
                } catch (e) {
                    reject(e);
                }
            });
        });
        ws.connect('message', (_c, _t, gbytes) => received.push(JSON.parse(decoder.decode(gbytes.toArray()))));

        const liveDir = GLib.build_filenamev([userDir, 'live']);
        writeFile(GLib.build_filenamev([liveDir, 'manifest.json']), JSON.stringify({id: 'live', name: 'Live', version: '1.0.0'}));
        writeFile(GLib.build_filenamev([liveDir, 'widget.js']), 'export function mount() {}\n');
        await wait(700);

        assert(received.some(m => m.t === 'config' && m.config?.widgets?.some(w => w.id === 'live')), 'live user widget triggers WS config push');
        ws.close(1000, null);
    } finally {
        srv.destroy();
        session.abort();
        removeTree(userDir);
        removeTree(outsideDir);
    }
});
