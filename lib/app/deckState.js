// SPDX-License-Identifier: GPL-2.0-or-later
export function deriveDeckState({target, dashWindow, hasAnyWindow, kioskRunning, locked, externalTab, tabCount = 0}) {
    const hasMonitor = target.index >= 0 && !target.isSolePrimary;
    const anyWin = Boolean(hasAnyWindow ?? dashWindow);
    const dashOpen = anyWin || Boolean(kioskRunning);
    const wantTabBar = hasMonitor && anyWin && !locked && tabCount > 0;
    const wantOverlay =
        hasMonitor &&
        Boolean(dashWindow) &&
        !locked &&
        !externalTab &&
        dashWindow.get_monitor() === target.index;
    return {hasMonitor, dashOpen, wantTabBar, wantOverlay};
}
