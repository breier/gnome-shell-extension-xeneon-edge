#!/usr/bin/env node
// Static CODE-QUALITY audit: newline endings, file size, empty catch, import boundaries.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const MAX_SRC_LINES = 205;
const MAX_LINE_LENGTH = 200;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_PREFIXES = ['dist/', '.git/'];
const BINARY_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.woff2', '.ico']);
const EXEMPT = new Set(['LICENSE', 'README.md', 'AGENTS.md']);
const SHELL_IMPORT = /gi:\/\/(Clutter|Meta|St|Shell)|resource:\/\/\/org\/gnome\/shell\/ui\//;
const GTK_IMPORT = /gi:\/\/(Gtk|Adw|Gdk)|extensions\/prefs\.js/;
const SHELL_FREE = ['prefs.js', 'lib/prefs/', 'lib/config/', 'lib/widgets/', 'lib/telemetry/sensorCatalog.js', 'lib/telemetry/sysfs.js'];
const SHARED_PURE = ['lib/config/', 'lib/widgets/', 'lib/telemetry/sensorCatalog.js', 'lib/telemetry/sysfs.js'];

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(ROOT, full).split(path.sep).join('/');
        if (SKIP_PREFIXES.some(p => rel.startsWith(p)))
            continue;
        if (entry.isDirectory())
            walk(full, out);
        else if (entry.isFile() && !rel.endsWith('.compiled'))
            out.push({full, rel});
    }
    return out;
}

function audit() {
    const errors = [];
    const files = walk(ROOT).sort((a, b) => a.rel.localeCompare(b.rel));
    for (const {full, rel} of files) {
        if (BINARY_EXTS.has(path.extname(rel).toLowerCase()))
            continue;
        const raw = fs.readFileSync(full);
        if (raw.length === 0 || raw[raw.length - 1] !== 0x0a || (raw.length >= 2 && raw[raw.length - 2] === 0x0a))
            errors.push(`${rel}: must end with exactly one newline`);
        const text = raw.toString('utf8');
        let lines = 0;
        for (let i = 0; i < text.length; i++) {
            if (text.charCodeAt(i) === 10)
                lines++;
        }
        if (!EXEMPT.has(rel) && !rel.startsWith('test/') && !rel.startsWith('docs/') && lines > MAX_SRC_LINES)
            errors.push(`${rel}: ${lines} lines (max ${MAX_SRC_LINES})`);
        if (!rel.endsWith('.js') && !rel.endsWith('.mjs'))
            continue;
        if (!rel.startsWith('test/')) {
            const split = text.split('\n');
            for (let i = 0; i < split.length; i++) {
                if (split[i].length > MAX_LINE_LENGTH)
                    errors.push(`${rel}:${i + 1}: ${split[i].length} chars (max ${MAX_LINE_LENGTH})`);
            }
        }
        if (/\bcatch\s*(\([^)]*\))?\s*\{\s*(\/\/[^\n]*)?\s*\}/.test(text))
            errors.push(`${rel}: empty catch block`);
        if (/\bcatch\s*\{/.test(text))
            errors.push(`${rel}: bare catch without binding`);
        if (rel.startsWith('web/')) {
            const imports = Array.from(text.matchAll(/from '([^']+)'/g), m => m[1]).join('');
            if (imports.includes('lib/'))
                errors.push(`${rel}: web modules must not import from lib/`);
        }
        const isShellFree = SHELL_FREE.some(p => rel.startsWith(p));
        const isSharedPure = SHARED_PURE.some(p => rel.startsWith(p));
        if (isShellFree && SHELL_IMPORT.test(text))
            errors.push(`${rel}: Shell import in a prefs-side module`);
        if (isSharedPure && GTK_IMPORT.test(text))
            errors.push(`${rel}: GTK import in a shared pure module`);
        else if (!isShellFree && !rel.startsWith('test/') && GTK_IMPORT.test(text))
            errors.push(`${rel}: GTK import in a shell-side module`);
    }
    return errors;
}

const problems = audit();
for (const problem of problems)
    console.log(`AUDIT ${problem}`);
console.log(problems.length ? `audit failed: ${problems.length} problem(s)` : 'audit passed');
process.exit(problems.length ? 1 : 0);
