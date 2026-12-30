// SPDX-License-Identifier: GPL-2.0-or-later
import Meta from 'gi://Meta';

const EXPLICIT_GAME_RE =
    /(\.exe$|\b(steam_app_\d+|gamescope|lutris|heroic|wine|proton|prismlauncher|minecraft|retroarch|dolphin-emu|rpcs3|pcsx2|cemu|ryujinx|godot|unreal|unity)\b)/i;

const NON_GAME_PREFIXES = [
    'org\\.gnome', 'org\\.mozilla', 'org\\.kde', 'org\\.freedesktop',
    'org\\.libreoffice', 'org\\.gimp', 'org\\.inkscape', 'org\\.blender',
    'com\\.google', 'com\\.visualstudio', 'com\\.brave', 'com\\.vivaldi',
    'com\\.jetbrains', 'com\\.discordapp', 'com\\.slack', 'com\\.spotify',
    'com\\.obsproject', 'com\\.bitwarden', 'com\\.1password', 'io\\.element', 'md\\.obsidian',
];
const NON_GAME_PREFIX_RE = new RegExp(`(?:^|\\s)(?:${NON_GAME_PREFIXES.join('|')})\\.`, 'i');

const NON_GAME_TOKENS = [
    'firefox', 'librewolf', 'waterfox', 'zen', 'chromium', 'chrome', 'brave', 'vivaldi',
    'epiphany', 'microsoft-edge', 'opera', 'thunderbird', 'evolution', 'geary',
    'nautilus', 'nemo', 'thunar', 'dolphin',
    'electron', 'vscode', 'code', 'vscodium', 'cursor', 'antigravity', 'agy', 'windsurf',
    'zed', 'sublime', 'atom', 'gedit', 'kate', 'geany', 'emacs', 'gvim', 'neovide',
    'jetbrains', 'pycharm', 'webstorm', 'clion', 'goland', 'rider', 'phpstorm', 'idea', 'android-studio',
    'gnome-terminal', 'ptyxis', 'kgx', 'konsole', 'alacritty', 'kitty', 'wezterm', 'foot', 'tilix', 'terminator', 'ghostty',
    'slack', 'discord', 'vesktop', 'telegram', 'signal', 'element', 'obsidian', 'logseq', 'notion',
    'spotify', 'rhythmbox', 'amberol', 'steam', 'steamwebhelper',
    'gimp', 'inkscape', 'krita', 'blender', 'obs', 'kdenlive', 'audacity', 'libreoffice', 'soffice',
    'evince', 'okular', 'papers', 'loupe', 'eog', 'zathura', 'vlc', 'celluloid', 'totem',
    'pavucontrol', 'easyeffects', 'bitwarden', '1password', 'keepassxc',
    'virt-manager', 'remmina', 'wireshark', 'dbeaver', 'postman', 'insomnia',
    'zoom', 'teams', 'qbittorrent', 'transmission', 'gparted', 'meld',
    'gjs', 'xdg-desktop-portal', 'gnome-shell', 'gnome-control-center', 'gnome-system-monitor', 'gnome-text-editor',
];
const NON_GAME_TOKEN_RE = new RegExp(`(?:^|[\\s._/-])(?:${NON_GAME_TOKENS.join('|')})(?:$|[\\s._/-])`, 'i');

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
    if (NON_GAME_PREFIX_RE.test(cls) || NON_GAME_TOKEN_RE.test(cls))
        return 'ignore';
    if (win.is_fullscreen())
        return 'fullscreen';
    return 'candidate';
}
