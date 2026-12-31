// SPDX-License-Identifier: GPL-2.0-or-later
import {MAX_SETTINGS_PER_WIDGET, sanitizeWidgetSettings, validateSettingSchema} from './widgetSettings.js';

export {MAX_SETTINGS_PER_WIDGET, SETTING_KEY_RE, sanitizeWidgetSettings, validateSettingSchema} from './widgetSettings.js';

export const MAX_MANIFEST_BYTES = 16384;
export const MAX_CONNECT_ORIGINS = 8;
export const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const VERSION_RE = /^[0-9A-Za-z._-]{1,24}$/;
export const REL_PATH_RE = /^[A-Za-z0-9_./-]{1,128}$/;

export const GRID_SPEC = {
    landscape: {cols: 24, maxCols: 48, rows: 8, maxRows: 8},
    portrait: {cols: 4, maxCols: 4, rows: 16, maxRows: 32},
};

const MAX_NAME_LEN = 48;
const MAX_DESC_LEN = 160;
const MAX_AUTHOR_LEN = 48;
const LOCALHOST_ORIGIN_RE = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::([0-9]{1,5}))?$/i;

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function isSafeRelativePath(p) {
    if (typeof p !== 'string' || p.includes('\0') || p.startsWith('/') || !REL_PATH_RE.test(p))
        return false;
    return p.split('/').every(seg => seg.length > 0 && seg !== '.' && seg !== '..');
}

export function isAllowedLocalhostOrigin(str) {
    if (typeof str !== 'string')
        return false;
    const match = LOCALHOST_ORIGIN_RE.exec(str);
    if (!match)
        return false;
    if (match[3] !== undefined) {
        const port = Number(match[3]);
        if (!Number.isInteger(port) || port < 1 || port > 65535)
            return false;
    }
    return true;
}

function validateRect(rect, label) {
    if (!isPlainObject(rect))
        return {error: `defaultLayout.${label} must be an object`};
    const {x, y, w, h} = rect;
    if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1)
        return {error: `defaultLayout.${label} requires integers x>=0, y>=0, w>=1, h>=1`};
    return {rect: {x, y, w, h}};
}

function validatePermissions(rawPerms) {
    if (rawPerms === undefined)
        return {connect: []};
    if (!isPlainObject(rawPerms))
        return {error: 'permissions must be an object'};
    const list = rawPerms.connect;
    if (list === undefined)
        return {connect: []};
    if (!Array.isArray(list) || list.length > MAX_CONNECT_ORIGINS)
        return {error: `permissions.connect must be an array (max ${MAX_CONNECT_ORIGINS})`};
    const connect = [];
    for (const origin of list) {
        if (!isAllowedLocalhostOrigin(origin))
            return {error: `permissions.connect origin not allowed: "${origin}"`};
        if (!connect.includes(origin))
            connect.push(origin);
    }
    return {connect};
}

function validateDefaultLayout(rawLayout) {
    if (rawLayout === undefined)
        return {defaultLayout: {}};
    if (!isPlainObject(rawLayout))
        return {error: 'defaultLayout must be an object'};
    const defaultLayout = {};
    for (const o of ['landscape', 'portrait']) {
        if (rawLayout[o] === undefined)
            continue;
        const res = validateRect(rawLayout[o], o);
        if (res.error)
            return {error: res.error};
        defaultLayout[o] = res.rect;
    }
    return {defaultLayout};
}

function validateSettingsList(rawSettings) {
    if (rawSettings === undefined)
        return {settings: []};
    if (!Array.isArray(rawSettings) || rawSettings.length > MAX_SETTINGS_PER_WIDGET)
        return {error: `settings must be an array (max ${MAX_SETTINGS_PER_WIDGET})`};
    const settings = [];
    const seenKeys = new Set();
    for (const item of rawSettings) {
        const res = validateSettingSchema(item, seenKeys);
        if (res.error)
            return {error: res.error};
        settings.push(res.setting);
    }
    return {settings};
}

export function validateManifest(rawObj, {dirName, hasFile}) {
    if (typeof dirName !== 'string' || !ID_RE.test(dirName))
        return {ok: false, error: `Invalid widget folder name "${dirName}"`};
    if (!isPlainObject(rawObj))
        return {ok: false, error: 'manifest.json must be a JSON object'};
    if (rawObj.id !== dirName)
        return {ok: false, error: `manifest.id "${rawObj.id}" must match folder name "${dirName}"`};
    const name = typeof rawObj.name === 'string' ? rawObj.name.trim().slice(0, MAX_NAME_LEN) : '';
    if (!name)
        return {ok: false, error: 'manifest.name is required'};
    if (typeof rawObj.version !== 'string' || !VERSION_RE.test(rawObj.version))
        return {ok: false, error: 'manifest.version must be a short version string'};

    const entry = rawObj.entry !== undefined ? rawObj.entry : 'widget.js';
    if (!isSafeRelativePath(entry) || !entry.endsWith('.js') || !hasFile(entry))
        return {ok: false, error: `Entry script "${entry}" is missing or invalid`};

    let style = null;
    if (rawObj.style !== undefined && rawObj.style !== null) {
        if (!isSafeRelativePath(rawObj.style) || !rawObj.style.endsWith('.css') || !hasFile(rawObj.style))
            return {ok: false, error: `Stylesheet "${rawObj.style}" is missing or invalid`};
        style = rawObj.style;
    } else if (rawObj.style === undefined && hasFile('style.css')) {
        style = 'style.css';
    }

    const minSize = {w: 1, h: 1};
    if (rawObj.minSize !== undefined) {
        if (!isPlainObject(rawObj.minSize) || !Number.isInteger(rawObj.minSize.w) || !Number.isInteger(rawObj.minSize.h) || rawObj.minSize.w < 1 || rawObj.minSize.h < 1)
            return {ok: false, error: 'minSize requires positive integers w and h'};
        minSize.w = rawObj.minSize.w;
        minSize.h = rawObj.minSize.h;
    }

    const layoutRes = validateDefaultLayout(rawObj.defaultLayout);
    if (layoutRes.error)
        return {ok: false, error: layoutRes.error};
    const permsRes = validatePermissions(rawObj.permissions);
    if (permsRes.error)
        return {ok: false, error: permsRes.error};
    const settingsRes = validateSettingsList(rawObj.settings);
    if (settingsRes.error)
        return {ok: false, error: settingsRes.error};

    return {
        ok: true,
        manifest: {
            id: dirName,
            name,
            version: rawObj.version,
            description: typeof rawObj.description === 'string' ? rawObj.description.trim().slice(0, MAX_DESC_LEN) : '',
            author: typeof rawObj.author === 'string' ? rawObj.author.trim().slice(0, MAX_AUTHOR_LEN) : '',
            defaultEnabled: typeof rawObj.defaultEnabled === 'boolean' ? rawObj.defaultEnabled : true,
            entry,
            style,
            minSize,
            defaultLayout: layoutRes.defaultLayout,
            permissions: {connect: permsRes.connect},
            settings: settingsRes.settings,
        },
    };
}
