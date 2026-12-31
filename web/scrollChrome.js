// SPDX-License-Identifier: GPL-2.0-or-later
const INDICATOR_HIDE_MS = 650;
const EDGE_THRESHOLD_PX = 4;

const chevronSvg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const SVG_PREV = chevronSvg('m15 6-6 6 6 6');
const SVG_NEXT = chevronSvg('m9 6 6 6-6 6');

function makeEdge(cls, label, svg, onClick) {
    const wrap = document.createElement('div');
    wrap.className = `grid-edge ${cls}`;
    const btn = document.createElement('button');
    btn.className = 'grid-edge-btn';
    btn.setAttribute('aria-label', label);
    btn.disabled = true;
    btn.innerHTML = svg;
    btn.addEventListener('click', onClick);
    wrap.appendChild(btn);
    return {wrap, btn};
}

export function createScrollChrome({onJump}) {
    const bar = document.createElement('div');
    bar.className = 'grid-scroll-bar';
    const thumb = document.createElement('div');
    thumb.className = 'grid-scroll-thumb';
    bar.appendChild(thumb);

    const prev = makeEdge('prev', 'Scroll back', SVG_PREV, () => onJump(-1));
    const next = makeEdge('next', 'Scroll forward', SVG_NEXT, () => onJump(1));
    document.body.append(bar, prev.wrap, next.wrap);

    let hideTimer = 0;

    return {
        updateEdges({offset, maxScroll}) {
            const hasOverflow = maxScroll > EDGE_THRESHOLD_PX;
            const showPrev = hasOverflow && offset > EDGE_THRESHOLD_PX;
            const showNext = hasOverflow && maxScroll - offset > EDGE_THRESHOLD_PX;
            prev.wrap.classList.toggle('visible', showPrev);
            prev.btn.disabled = !showPrev;
            next.wrap.classList.toggle('visible', showNext);
            next.btn.disabled = !showNext;
        },
        showThumb({portrait, offset, clientSize, scrollSize, maxScroll}) {
            const track = portrait ? bar.clientHeight : bar.clientWidth;
            if (maxScroll <= 1 || scrollSize <= 0 || track <= 0) {
                bar.classList.remove('visible');
                return;
            }
            const thumbSize = Math.max(24, Math.min(track, (clientSize / scrollSize) * track));
            const pos = ((track - thumbSize) * offset) / maxScroll;
            if (portrait) {
                thumb.style.height = `${thumbSize}px`;
                thumb.style.width = '100%';
                thumb.style.transform = `translateY(${pos}px)`;
            } else {
                thumb.style.width = `${thumbSize}px`;
                thumb.style.height = '100%';
                thumb.style.transform = `translateX(${pos}px)`;
            }
            bar.classList.add('visible');
            if (hideTimer) clearTimeout(hideTimer);
            hideTimer = setTimeout(() => { hideTimer = 0; bar.classList.remove('visible'); }, INDICATOR_HIDE_MS);
        },
    };
}
