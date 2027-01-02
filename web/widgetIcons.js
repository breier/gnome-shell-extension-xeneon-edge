// SPDX-License-Identifier: GPL-2.0-or-later
const ICONS = {
    starcitizen: {
        fill: true,
        body: '<path d="M12 3 15 10l6 6v2l-6-1.5L14 21l2 1.5L12 21l-4 1.5L10 21l-1-4.5L3 18v-2l6-6Z"/>',
    },
    discord: {
        body: '<path d="M7.5 11.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"/>' +
            '<path d="M5 7c2.2-1.4 4.5-2 7-2s4.8.6 7 2c1.2 3 1.8 6 1.5 9.5-1.8 1.4-3.7 2.2-5.8 2.5l-1-1.7' +
            'M5 7C3.8 10 3.2 13 3.5 16.5c1.8 1.4 3.7 2.2 5.8 2.5l1-1.7"/>',
    },
    fps: {
        body: '<path d="M3 16a9 9 0 1 1 18 0"/><path d="m12 16 4-5"/><circle cx="12" cy="16" r="1.2"/>',
    },
    media: {
        body: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    },
    system: {
        body: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
    },
    clock: {
        body: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    },
    volume: {
        body: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a8.5 8.5 0 0 1 0 12"/>',
    },
    youtube: {
        fill: true,
        body: '<path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 ' +
            '31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 ' +
            '2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.3 3.6-6.3 3.6Z"/>',
    },
};

export const WIDGET_ICON_IDS = Object.freeze(Object.keys(ICONS));

export function widgetIconSvg(id, size = 18) {
    const def = ICONS[id];
    if (!def) return null;
    const s = Math.max(8, Math.round(Number(size) || 18));
    const fill = def.fill ? 'currentColor' : 'none';
    const stroke = def.fill ? 'none' : 'currentColor';
    return `<svg class="w-ico" viewBox="0 0 24 24" width="${s}" height="${s}" fill="${fill}" ` +
        `stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${def.body}</svg>`;
}
