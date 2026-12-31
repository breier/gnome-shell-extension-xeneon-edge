// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import System from 'system';

import {runAll} from './harness.js';
import './unit/tabs.test.js';
import './unit/app.test.js';
import './unit/monitorFinder.test.js';
import './unit/windowGuard.test.js';
import './unit/telemetry.test.js';
import './unit/widgets.test.js';
import './unit/starcitizen.test.js';
import './unit/discord.test.js';
import './unit/youtube.test.js';
import './unit/security.test.js';
import './integration/server.test.js';

const loop = GLib.MainLoop.new(null, false);
let failed = 1;

runAll().then(count => {
    failed = count;
}).catch(e => {
    printerr(`Runner crashed: ${e.stack || e.message}`);
}).finally(() => loop.quit());

loop.run();
System.exit(failed === 0 ? 0 : 1);
