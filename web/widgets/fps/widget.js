// SPDX-License-Identifier: GPL-2.0-or-later
const HISTORY_LEN = 60;
const CEILINGS = [60, 120, 144, 165, 240, 360];

export function pickCeiling(history) {
    let peak = 0;
    for (let i = 0; i < history.length; i++) {
        if (history[i] > peak)
            peak = history[i];
    }
    for (const c of CEILINGS) {
        if (peak <= c)
            return c;
    }
    return Math.ceil(peak / 60) * 60;
}

function drawFpsGraph(canvas, data, ceiling, active) {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * dpr);
    const height = Math.round(canvas.clientHeight * dpr);
    if (width <= 0 || height <= 0)
        return;
    if (canvas.width !== width)
        canvas.width = width;
    if (canvas.height !== height)
        canvas.height = height;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);

    ctx.strokeStyle = '#262d40';
    ctx.lineWidth = Math.max(1, dpr);
    for (const frac of [0.25, 0.5, 0.75]) {
        const gy = Math.round(height * frac) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(width, gy);
        ctx.stroke();
    }

    if (data.length < 2)
        return;

    const color = !active ? '#8591ab' : '#5bd98a';
    const step = width / (HISTORY_LEN - 1);
    const x0 = width - (data.length - 1) * step;
    ctx.beginPath();
    data.forEach((val, idx) => {
        const clamped = Math.min(ceiling, Math.max(0, val));
        const y = height - 2 - (clamped / ceiling) * (height - 4);
        if (idx === 0)
            ctx.moveTo(x0, y);
        else
            ctx.lineTo(x0 + idx * step, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2 * dpr;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.lineTo(width, height);
    ctx.lineTo(x0, height);
    ctx.fillStyle = `${color}26`;
    ctx.fill();
}

export function mount(el, {bus, setAvailable, iconSvg}) {
    el.innerHTML = `
    <div class="fps-head">
      <h2>${iconSvg?.(14) || ''}<span>Game FPS</span></h2>
      <span class="fps-game">Idle</span>
    </div>
    <div class="fps-readout">
      <div class="fps-main"><span class="fps-num">—</span><small class="fps-unit">FPS</small></div>
      <div class="fps-meta"><span class="fps-ms">No active game</span><span class="fps-low"></span></div>
    </div>
    <div class="fps-chart">
      <canvas></canvas>
      <span class="fps-ceil">60</span>
    </div>`;

    const gameEl = el.querySelector('.fps-game');
    const numEl = el.querySelector('.fps-num');
    const msEl = el.querySelector('.fps-ms');
    const lowEl = el.querySelector('.fps-low');
    const ceilEl = el.querySelector('.fps-ceil');
    const chartEl = el.querySelector('.fps-chart');
    const canvas = el.querySelector('canvas');
    const history = [];
    let lastCeiling = 60;
    let lastActive = false;

    const redraw = () => drawFpsGraph(canvas, history, lastCeiling, lastActive);
    const observer = new ResizeObserver(redraw);
    observer.observe(chartEl);
    setAvailable?.(false);

    bus.on('stats', msg => {
        const fpsInfo = msg?.fps;
        if (!fpsInfo)
            return;

        lastActive = Boolean(fpsInfo.active);
        setAvailable?.(lastActive);
        history.push(lastActive ? fpsInfo.fps : 0);
        if (history.length > HISTORY_LEN)
            history.shift();

        lastCeiling = pickCeiling(history);
        ceilEl.textContent = `${lastCeiling}`;
        el.classList.toggle('active', lastActive);

        if (lastActive) {
            gameEl.textContent = fpsInfo.title || 'Game';
            numEl.textContent = `${fpsInfo.fps}`;
            msEl.textContent = `${fpsInfo.frameTimeMs.toFixed(1)} ms`;
            lowEl.textContent = `1% low ${fpsInfo.low1Fps}`;
        } else {
            gameEl.textContent = 'Idle';
            numEl.textContent = '—';
            msEl.textContent = 'No active game';
            lowEl.textContent = '';
        }
        redraw();
    });

    return () => observer.disconnect();
}
