// SPDX-License-Identifier: GPL-2.0-or-later
import {createScrollChrome} from './scrollChrome.js';

const SWIPE_LOCK_PX = 18;
const MIN_STEP_SWIPE_PX = 24;
const FLICK_MS = 140;
const MAX_FLICK_CELLS = 6;
const WHEEL_SNAP_MS = 140;
const LANDSCAPE_VISIBLE_COLS = 24;
const PORTRAIT_VISIBLE_ROWS = 16;
const LANDSCAPE_JUMP_CELLS = 8;
const PORTRAIT_JUMP_CELLS = 6;

export function computeGridStep({clientSize, pad, gap, visibleCells}) {
    const inner = clientSize - 2 * pad - (visibleCells - 1) * gap;
    if (!Number.isFinite(inner) || visibleCells <= 0 || inner <= 0)
        return 0;
    return inner / visibleCells + gap;
}

export function computeSnapTarget({startScroll, currentScroll, velocity, step, maxScroll, minSwipePx = MIN_STEP_SWIPE_PX}) {
    if (!Number.isFinite(step) || step <= 0 || !Number.isFinite(maxScroll) || maxScroll <= 0)
        return 0;
    const clampedCur = Math.max(0, Math.min(maxScroll, currentScroll));
    const maxFlick = MAX_FLICK_CELLS * step;
    const flick = Math.max(-maxFlick, Math.min(maxFlick, -velocity * FLICK_MS));
    const startIdx = Math.round(startScroll / step);
    let targetIdx = Math.round((clampedCur + flick) / step);
    const delta = clampedCur - startScroll;
    if (targetIdx === startIdx && Math.abs(delta) >= minSwipePx)
        targetIdx += Math.sign(delta);
    return Math.max(0, Math.min(maxScroll, targetIdx * step));
}

export function computeJumpTarget({currentScroll, direction, step, maxScroll, jumpCells}) {
    if (!Number.isFinite(step) || step <= 0 || !Number.isFinite(maxScroll) || maxScroll <= 0 || !direction)
        return 0;
    const curIdx = Math.round(Math.max(0, Math.min(maxScroll, currentScroll)) / step);
    const targetIdx = curIdx + Math.sign(direction) * jumpCells;
    return Math.max(0, Math.min(maxScroll, targetIdx * step));
}

function findInnerScroller(target, gridEl) {
    let cur = target;
    while (cur && cur !== gridEl && cur !== document.body) {
        if (cur.scrollHeight > cur.clientHeight + 2) {
            const oy = getComputedStyle(cur).overflowY;
            if (oy === 'auto' || oy === 'scroll')
                return cur;
        }
        cur = cur.parentElement;
    }
    return null;
}

