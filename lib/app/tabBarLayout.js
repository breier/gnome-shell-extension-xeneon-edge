// SPDX-License-Identifier: GPL-2.0-or-later
const MIN_BAR_THICKNESS = 40;
const MAX_BAR_THICKNESS = 54;
const BAR_THICKNESS_RATIO = 0.082;

export function computeTabBarThickness(monitorGeometry) {
    if (!monitorGeometry)
        return 0;
    const shortSide = Math.min(monitorGeometry.width, monitorGeometry.height);
    return Math.round(Math.max(MIN_BAR_THICKNESS, Math.min(MAX_BAR_THICKNESS, shortSide * BAR_THICKNESS_RATIO)));
}

export function computeTabBarLayout(monitorGeometry) {
    if (!monitorGeometry)
        return null;
    const thickness = computeTabBarThickness(monitorGeometry);
    const vertical = monitorGeometry.width > monitorGeometry.height;
    if (vertical) {
        return {
            vertical: true,
            thickness,
            bar: {
                x: monitorGeometry.x,
                y: monitorGeometry.y,
                width: thickness,
                height: monitorGeometry.height,
            },
            content: {
                x: monitorGeometry.x + thickness,
                y: monitorGeometry.y,
                width: Math.max(1, monitorGeometry.width - thickness),
                height: monitorGeometry.height,
            },
        };
    }
    return {
        vertical: false,
        thickness,
        bar: {
            x: monitorGeometry.x,
            y: monitorGeometry.y,
            width: monitorGeometry.width,
            height: thickness,
        },
        content: {
            x: monitorGeometry.x,
            y: monitorGeometry.y + thickness,
            width: monitorGeometry.width,
            height: Math.max(1, monitorGeometry.height - thickness),
        },
    };
}
