// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {WidgetServices} from '../../lib/server/widgetServices.js';
import {buildSapisidHash} from '../../lib/youtube/youtubeApi.js';
import {
    extractInnerTubeConfig,
    extractYtInitialData,
    hasYouTubeAuthCookie,
    isValidVideoId,
    parseYouTubePageVideos,
} from '../../lib/youtube/youtubeParser.js';
import {YouTubeService, readCookieHeader} from '../../lib/youtube/youtubeService.js';
import {wait} from '../fixtures.js';
import {assert, assertEquals, test} from '../harness.js';

test('youtube: hasYouTubeAuthCookie detects logged-in session cookies', () => {
    assert(hasYouTubeAuthCookie('PREF=tz=UTC; SAPISID=abc123; SID=xyz'), 'SAPISID/SID accepted');
    assert(hasYouTubeAuthCookie('__Secure-3PSID=token'), '__Secure-3PSID accepted');
    assert(hasYouTubeAuthCookie('LOGIN_INFO=info'), 'LOGIN_INFO accepted');
    assert(!hasYouTubeAuthCookie('PREF=tz=UTC; CONSENT=YES+1'), 'anonymous cookies rejected');
    assert(!hasYouTubeAuthCookie(''), 'empty header rejected');
});

test('youtube: extractYtInitialData parses balanced JSON across script markers', () => {
    const html1 = '<script>var ytInitialData = {"note":"a } b \\" { c","contents":{"ok":true}};</script>';
    assertEquals(extractYtInitialData(html1), {note: 'a } b " { c', contents: {ok: true}}, 'var marker with string braces');
    const html2 = '<script>window["ytInitialData"] = {"items":[1,2]};</script>';
    assertEquals(extractYtInitialData(html2), {items: [1, 2]}, 'window bracket marker');
    assertEquals(extractYtInitialData('<html>no data</html>'), null, 'missing marker returns null');
    assertEquals(
        extractInnerTubeConfig('{"INNERTUBE_API_KEY":"k123","INNERTUBE_CLIENT_VERSION":"2.20261222.00.00"}'),
        {apiKey: 'k123', clientVersion: '2.20261222.00.00'},
        'extracts InnerTube apiKey and clientVersion'
    );
});

test('youtube: buildSapisidHash derives SAPISIDHASH authorization header', () => {
    const hash = buildSapisidHash('PREF=1; SAPISID=secret123; SID=abc', 'https://www.youtube.com', 1700000000);
    const expected = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, '1700000000 secret123 https://www.youtube.com', -1);
    assertEquals(hash, `SAPISIDHASH 1700000000_${expected}`, 'matches SHA-1 SAPISIDHASH format');
    assertEquals(buildSapisidHash('PREF=1'), '', 'returns empty without SAPISID');
});

