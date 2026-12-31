// SPDX-License-Identifier: GPL-2.0-or-later
export const DASHBOARD_TAB_ID = 'dashboard';
export const MAX_TABS = 8;
const MAX_RAW_BYTES = 8192;
const MAX_URL_LENGTH = 512;
export const MAX_LABEL_LENGTH = 24;
const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const URL_RE = /^https?:\/\/[^\s\x00-\x1f\x7f"'<>]+$/i;
const HOST_RE = /^https?:\/\/([^/?#:]+)/i;

export function isValidTabId(id) {
    return typeof id === 'string' && ID_RE.test(id) && id !== DASHBOARD_TAB_ID;
}

export function isValidTabUrl(url) {
    return typeof url === 'string' && url.length <= MAX_URL_LENGTH && URL_RE.test(url);
}

export function defaultTabLabel(url, fallback = 'Tab') {
    const match = HOST_RE.exec(String(url || ''));
    return (match ? match[1] : fallback).slice(0, MAX_LABEL_LENGTH);
}

export function parseTabsJson(raw) {
    if (typeof raw !== 'string' || raw.length > MAX_RAW_BYTES)
        return [];
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        console.warn(`[xeneon-edge] Invalid tabs-json: ${e.message}`);
        return [];
    }
    if (!Array.isArray(parsed))
        return [];

    const seen = new Set([DASHBOARD_TAB_ID]);
    const tabs = [];
    for (const item of parsed) {
        if (tabs.length >= MAX_TABS)
            break;
        if (!item || !ID_RE.test(item.id) || seen.has(item.id) || !isValidTabUrl(item.url))
            continue;
        const label = typeof item.label === 'string' ? item.label.trim().slice(0, MAX_LABEL_LENGTH) : '';
        const rev = Number.isInteger(item.rev) && item.rev > 0 ? item.rev : 1;
        seen.add(item.id);
        tabs.push({id: item.id, label: label || defaultTabLabel(item.url, item.id), url: item.url, rev});
    }
    return tabs;
}

export function moveTab(tabs, index, delta) {
    if (!Array.isArray(tabs) || !Number.isInteger(index) || !Number.isInteger(delta) || delta === 0)
        return Array.isArray(tabs) ? [...tabs] : [];
    const target = index + delta;
    if (index < 0 || index >= tabs.length || target < 0 || target >= tabs.length)
        return [...tabs];
    const next = [...tabs];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    return next;
}

export function diffTabs(prevTabs, nextTabs) {
    const prevById = new Map(prevTabs.map(t => [t.id, t]));
    const nextIds = new Set(nextTabs.map(t => t.id));
    const removedIds = prevTabs.filter(t => !nextIds.has(t.id)).map(t => t.id);
    const reloadTabs = nextTabs.filter(t => {
        const prev = prevById.get(t.id);
        return !prev || prev.url !== t.url || prev.rev !== t.rev;
    });
    return {removedIds, reloadTabs};
}
