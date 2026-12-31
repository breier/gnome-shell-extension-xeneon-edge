// SPDX-License-Identifier: GPL-2.0-or-later
export const MAX_SETTINGS_PER_WIDGET = 16;
const SETTING_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const SENSOR_ID_RE = /^(auto|off|[A-Za-z0-9_.:-]{1,96})$/;

const MAX_LABEL_LEN = 48;
const MAX_DESC_LEN = 160;
const MAX_STR_SETTING_LEN = 256;
const MAX_OPTIONS = 24;

export const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function validateNumberSetting(item, base) {
    const min = item.min !== undefined ? Number(item.min) : 0;
    const max = item.max !== undefined ? Number(item.max) : 10000;
    const step = item.step !== undefined ? Number(item.step) : 1;
    const digits = item.digits !== undefined ? item.digits : 0;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min)
        return {error: `Setting "${base.key}": invalid min/max range`};
    if (!Number.isFinite(step) || step <= 0)
        return {error: `Setting "${base.key}": step must be > 0`};
    if (!Number.isInteger(digits) || digits < 0 || digits > 6)
        return {error: `Setting "${base.key}": digits must be 0..6`};
    if (typeof item.default !== 'number' || !Number.isFinite(item.default) || item.default < min || item.default > max)
        return {error: `Setting "${base.key}": default must be a number within [${min}, ${max}]`};
    return {setting: {...base, min, max, step, digits, default: item.default}};
}

function validateSelectSetting(item, base) {
    if (!Array.isArray(item.options) || item.options.length === 0 || item.options.length > MAX_OPTIONS)
        return {error: `Setting "${base.key}": options must be a non-empty array (max ${MAX_OPTIONS})`};
    const options = [];
    const values = new Set();
    for (const opt of item.options) {
        const raw = typeof opt === 'string' ? {value: opt, label: opt} : opt;
        if (!isPlainObject(raw) || typeof raw.value !== 'string' || !raw.value.length || raw.value.length > 64)
            return {error: `Setting "${base.key}": invalid option value`};
        const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, MAX_LABEL_LEN) : raw.value;
        if (values.has(raw.value))
            return {error: `Setting "${base.key}": duplicate option "${raw.value}"`};
        values.add(raw.value);
        options.push({value: raw.value, label});
    }
    if (typeof item.default !== 'string' || !values.has(item.default))
        return {error: `Setting "${base.key}": default must match one of options`};
    return {setting: {...base, options, default: item.default}};
}

export function validateSettingSchema(item, seenKeys) {
    if (!isPlainObject(item) || typeof item.key !== 'string' || !SETTING_KEY_RE.test(item.key))
        return {error: 'Each setting requires a valid alphanumeric key'};
    if (seenKeys.has(item.key))
        return {error: `Duplicate setting key "${item.key}"`};
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, MAX_LABEL_LEN) : '';
    if (!label)
        return {error: `Setting "${item.key}" requires a label`};
    const description = typeof item.description === 'string' ? item.description.trim().slice(0, MAX_DESC_LEN) : '';
    const base = {key: item.key, label, description, type: item.type};
    seenKeys.add(item.key);

    if (item.type === 'boolean') {
        if (typeof item.default !== 'boolean')
            return {error: `Setting "${item.key}": default must be boolean`};
        return {setting: {...base, default: item.default}};
    }
    if (item.type === 'number')
        return validateNumberSetting(item, base);
    if (item.type === 'string' || item.type === 'password') {
        const maxLength = item.maxLength !== undefined ? item.maxLength : 128;
        if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > MAX_STR_SETTING_LEN)
            return {error: `Setting "${item.key}": maxLength must be 1..${MAX_STR_SETTING_LEN}`};
        if (typeof item.default !== 'string' || item.default.length > maxLength)
            return {error: `Setting "${item.key}": default must be string <= ${maxLength} chars`};
        const setting = {...base, maxLength, default: item.default};
        if (item.type === 'password')
            setting.secret = true;
        return {setting};
    }
    if (item.type === 'select')
        return validateSelectSetting(item, base);
    if (item.type === 'sensor') {
        if (item.kind !== 'temp' && item.kind !== 'gpu')
            return {error: `Setting "${item.key}": sensor kind must be "temp" or "gpu"`};
        if (typeof item.default !== 'string' || !SENSOR_ID_RE.test(item.default))
            return {error: `Setting "${item.key}": invalid default sensor id`};
        return {setting: {...base, kind: item.kind, default: item.default}};
    }
    return {error: `Setting "${item.key}": unsupported type "${item.type}"`};
}

export function sanitizeWidgetSettings(schema, rawValues) {
    const out = {};
    const src = isPlainObject(rawValues) ? rawValues : {};
    for (const s of schema || []) {
        const val = src[s.key];
        if (s.type === 'boolean')
            out[s.key] = typeof val === 'boolean' ? val : s.default;
        else if (s.type === 'number')
            out[s.key] = typeof val === 'number' && Number.isFinite(val) ? Math.min(s.max, Math.max(s.min, val)) : s.default;
        else if (s.type === 'string' || s.type === 'password')
            out[s.key] = typeof val === 'string' ? val.slice(0, s.maxLength) : s.default;
        else if (s.type === 'select')
            out[s.key] = s.options.some(o => o.value === val) ? val : s.default;
        else if (s.type === 'sensor')
            out[s.key] = typeof val === 'string' && SENSOR_ID_RE.test(val) ? val : s.default;
    }
    return out;
}
