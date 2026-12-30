// SPDX-License-Identifier: GPL-2.0-or-later
export function bindSettingsReactions({config, server, displaySession, touchMapper, windows, onPortChanged, onTabsChanged}) {
    config.subscribe({
        onPort: onPortChanged,
        onTabs: onTabsChanged,
        onWidgets: () => server.pushConfig(),
        onMonitor: () => {
            displaySession.applyTouchscreenMapping();
            windows.resetAndSchedulePlacement();
        },
        onTouchscreen: () => {
            touchMapper.restore();
            displaySession.applyTouchscreenMapping();
        },
    });
}
