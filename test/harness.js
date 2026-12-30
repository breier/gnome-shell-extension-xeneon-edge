// SPDX-License-Identifier: GPL-2.0-or-later
const registry = [];

export function test(name, fn) {
    registry.push({name, fn});
}

export function assert(cond, msg) {
    if (!cond)
        throw new Error(`Assertion failed: ${msg}`);
}

export function assertEquals(actual, expected, msg) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e)
        throw new Error(`Assertion failed: ${msg}\n  expected ${e}\n  actual   ${a}`);
}

export async function runAll() {
    let failed = 0;
    for (const {name, fn} of registry) {
        try {
            await fn();
            print(`ok   ${name}`);
        } catch (e) {
            failed++;
            printerr(`FAIL ${name}: ${e.message}`);
        }
    }
    print(`${registry.length - failed}/${registry.length} tests passed`);
    return failed;
}