test('youtube: parseYouTubePageVideos reads videoRenderer and lockupViewModel with dedupe', () => {
    const data = {
        contents: [
            {
                videoRenderer: {
                    videoId: 'jfKfPfyJRdk',
                    title: {runs: [{text: 'lofi hip hop radio'}]},
                    ownerText: {runs: [{text: 'Lofi Girl'}]},
                    badges: [{metadataBadgeRenderer: {label: 'LIVE'}}],
                },
            },
            {
                lockupViewModel: {
                    contentId: '4xDzrJKXOOY',
                    metadata: {
                        lockupMetadataViewModel: {
                            title: {content: 'Synthwave Radio'},
                            metadata: {
                                contentMetadataViewModel: {
                                    metadataRows: [
                                        {metadataParts: [{text: {content: 'Lofi Girl'}}]},
                                        {metadataParts: [{text: {content: '12K views'}}, {text: {content: '2 hours ago'}}]},
                                    ],
                                },
                            },
                        },
                    },
                    contentImage: {
                        thumbnailViewModel: {
                            overlays: [{
                                thumbnailBottomOverlayViewModel: {
                                    badges: [{thumbnailBadgeViewModel: {text: '12:34'}}],
                                    progressBar: {thumbnailOverlayProgressBarViewModel: {startPercent: 45}},
                                },
                            }],
                        },
                    },
                },
            },
            {
                lockupViewModel: {
                    contentId: 'abc123def45',
                    contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST',
                    metadata: {lockupMetadataViewModel: {title: {content: 'Skipped Playlist'}}},
                },
            },
            {
                videoRenderer: {
                    videoId: '4xDzrJKXOOY',
                    title: {simpleText: 'Duplicate Entry'},
                },
            },
            {
                playlistVideoRenderer: {
                    videoId: 'dQw4w9WgXcQ',
                    title: {runs: [{text: 'Saved Later Video'}]},
                    shortBylineText: {runs: [{text: 'Saved Channel'}]},
                    lengthText: {simpleText: '3:33'},
                    videoInfo: {runs: [{text: '1M views'}, {text: ' • '}, {text: '5 days ago'}]},
                    thumbnailOverlays: [
                        {thumbnailOverlayPlaybackStatusRenderer: {texts: [{runs: [{text: 'WATCHED'}]}]}},
                        {thumbnailOverlayResumePlaybackRenderer: {percentDurationWatched: 95}},
                    ],
                },
            },
            {
                lockupViewModel: {
                    contentId: '9bZkp7q19f0',
                    metadata: {lockupMetadataViewModel: {title: {content: 'Watched Lockup'}}},
                    contentImage: {
                        thumbnailViewModel: {
                            overlays: [{thumbnailOverlayProgressBarViewModel: {startPercent: 100}}],
                        },
                    },
                },
            },
            {
                playlistVideoRenderer: {
                    videoId: 'zzzzzzzzzzz',
                    isPlayable: false,
                    title: {runs: [{text: 'Private video'}]},
                },
            },
            {
                lockupViewModel: {
                    contentId: 'kJQP7kiw5Fk',
                    metadata: {lockupMetadataViewModel: {title: {content: 'Watched Badge Lockup'}}},
                    contentImage: {
                        thumbnailViewModel: {
                            overlays: [
                                {thumbnailBottomOverlayViewModel: {badges: [{thumbnailBadgeViewModel: {text: '15:00'}}], progressBar: {thumbnailOverlayProgressBarViewModel: {startPercent: 70}}}},
                                {thumbnailOverlayBadgeViewModel: {thumbnailBadges: [{thumbnailBadgeViewModel: {text: 'WATCHED'}}]}},
                            ],
                        },
                    },
                },
            },
        ],
    };
    const items = parseYouTubePageVideos(data, 10);
    assertEquals(items.length, 5, 'deduped across renderers and skips unplayable');
    assertEquals(items[0], {id: 'jfKfPfyJRdk', title: 'lofi hip hop radio', channel: 'Lofi Girl', meta: 'LIVE', duration: '', live: true, watched: false, watchedPercent: 0}, 'live videoRenderer parsed');
    assertEquals(items[1], {id: '4xDzrJKXOOY', title: 'Synthwave Radio', channel: 'Lofi Girl', meta: '2 hours ago', duration: '12:34', live: false, watched: false, watchedPercent: 45}, 'lockupViewModel parsed');
    assertEquals(items[2], {id: 'dQw4w9WgXcQ', title: 'Saved Later Video', channel: 'Saved Channel', meta: '5 days ago', duration: '3:33', live: false, watched: true, watchedPercent: 100}, 'playlistVideoRenderer parsed');
    assertEquals(items[3].watched && items[3].watchedPercent === 100, true, '100% lockup marked watched');
    assertEquals(items[4].watched && items[4].watchedPercent === 100 && items[4].duration === '15:00', true, 'WATCHED badge marks 70% lockup watched and preserves duration');
    assert(isValidVideoId('jfKfPfyJRdk') && !isValidVideoId('../evil12345'), 'video id validation');
});

