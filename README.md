<p align="center">
  <img src="docs/icon.png" alt="Xeneon Edge Widgets icon" width="96">
</p>

# Xeneon Edge Widgets

GNOME Shell extension that turns an auxiliary touch display (built for the 2560×720 Corsair Xeneon Edge) into a widget dashboard. Pure GJS with no Node.js, Wine, or background service required.

- **Touch without stealing focus** (up to 2 fingers): your game or editor keeps keyboard focus while you use the built-in dashboard.
- **Widgets:** clock (with optional Open-Meteo weather), system stats (CPU load & temp, GPU load & temp, RAM, swap, disk, and a dual-line 0–100 Mbps configurable download/upload network graph), media controls (any MPRIS player), volume, live **FPS graph** for the active game, and optional **Star Citizen MFD**, **Discord**, and **YouTube** widgets (all disabled by default; Star Citizen and Discord include Demo Mode).
- **Tabs:** add extra web pages as top-level browser tabs next to the dashboard.
- Runs in an isolated chromeless Firefox profile on the touch display and hides its window icon from the dock; the top-bar icon toggles it.

<p align="center">
  <img src="docs/screenshot-horizontal.png" alt="Xeneon Edge Widgets dashboard" width="720">
</p>

<details>
  <summary>More screenshots (Portrait &amp; Preferences)</summary>
  <p align="center">
    <img src="docs/screenshot-vertical.png" alt="Portrait dashboard" width="260">
  </p>
  <p align="center">
    <img src="docs/screenshot-settings-general.png" alt="General preferences" width="420">
    <img src="docs/screenshot-settings-widgets.png" alt="Widgets preferences" width="420">
    <img src="docs/screenshot-settings-tabs.png" alt="Tabs preferences" width="420">
  </p>
</details>

## Requirements
GNOME Shell 49–51 on Wayland, Firefox.

## Install
```bash
./pack.sh --install
```
Log out and back in once, then:
```bash
gnome-extensions enable xeneon-edge@breier.github.com
```
Click the display icon in the top bar and switch **Dashboard Window** on, or enable **Open Dashboard Automatically** in **Preferences…**.

## Settings
- **Target monitor:** matched by name or EDID (default `XENEON EDGE`, shown by GNOME as `Cyrix Corporation 15"`), falling back to physical pixel resolution (rotation and fractional display scale are handled). The primary monitor is never selected by resolution fallback.
- **Touchscreen binding:** maps the configured USB touch controller ID (default `27c0:0859`) to the target monitor while enabled and restores the previous GNOME setting on disable.
- **Widgets:** *Preferences → Widgets* remembers your selected editing orientation (**Landscape** `24×8`, scrollable overflow up to `48` cols; **Portrait** `4×16`, scrollable overflow up to `32` rows), shows disabled widgets in an off-dashboard tray where you can drag widgets back and forth to enable or disable them, drag enabled widgets to rearrange or drag their edges/corners to resize (snapping to the grid and auto-stacking with no gaps or overlaps), and click any widget in the preview to inspect and edit its settings. App-dependent widgets (**Star Citizen MFD**, **Discord**, **Game FPS**, and **Media Controls**) also offer **Minimize When Unavailable**, collapsing into a circular badge at the top-left of its restored slot while unavailable so remaining widgets fill the space; tap the badge to smoothly expand or collapse it. Swipe or scroll horizontally in landscape and vertically in portrait; movement snaps to the grid, and edge arrow buttons jump forward or back when more widgets lie off-screen.
- **Custom widgets:** drop self-contained widget folders into `~/.local/share/xeneon-edge@breier.github.com/widgets/<id>/` containing:
  - `manifest.json` (`id` matching folder name, `name`, `version`, optional `defaultLayout`, `minSize`, `settings` schema, and localhost-only `permissions.connect` origins)
  - `widget.js` (`export function mount(el, ctx)` returning an optional cleanup function)
  - `style.css` (optional, scoped under `[data-widget="<id>"]`)
  New and updated folders are validated and loaded on the fly; invalid widgets are listed with error messages in *Preferences → Widgets*.
- **Tabs:** *Preferences → Tabs → Add*, enter a label and `http(s)` URL, and click **Save** to load or reload that tab. In landscape orientation, the tab bar runs vertically along the left edge with 90°-rotated labels; in portrait, it runs across the top. While an extra web tab is active, touching the page interacts with Firefox normally (so you can scroll and sign in); tapping **Dashboard** in the tab bar returns to focus-preserving widget mode.
- **Weather:** off by default; enable and set a location under *Preferences → Widgets → Clock & Weather* to use Open-Meteo.
- **Sensors:** pick specific CPU temperature, GPU load, and GPU temperature sensors (for example `edge`, `junction`, or `mem`, or discrete vs integrated GPU) under *Preferences → Widgets → System & Network*. Selections use reboot-stable device IDs and automatically fall back to **Auto** if hardware changes.
- **Star Citizen MFD:** off by default; enable under *Preferences → Widgets → Star Citizen MFD*. Turn on `server.game.telemetry.enabled = 1` (and optionally `server.game.telemetry.trigger.actions.enabled = 1`) in `LIVE/USER.cfg`, then copy the passphrase from *Options → Comms, FOIP, VR & Head Tracking → Game Telemetry Passphrase* (or pin `server.game.telemetry.passphrase` in `USER.cfg`).
- **Discord:** off by default; enable under *Preferences → Widgets → Discord*. Shows voice channel activity (active speakers float to the top), self mute/deafen, per-user local mute, live stream viewing, and a chat notifications drawer. Preview with **Demo Mode** or launch Discord with `--remote-debugging-port=9222` (configurable on `127.0.0.1`) and turn Demo Mode off.
- **YouTube:** off by default; enable under *Preferences → Widgets → YouTube*. Displays your **Subscriptions** (default), **Home**, and **Watch Later** feeds with watched/progress badges, a **Watch Later** toggle synced to YouTube, and a **Mark as watched** button (which also removes watched items from Watch Later). Tapping a video opens it in a transient **YouTube** tab. When signed out, tap **Open YouTube** to sign in once inside the Xeneon Edge Firefox profile, then return and tap Refresh.

## Privacy & Security
- The embedded HTTP/WebSocket server binds strictly to `127.0.0.1` with `Host`/`Origin` checks, strict CSP (`frame-ancestors 'none'`), and symlink-safe static serving.
- No telemetry is collected and no external requests are made unless you explicitly enable Open-Meteo weather (fetched only while a dashboard client is connected), enable and sign into YouTube (feeds and thumbnails fetched only while a dashboard client is connected), or play media with remote album artwork (fetched with SSRF protections). Discord connects strictly to loopback `127.0.0.1`.
- Secret widget fields such as the Star Citizen telemetry passphrase remain in the local GJS process and are never sent to the browser.

## Development
See [AGENTS.md](AGENTS.md) for architecture, design decisions, code-quality rules, and how to run tests.

Unofficial community extension; not affiliated with or endorsed by Corsair, Cloud Imperium Games, Discord, or Google/YouTube.

## License
GPL-2.0-or-later
