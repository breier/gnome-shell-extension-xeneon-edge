// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SIGTERM = 15;
const APP_CLASS = 'xeneon-edge';
const SAFE_LAUNCH_URL_RE = /^https?:\/\/[^\s\x00-\x1f\x7f"'<>]{1,1024}$/i;
const encoder = new TextEncoder();

const USER_JS = `user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("browser.tabs.inTitlebar", 1);
user_pref("browser.link.open_newwindow", 3);
user_pref("browser.link.open_newwindow.restriction", 2);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("startup.homepage_welcome_url", "");
user_pref("startup.homepage_welcome_url.additional", "");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.sessionstore.max_resumed_crashes", 0);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.warnOnQuit", false);
user_pref("browser.fullscreen.autohide", false);
user_pref("full-screen-api.warning.timeout", 0);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("toolkit.telemetry.enabled", false);
user_pref("browser.newtabpage.enabled", false);
user_pref("general.smoothScroll", false);
user_pref("apz.allow_zooming", false);
user_pref("browser.cache.disk.enable", false);
user_pref("extensions.pocket.enabled", false);
`;

const USER_CHROME_CSS = `#navigator-toolbox {
    display: none !important;
}
:root, body, #browser, #tabbrowser-tabbox, #tabbrowser-tabpanels, .browserContainer, .browserStack {
    min-width: 0 !important;
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    outline: 0 !important;
    box-shadow: none !important;
}
`;

const XUL_STORE_JSON = JSON.stringify({
    'chrome://browser/content/browser.xhtml': {
        'main-window': {width: '520', height: '700', sizemode: 'normal'},
    },
});

export class FirefoxKiosk {
    constructor({uuid, onExit = null}) {
        this._uuid = uuid;
        this._profileDir = GLib.build_filenamev([GLib.get_user_data_dir(), uuid, 'firefox-profile']);
        this._onExit = onExit;
        this._proc = null;
        this._cancellable = new Gio.Cancellable();
    }

    get isRunning() {
        return this._proc !== null;
    }

    launch({firefoxBinary = 'firefox', url}) {
        if (this._proc)
            return true;
        const exe = this._resolveBinary(firefoxBinary);
        this._ensureProfile(true);

        const proc = this._spawn(exe, url);
        this._proc = proc;
        proc.wait_async(this._cancellable, (p, res) => {
            this._finishWait(p, res);
            if (this._proc === p) {
                this._proc = null;
                this._onExit?.();
            }
        });
        return true;
    }

    openWindow({firefoxBinary = 'firefox', url}) {
        if (!this._proc)
            return this.launch({firefoxBinary, url});
        const exe = this._resolveBinary(firefoxBinary);
        const helper = this._spawn(exe, url);
        helper.wait_async(this._cancellable, (p, res) => this._finishWait(p, res));
        return true;
    }

    close(windows = []) {
        const list = Array.isArray(windows) ? windows : [windows];
        for (const win of list) {
            if (win && win.get_compositor_private())
                win.delete(global.get_current_time());
        }
        if (!this._proc)
            return;
        const proc = this._proc;
        this._proc = null;
        proc.send_signal(SIGTERM);
    }

    destroy(windows = []) {
        this._cancellable.cancel();
        this.close(windows);
    }

    _resolveBinary(firefoxBinary) {
        const exe = GLib.find_program_in_path(String(firefoxBinary || '').trim() || 'firefox');
        if (!exe)
            throw new Error(`Firefox executable "${firefoxBinary}" not found in PATH`);
        return exe;
    }

    _spawn(exe, url) {
        if (typeof url !== 'string' || !SAFE_LAUNCH_URL_RE.test(url))
            throw new Error(`Refusing to launch invalid URL`);
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
        });
        launcher.setenv('MOZ_ENABLE_WAYLAND', '1', false);
        launcher.setenv('MOZ_APP_REMOTINGNAME', APP_CLASS, true);
        launcher.setenv('MOZ_DBUS_REMOTE', '1', false);
        return launcher.spawnv([
            exe,
            '--profile',
            this._profileDir,
            '--class',
            APP_CLASS,
            '--name',
            APP_CLASS,
            '--disable-pinch',
            '--new-window',
            url,
        ]);
    }

    _finishWait(proc, res) {
        try {
            proc.wait_finish(res);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`[${this._uuid}] Firefox subprocess wait failed: ${e.message}`);
        }
    }

    _ensureProfile(resetWindowStore) {
        const chromeDir = GLib.build_filenamev([this._profileDir, 'chrome']);
        if (GLib.mkdir_with_parents(chromeDir, 0o700) !== 0)
            throw new Error(`Unable to create profile directory: ${chromeDir}`);

        this._writeFile(GLib.build_filenamev([this._profileDir, 'user.js']), USER_JS);
        this._writeFile(GLib.build_filenamev([chromeDir, 'userChrome.css']), USER_CHROME_CSS);

        if (resetWindowStore)
            this._writeFile(GLib.build_filenamev([this._profileDir, 'xulstore.json']), XUL_STORE_JSON);
    }

    _writeFile(path, contents) {
        Gio.File.new_for_path(path).replace_contents(
            encoder.encode(contents),
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION | Gio.FileCreateFlags.PRIVATE,
            null
        );
    }
}