test('youtube: service defaults to subscriptions, detects signed-out state, and WidgetServices validates actions', async () => {
    const tmpDir = GLib.dir_make_tmp('xeneon-yt-test-XXXXXX');
    const cookiePath = GLib.build_filenamev([tmpDir, 'cookies.sqlite']);
    try {
        const states = [];
        const opened = [];
        const yt = new YouTubeService({cookieDbPath: cookiePath, onState: s => states.push(s)});
        assertEquals(yt.snapshot().activeFeed, 'subscriptions', 'subscriptions is default feed');

        yt.configure({enabled: true, maxItems: 12});
        yt.setClientsConnected(true);
        await yt.refresh(true);
        assertEquals(yt.snapshot().signedIn, false, 'signed out when cookies.sqlite missing');
        assertEquals(yt.snapshot().items, [], 'no items when signed out');

        yt.setFeed('home');
        assertEquals(yt.snapshot().activeFeed, 'home', 'switches to home feed');
        yt.setFeed('watch_later');
        assertEquals(yt.snapshot().activeFeed, 'watch_later', 'switches to watch_later feed');
        yt.setFeed('invalid');
        assertEquals(yt.snapshot().activeFeed, 'watch_later', 'ignores invalid feed name');
        yt.destroy();

        // Write a real Soup.CookieJarDB with an auth cookie to verify temp-copy loading
        const jar = Soup.CookieJarDB.new(cookiePath, false);
        jar.add_cookie(Soup.Cookie.new('SAPISID', 'test-token', '.youtube.com', '/', 3600));
        const loaded = readCookieHeader(cookiePath, 'https://www.youtube.com/feed/subscriptions');
        assert(hasYouTubeAuthCookie(loaded), 'readCookieHeader reads auth cookie via temp copy');

        const offlineSession = {
            send_and_read_async(_m, _p, _c, cb) { cb({send_and_read_finish() { throw new Error('offline'); }}); },
            abort() {},
        };
        const ytSigned = new YouTubeService({httpSession: offlineSession, cookieDbPath: cookiePath, onState: s => states.push(s)});
        ytSigned.configure({enabled: true, maxItems: 12});
        ytSigned.setClientsConnected(true);
        await ytSigned.refresh(true);
        assertEquals(ytSigned.snapshot().signedIn, true, 'service detects signedIn=true from temp copy');
        ytSigned.destroy();

        const services = new WidgetServices({
            starCitizen: {configure() {}, setClientsConnected() {}, stop() {}, destroy() {}},
            discord: {configure() {}, setClientsConnected() {}, stop() {}, destroy() {}},
            youtube: {
                configure() {}, setClientsConnected() {}, stop() {}, destroy() {},
                setFeed: f => opened.push(`feed:${f}`),
                toggleWatchLater: id => opened.push(`wl:${id}`),
                toggleWatched: id => opened.push(`watched:${id}`),
            },
            broadcast: () => {},
            onOpenYouTube: url => opened.push(url),
        });
        assertEquals(services.openYouTube('bad-id'), false, 'invalid id blocked');
        assertEquals(services.openYouTube('jfKfPfyJRdk'), true, 'valid id forwarded');
        assertEquals(services.handleYouTubeAction('unknown', 'jfKfPfyJRdk'), false, 'unknown action blocked');
        assertEquals(services.handleYouTubeAction('watch_later', 'bad-id'), false, 'invalid action video id blocked');
        services.handleYouTubeAction('watch_later', 'jfKfPfyJRdk');
        services.handleYouTubeAction('watched', 'jfKfPfyJRdk');
        services.openYouTubeSignIn();
        services.setYouTubeFeed('home');
        assertEquals(opened, [
            'https://www.youtube.com/watch?v=jfKfPfyJRdk',
            'wl:jfKfPfyJRdk',
            'watched:jfKfPfyJRdk',
            'https://www.youtube.com/feed/subscriptions',
            'feed:home',
        ], 'canonical watch/signin URLs, actions, and feed switch forwarded');
        services.destroy();
    } finally {
        GLib.unlink(cookiePath);
        GLib.rmdir(tmpDir);
    }
});

test('youtube: toggleWatchLater and toggleWatched sync edit_playlist requests', async () => {
    const tmpDir = GLib.dir_make_tmp('xeneon-yt-wl-XXXXXX');
    const cookiePath = GLib.build_filenamev([tmpDir, 'cookies.sqlite']);
    try {
        const jar = Soup.CookieJarDB.new(cookiePath, false);
        jar.add_cookie(Soup.Cookie.new('SAPISID', 'wl-secret', '.youtube.com', '/', 3600));
        const requests = [];
        const encoder = new TextEncoder();
        const subsHtml = '<script>"INNERTUBE_API_KEY":"key1","INNERTUBE_CLIENT_VERSION":"2.20261222.00.00";' +
            'var ytInitialData = {"contents":[{"videoRenderer":{"videoId":"jfKfPfyJRdk","title":{"simpleText":"LoFi"}}}]}</script>';
        const wlHtml = '<script>var ytInitialData = {"contents":[]}</script>';
        const mockSession = {
            send_and_read_async(msg, _prio, _canc, cb) {
                const uri = msg.get_uri().to_string();
                const method = msg.get_method();
                requests.push({method, uri, auth: msg.get_request_headers().get_one('Authorization') || ''});
                msg.get_status = () => 200;
                const payload = method === 'POST' ? '{}' : (uri.includes('list=WL') ? wlHtml : subsHtml);
                cb({send_and_read_finish: () => GLib.Bytes.new(encoder.encode(payload))});
            },
            abort() {},
        };
        const yt = new YouTubeService({httpSession: mockSession, cookieDbPath: cookiePath, onState: () => {}});
        yt.configure({enabled: true, maxItems: 12});
        yt.setClientsConnected(true);
        await wait(30);
        assertEquals(yt.snapshot().items[0].inWatchLater, false, 'starts not in Watch Later');

        const added = await yt.toggleWatchLater('jfKfPfyJRdk');
        assertEquals(added, true, 'add to Watch Later succeeds');
        assertEquals(yt.snapshot().items[0].inWatchLater, true, 'item flagged inWatchLater');

        await yt.toggleWatched('jfKfPfyJRdk');
        assertEquals(yt.snapshot().items[0].watched, true, 'item marked watched');
        assertEquals(yt.snapshot().items[0].inWatchLater, false, 'marking watched removes from Watch Later');

        const posts = requests.filter(r => r.method === 'POST');
        assertEquals(posts.length, 2, 'sent add and auto-remove edit_playlist POSTs');
        assert(posts.every(p => p.uri.includes('/youtubei/v1/browse/edit_playlist?key=key1') && p.auth.startsWith('SAPISIDHASH ')), 'POSTs target edit_playlist with SAPISIDHASH');
        yt.destroy();
    } finally {
        GLib.unlink(cookiePath);
        GLib.rmdir(tmpDir);
    }
});

