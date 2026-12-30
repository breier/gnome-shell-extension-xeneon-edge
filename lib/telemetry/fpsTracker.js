// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {classifyGameWindow, cleanGameTitle} from './gameWindow.js';

const RING_SIZE = 256;
const RING_MASK = RING_SIZE - 1;
const PROMOTE_FPS = 25;
const PROMOTE_TICKS = 2;
const DEMOTE_FPS = 10;
const DEMOTE_TICKS = 3;

export function computeFrameMetrics(frameCount, dtSec, intervals) {
    if (dtSec <= 0 || frameCount <= 0)
        return {fps: 0, frameTimeMs: 0, low1Fps: 0};
    const fps = Math.round(frameCount / dtSec);
    if (!intervals.length)
        return {fps, frameTimeMs: +(1000 / Math.max(1, fps)).toFixed(1), low1Fps: fps};

    let sum = 0;
    for (let i = 0; i < intervals.length; i++)
        sum += intervals[i];
    const frameTimeMs = +(sum / intervals.length).toFixed(1);

    const sorted = Array.from(intervals).sort((a, b) => b - a);
    const idx99 = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.01));
    const worstMs = sorted[idx99];
    const low1Fps = worstMs > 0 ? Math.min(fps, Math.round(1000 / worstMs)) : fps;
    return {fps, frameTimeMs, low1Fps};
}

export class FpsTracker {
    constructor({isDashboardWindow, getFocusedWindow, getWindowActors}) {
        this._isDashboardWindow = isDashboardWindow;
        this._getFocusedWindow = getFocusedWindow;
        this._getWindowActors = getWindowActors;

        this._targetWin = null;
        this._targetActor = null;
        this._targetKind = 'ignore';
        this._actorSignals = [];
        this._intervals = new Float64Array(RING_SIZE);
        this._writeIdx = 0;
        this._intervalCount = 0;
        this._frameCount = 0;
        this._lastFrameUs = 0;
        this._lastSampleUs = 0;
        this._highStreak = 0;
        this._lowStreak = 0;
        this._promoted = false;
    }

    sample() {
        const next = this._pickWindow();
        if (next.win !== this._targetWin || next.actor !== this._targetActor) {
            this._attach(next.win, next.actor, next.kind);
            return {
                active: next.kind === 'explicit' || next.kind === 'fullscreen',
                title: next.win && next.kind !== 'candidate' ? cleanGameTitle(next.win) : '',
                fps: 0,
                frameTimeMs: 0,
                low1Fps: 0,
            };
        }
        this._targetKind = next.kind;
        if (!this._targetWin || !this._targetActor)
            return {active: false, title: '', fps: 0, frameTimeMs: 0, low1Fps: 0};

        const nowUs = GLib.get_monotonic_time();
        const dtSec = this._lastSampleUs > 0 ? (nowUs - this._lastSampleUs) / 1e6 : 1;
        const count = this._frameCount;
        const n = Math.min(count, this._intervalCount);
        const slice = new Float64Array(n);
        for (let i = 0; i < n; i++)
            slice[i] = this._intervals[(this._writeIdx - 1 - i) & RING_MASK];

        this._frameCount = 0;
        this._intervalCount = 0;
        this._lastSampleUs = nowUs;

        const metrics = computeFrameMetrics(count, dtSec, slice);
        const active = this._evaluateActiveState(metrics.fps);
        if (!active)
            return {active: false, title: '', fps: 0, frameTimeMs: 0, low1Fps: 0};

        return {
            active: true,
            title: cleanGameTitle(this._targetWin),
            ...metrics,
        };
    }

    pause() {
        this._detach();
    }

    destroy() {
        this._detach();
    }

    _evaluateActiveState(fps) {
        if (this._targetKind === 'explicit' || this._targetKind === 'fullscreen')
            return true;
        if (fps >= PROMOTE_FPS) {
            this._highStreak++;
            this._lowStreak = 0;
            if (this._highStreak >= PROMOTE_TICKS)
                this._promoted = true;
        } else if (fps < DEMOTE_FPS) {
            this._lowStreak++;
            this._highStreak = 0;
            if (this._lowStreak >= DEMOTE_TICKS)
                this._promoted = false;
        }
        return this._promoted;
    }

    _pickWindow() {
        const focused = this._getFocusedWindow();
        const focusedKind = classifyGameWindow(focused, this._isDashboardWindow);
        if (focusedKind === 'explicit' || focusedKind === 'fullscreen')
            return {win: focused, actor: focused.get_compositor_private(), kind: focusedKind};

        let fullscreenFallback = null;
        for (const actor of this._getWindowActors()) {
            const win = actor?.meta_window ?? null;
            const kind = classifyGameWindow(win, this._isDashboardWindow);
            if (kind === 'explicit')
                return {win, actor, kind};
            if (kind === 'fullscreen' && !fullscreenFallback)
                fullscreenFallback = {win, actor, kind};
        }
        if (fullscreenFallback)
            return fullscreenFallback;

        if (focusedKind === 'candidate')
            return {win: focused, actor: focused.get_compositor_private(), kind: 'candidate'};
        return {win: null, actor: null, kind: 'ignore'};
    }

    _attach(win, actor, kind) {
        this._detach();
        if (!win || !actor)
            return;
        this._targetWin = win;
        this._targetActor = actor;
        this._targetKind = kind;
        this._lastSampleUs = GLib.get_monotonic_time();
        this._actorSignals = [
            actor.connect('damaged', () => this._onDamaged()),
            actor.connect('destroy', () => this._detach()),
        ];
    }

    _detach() {
        if (this._targetActor) {
            for (const id of this._actorSignals) {
                if (GObject.signal_handler_is_connected(this._targetActor, id))
                    this._targetActor.disconnect(id);
            }
        }
        this._actorSignals = [];
        this._targetWin = null;
        this._targetActor = null;
        this._targetKind = 'ignore';
        this._frameCount = 0;
        this._intervalCount = 0;
        this._lastFrameUs = 0;
        this._lastSampleUs = 0;
        this._highStreak = 0;
        this._lowStreak = 0;
        this._promoted = false;
    }

    _onDamaged() {
        const nowUs = GLib.get_monotonic_time();
        this._frameCount++;
        if (this._lastFrameUs > 0) {
            const dtMs = (nowUs - this._lastFrameUs) / 1000;
            if (dtMs >= 0.2 && dtMs <= 1000) {
                this._intervals[this._writeIdx & RING_MASK] = dtMs;
                this._writeIdx++;
                if (this._intervalCount < RING_SIZE)
                    this._intervalCount++;
            }
        }
        this._lastFrameUs = nowUs;
    }
}
