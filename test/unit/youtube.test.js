// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {WidgetServices} from '../../lib/server/widgetServices.js';
import {
    extractYtInitialData,
    hasYouTubeAuthCookie,
    isValidVideoId,
    parseYouTubePageVideos,
} from '../../lib/youtube/youtubeParser.js';
import {YouTubeService, readCookieHeader} from '../../lib/youtube/youtubeService.js';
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
                },
            },
            {
                playlistVideoRenderer: {
                    videoId: 'zzzzzzzzzzz',
                    isPlayable: false,
                    title: {runs: [{text: 'Private video'}]},
                },
            },
        ],
    };
    const items = parseYouTubePageVideos(data, 10);
    assertEquals(items.length, 3, 'deduped across renderers and skips unplayable');
    assertEquals(items[0], {id: 'jfKfPfyJRdk', title: 'lofi hip hop radio', channel: 'Lofi Girl', meta: 'LIVE', duration: '', live: true}, 'live videoRenderer parsed');
    assertEquals(items[1], {id: '4xDzrJKXOOY', title: 'Synthwave Radio', channel: 'Lofi Girl', meta: '2 hours ago', duration: '12:34', live: false}, 'lockupViewModel parsed');
    assertEquals(items[2], {id: 'dQw4w9WgXcQ', title: 'Saved Later Video', channel: 'Saved Channel', meta: '5 days ago', duration: '3:33', live: false}, 'playlistVideoRenderer parsed');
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
            youtube: {configure() {}, setClientsConnected() {}, stop() {}, destroy() {}, setFeed: f => opened.push(`feed:${f}`)},
            broadcast: () => {},
            onOpenYouTube: url => opened.push(url),
        });
        assertEquals(services.openYouTube('bad-id'), false, 'invalid id blocked');
        assertEquals(services.openYouTube('jfKfPfyJRdk'), true, 'valid id forwarded');
        services.openYouTubeSignIn();
        services.setYouTubeFeed('home');
        assertEquals(opened, [
            'https://www.youtube.com/watch?v=jfKfPfyJRdk',
            'https://www.youtube.com/feed/subscriptions',
            'feed:home',
        ], 'canonical watch/signin URLs and feed switch forwarded');
        services.destroy();
    } finally {
        GLib.unlink(cookiePath);
        GLib.rmdir(tmpDir);
    }
});
