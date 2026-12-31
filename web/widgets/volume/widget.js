// SPDX-License-Identifier: GPL-2.0-or-later
const ECHO_HOLD_MS = 700;

export function mount(el, {bus, signal}) {
    el.innerHTML = `<div class="vol-wrap">
    <div class="pct">–</div>
    <div class="slider" data-press data-no-scroll><i></i></div>
    <button class="mute" aria-label="Mute">🔊</button>
    </div>`;

    const slider = el.querySelector('.slider');
    const fill = slider.querySelector('i');
    const pct = el.querySelector('.pct');
    const mute = el.querySelector('.mute');
    let value = 0;
    let dragging = false;
    let holdUntil = 0;

    const paint = muted => {
        const pctStr = `${Math.min(1, value) * 100}%`;
        fill.style.height = pctStr;
        fill.style.setProperty('--vol-pct', pctStr);
        pct.textContent = `${Math.round(value * 100)}%`;
        el.classList.toggle('muted', Boolean(muted));
        mute.textContent = muted || value === 0 ? '🔇' : value < 0.5 ? '🔉' : '🔊';
    };

    const setFromEvent = event => {
        const rect = slider.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0)
            return;
        const horizontal = rect.width > rect.height;
        const raw = horizontal
            ? (event.clientX - rect.left) / rect.width
            : 1 - (event.clientY - rect.top) / rect.height;
        value = Math.min(1, Math.max(0, raw));
        holdUntil = performance.now() + ECHO_HOLD_MS;
        paint(false);
        bus.send({t: 'volume', value});
    };

    slider.addEventListener('pointerdown', event => {
        dragging = true;
        if (event.isTrusted)
            slider.setPointerCapture(event.pointerId);
        setFromEvent(event);
    }, {signal});
    slider.addEventListener('pointermove', event => {
        if (dragging)
            setFromEvent(event);
    }, {signal});
    const endDrag = () => {
        dragging = false;
    };
    slider.addEventListener('pointerup', endDrag, {signal});
    slider.addEventListener('pointercancel', endDrag, {signal});
    mute.addEventListener('click', () => bus.send({t: 'mute'}), {signal});

    bus.on('volume', ({volume}) => {
        if (!volume || dragging || performance.now() < holdUntil)
            return;
        if (typeof volume.value !== 'number' || !Number.isFinite(volume.value))
            return;
        value = volume.value;
        paint(volume.muted);
    });
}
