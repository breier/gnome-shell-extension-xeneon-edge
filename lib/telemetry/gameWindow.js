// SPDX-License-Identifier: GPL-2.0-or-later
import Meta from 'gi://Meta';

const EXPLICIT_GAME_RE =
    /(\.exe$|\b(steam_app_\d+|gamescope|lutris|heroic|wine|proton|prismlauncher|minecraft|retroarch|dolphin-emu|rpcs3|pcsx2|cemu|ryujinx|godot|unreal|unity)\b)/i;

const NON_GAME_RE =
    /\b(firefox|librewolf|waterfox|zen|chromium|google-chrome|chrome|brave|vivaldi|epiphany|microsoft-edge|opera|thunderbird|evolution|geary|nautilus|nemo|thunar|dolphin|code|vscodium|cursor|antigravity|zed|sublime_text|gedit|gnome-text-editor|kate|jetbrains|gnome-terminal|ptyxis|kgx|konsole|alacritty|kitty|wezterm|foot|tilix|terminator|slack|discord|vesktop|telegram|signal|element|obsidian|logseq|notion|spotify|rhythmbox|amberol|gnome-control-center|gnome-system-monitor|org\.gnome\.[a-z0-9._-]+|org\.mozilla\.[a-z0-9._-]+|org\.kde\.[a-z0-9._-]+)\b/i;

export function cleanGameTitle(win) {
    const title = String(win ? win.get_title() || '' : '').trim();
    if (title)
        return title.slice(0, 40);
    const cls = String(win ? win.get_wm_class() || win.get_wm_class_instance() || '' : '').trim();
    return cls.replace(/\.exe$/i, '').replace(/^steam_app_/i, 'Steam #').slice(0, 40) || 'Game';
}

export function classifyGameWindow(win, isDashboardWindow) {
    if (!win || win.get_window_type() !== Meta.WindowType.NORMAL)
        return 'ignore';
    if (win.minimized || !win.showing_on_its_workspace() || isDashboardWindow(win))
        return 'ignore';
    const cls = `${win.get_wm_class() || ''} ${win.get_wm_class_instance() || ''}`.trim();
    if (EXPLICIT_GAME_RE.test(cls))
        return 'explicit';
    if (NON_GAME_RE.test(cls))
        return 'ignore';
    if (win.is_fullscreen())
        return 'fullscreen';
    return 'candidate';
}
