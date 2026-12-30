// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

export class PollScheduler {
    constructor(jobs) {
        this._jobs = jobs;
        this._ids = [];
    }

    start() {
        if (this._ids.length > 0)
            return;
        this._ids = this._jobs.map(({ms, run}) =>
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => (run(), GLib.SOURCE_CONTINUE)));
    }

    stop() {
        for (const id of this._ids)
            GLib.Source.remove(id);
        this._ids = [];
    }
}