export function createGridScroller(gridEl) {
    const portraitMq = window.matchMedia('(orientation: portrait)');
    let wheelTimer = 0;
    let drag = null;

    const metrics = () => {
        const portrait = portraitMq.matches;
        const style = getComputedStyle(gridEl);
        const pad = parseFloat(portrait ? style.paddingTop : style.paddingLeft) || 0;
        const gap = parseFloat(portrait ? style.rowGap : style.columnGap) || 0;
        const clientSize = portrait ? gridEl.clientHeight : gridEl.clientWidth;
        const scrollSize = portrait ? gridEl.scrollHeight : gridEl.scrollWidth;
        const visibleCells = portrait ? PORTRAIT_VISIBLE_ROWS : LANDSCAPE_VISIBLE_COLS;
        const step = computeGridStep({clientSize, pad, gap, visibleCells});
        return {portrait, clientSize, scrollSize, maxScroll: Math.max(0, scrollSize - clientSize), step};
    };

    const getOffset = portrait => (portrait ? gridEl.scrollTop : gridEl.scrollLeft);
    const setOffset = (portrait, val) => {
        if (portrait) gridEl.scrollTop = val;
        else gridEl.scrollLeft = val;
    };
    const smoothTo = (portrait, targetPx) => {
        const clamped = Math.max(0, Math.min(metrics().maxScroll, targetPx));
        if (typeof gridEl.scrollTo === 'function')
            gridEl.scrollTo({[portrait ? 'top' : 'left']: clamped, behavior: 'smooth'});
        else
            setOffset(portrait, clamped);
    };

    const chrome = createScrollChrome({
        onJump: dir => {
            const m = metrics();
            const jumpCells = m.portrait ? PORTRAIT_JUMP_CELLS : LANDSCAPE_JUMP_CELLS;
            smoothTo(m.portrait, computeJumpTarget({currentScroll: getOffset(m.portrait), direction: dir, step: m.step, maxScroll: m.maxScroll, jumpCells}));
        },
    });

    const syncEdges = () => {
        const m = metrics();
        chrome.updateEdges({offset: getOffset(m.portrait), maxScroll: m.maxScroll});
    };
    const showScroll = () => {
        const m = metrics();
        const offset = getOffset(m.portrait);
        chrome.updateEdges({offset, maxScroll: m.maxScroll});
        chrome.showThumb({...m, offset});
    };
    const refresh = () => {
        syncEdges();
        if (typeof requestAnimationFrame === 'function')
            requestAnimationFrame(syncEdges);
    };

    gridEl.addEventListener('scroll', showScroll, {passive: true});
    window.addEventListener('resize', syncEdges, {passive: true});
    portraitMq.addEventListener('change', refresh);
    gridEl.addEventListener('wheel', ev => {
        const m = metrics();
        if (m.maxScroll <= 1) return;
        const inner = findInnerScroller(ev.target, gridEl);
        if (inner && Math.abs(ev.deltaY) >= Math.abs(ev.deltaX)) {
            const atTop = inner.scrollTop <= 0 && ev.deltaY < 0;
            const atBot = inner.scrollTop + inner.clientHeight >= inner.scrollHeight - 1 && ev.deltaY > 0;
            if (!atTop && !atBot) return;
        }
        const delta = !m.portrait && ev.deltaX === 0 ? ev.deltaY : (m.portrait ? ev.deltaY : ev.deltaX);
        if (!delta) return;
        ev.preventDefault();
        setOffset(m.portrait, Math.max(0, Math.min(m.maxScroll, getOffset(m.portrait) + delta)));
        showScroll();
        if (wheelTimer) clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => {
            wheelTimer = 0;
            const cur = metrics();
            if (cur.step > 0 && cur.maxScroll > 1)
                smoothTo(cur.portrait, Math.round(getOffset(cur.portrait) / cur.step) * cur.step);
        }, WHEEL_SNAP_MS);
    }, {passive: false});

    return {
        refresh,
        onDown(target, x, y) {
            drag = null;
            if (target?.closest?.('[data-no-scroll], .grid-edge-btn')) return;
            const m = metrics();
            const inner = findInnerScroller(target, gridEl);
            drag = {
                x0: x, y0: y, lastX: x, lastY: y, lastT: performance.now(),
                vx: 0, vy: 0, startScroll: getOffset(m.portrait),
                innerStart: inner ? inner.scrollTop : 0, inner,
                mode: null, portrait: m.portrait,
            };
        },
        onMove(x, y) {
            if (!drag) return false;
            const dx = x - drag.x0, dy = y - drag.y0;
            const now = performance.now(), dt = Math.max(1, now - drag.lastT);
            drag.vx = (x - drag.lastX) / dt; drag.vy = (y - drag.lastY) / dt;
            drag.lastX = x; drag.lastY = y; drag.lastT = now;
            if (!drag.mode) {
                if (Math.hypot(dx, dy) < SWIPE_LOCK_PX) return false;
                const horizontal = Math.abs(dx) >= Math.abs(dy);
                if (drag.inner && !horizontal) {
                    const atTop = drag.inner.scrollTop <= 0 && dy > 0;
                    const atBot = drag.inner.scrollTop + drag.inner.clientHeight >= drag.inner.scrollHeight - 1 && dy < 0;
                    if (!drag.portrait || (!atTop && !atBot)) { drag.mode = 'inner'; return true; }
                }
                if ((drag.portrait && horizontal) || (!drag.portrait && !horizontal) || metrics().maxScroll <= 1) { drag = null; return false; }
                drag.mode = 'grid';
            }
            if (drag.mode === 'inner') { drag.inner.scrollTop = drag.innerStart - dy; return true; }
            const m = metrics();
            setOffset(m.portrait, Math.max(0, Math.min(m.maxScroll, drag.startScroll - (m.portrait ? dy : dx))));
            showScroll();
            return true;
        },
        onEnd(cancelled) {
            if (!drag) return;
            const st = drag; drag = null;
            if (st.mode !== 'grid') return;
            const m = metrics(), cur = getOffset(m.portrait);
            const targetPx = cancelled
                ? (m.step > 0 ? Math.max(0, Math.min(m.maxScroll, Math.round(cur / m.step) * m.step)) : cur)
                : computeSnapTarget({startScroll: st.startScroll, currentScroll: cur, velocity: m.portrait ? st.vy : st.vx, step: m.step, maxScroll: m.maxScroll});
            smoothTo(m.portrait, targetPx);
        },
        cancel() { drag = null; },
    };
}