test('youtube: manual watched overrides persist across service restarts and reject symlinks', async () => {
    const tmpDir = GLib.dir_make_tmp('xeneon-yt-persist-XXXXXX');
    const cookiePath = GLib.build_filenamev([tmpDir, 'cookies.sqlite']);
    const storePath = GLib.build_filenamev([tmpDir, 'youtube-watched.json']);
    const symPath = GLib.build_filenamev([tmpDir, 'symlink-watched.json']);
    try {
        const jar = Soup.CookieJarDB.new(cookiePath, false);
        jar.add_cookie(Soup.Cookie.new('SAPISID', 'persist-secret', '.youtube.com', '/', 3600));
        const encoder = new TextEncoder();
        const subsHtml = '<script>var ytInitialData = {"contents":[' +
            '{"videoRenderer":{"videoId":"jfKfPfyJRdk","title":{"simpleText":"Partial"},"thumbnailOverlays":[{"thumbnailOverlayResumePlaybackRenderer":{"percentDurationWatched":70}}]}},' +
            '{"videoRenderer":{"videoId":"4xDzrJKXOOY","title":{"simpleText":"Second"},"thumbnailOverlays":[{"thumbnailOverlayResumePlaybackRenderer":{"percentDurationWatched":60}}]}}' +
            ']}</script>';
        const wlHtml = '<script>var ytInitialData = {"contents":[]}</script>';
        const makeSession = () => ({
            send_and_read_async(msg, _prio, _canc, cb) {
                const uri = msg.get_uri().to_string();
                msg.get_status = () => 200;
                const payload = uri.includes('list=WL') ? wlHtml : subsHtml;
                cb({send_and_read_finish: () => GLib.Bytes.new(encoder.encode(payload))});
            },
            abort() {},
        });

        const yt1 = new YouTubeService({httpSession: makeSession(), cookieDbPath: cookiePath, watchedStorePath: storePath, onState: () => {}});
        yt1.configure({enabled: true, maxItems: 12});
        yt1.setClientsConnected(true);
        await wait(30);
        assertEquals(yt1.snapshot().items[0].watched, false, '70% video starts unwatched');
        assertEquals(yt1.snapshot().items[0].watchedPercent, 70, '70% progress preserved');
        await Promise.all([yt1.toggleWatched('jfKfPfyJRdk'), yt1.toggleWatched('4xDzrJKXOOY')]);
        assertEquals(yt1.snapshot().items[0].watched, true, 'first video marked watched on yt1');
        assertEquals(yt1.snapshot().items[1].watched, true, 'second video marked watched on yt1');
        yt1.destroy();

        const yt2 = new YouTubeService({httpSession: makeSession(), cookieDbPath: cookiePath, watchedStorePath: storePath, onState: () => {}});
        yt2.configure({enabled: true, maxItems: 12});
        yt2.setClientsConnected(true);
        await wait(30);
        assertEquals(yt2.snapshot().items[0].watched, true, 'first manual watched persisted across restart');
        assertEquals(yt2.snapshot().items[1].watched, true, 'concurrent second manual watched persisted across restart');
        assertEquals(yt2.snapshot().items[0].watchedPercent, 100, 'persisted watched reports 100%');
        await yt2.toggleWatched('jfKfPfyJRdk');
        yt2.destroy();

        const yt3 = new YouTubeService({httpSession: makeSession(), cookieDbPath: cookiePath, watchedStorePath: storePath, onState: () => {}});
        yt3.configure({enabled: true, maxItems: 12});
        yt3.setClientsConnected(true);
        await wait(30);
        assertEquals(yt3.snapshot().items[0].watched, false, 'toggling back to unwatched persists across restart');
        yt3.destroy();

        Gio.File.new_for_path(symPath).make_symbolic_link(storePath, null);
        const ytSym = new YouTubeService({httpSession: makeSession(), cookieDbPath: cookiePath, watchedStorePath: symPath, onState: () => {}});
        ytSym.configure({enabled: true, maxItems: 12});
        ytSym.setClientsConnected(true);
        await wait(30);
        await ytSym.toggleWatched('jfKfPfyJRdk');
        assertEquals(ytSym.snapshot().items[0].watched, true, 'in-memory toggle works even if store is symlink');
        ytSym.destroy();
    } finally {
        for (const p of [symPath, storePath, cookiePath]) GLib.unlink(p);
        GLib.rmdir(tmpDir);
    }
});
