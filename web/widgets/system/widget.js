// SPDX-License-Identifier: GPL-2.0-or-later
const HISTORY_LEN = 60;
const BAR_WARN_PCT = 65;
const BAR_CRIT_PCT = 85;
export const NET_CEILING_MBPS = 100;

export function barLevel(pct) {
    const val = Number(pct) || 0;
    if (val >= BAR_CRIT_PCT) return 'bad';
    if (val >= BAR_WARN_PCT) return 'warn';
    return '';
}

export function bytesPerSecToMbps(bytesPerSec) {
    return Math.max(0, ((Number(bytesPerSec) || 0) * 8) / 1e6);
}

export function formatMbps(mbps) {
    const clamped = Math.max(0, Number(mbps) || 0);
    if (clamped >= 100) return `${Math.round(clamped)} Mbps`;
    if (clamped >= 10) return `${clamped.toFixed(1)} Mbps`;
    return `${clamped.toFixed(2)} Mbps`;
}

const formatGiB = bytes => (bytes / 2 ** 30).toFixed(1);
const formatCapacity = bytes => bytes >= 2 ** 40 ? `${(bytes / 2 ** 40).toFixed(1)} TB` : `${Math.round(bytes / 2 ** 30)} GB`;

function prepareCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * dpr);
    const height = Math.round(canvas.clientHeight * dpr);
    if (width <= 0 || height <= 0) return null;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);
    return {ctx, width, height, dpr};
}

function strokeSeries(ctx, width, height, dpr, data, ceiling, color, fillAlpha) {
    if (data.length < 2) return;
    const step = width / (HISTORY_LEN - 1);
    const x0 = width - (data.length - 1) * step;
    ctx.beginPath();
    data.forEach((val, idx) => {
        const y = height - 2 - (Math.min(ceiling, Math.max(0, val)) / ceiling) * (height - 4);
        idx === 0 ? ctx.moveTo(x0, y) : ctx.lineTo(x0 + idx * step, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * dpr;
    ctx.lineJoin = 'round';
    ctx.stroke();
    if (!fillAlpha) return;
    ctx.lineTo(width, height);
    ctx.lineTo(x0, height);
    ctx.fillStyle = `${color}${fillAlpha}`;
    ctx.fill();
}

function drawSparkline(canvas, data, color) {
    const surface = prepareCanvas(canvas);
    if (surface) strokeSeries(surface.ctx, surface.width, surface.height, surface.dpr, data, 100, color, '28');
}

function drawNetGraph(canvas, downMbps, upMbps, ceiling) {
    const surface = prepareCanvas(canvas);
    if (!surface) return;
    const {ctx, width, height, dpr} = surface;
    ctx.strokeStyle = '#262d40';
    ctx.lineWidth = Math.max(1, dpr);
    const midY = Math.round(height * 0.5) + 0.5;
    ctx.beginPath(); ctx.moveTo(0, midY); ctx.lineTo(width, midY); ctx.stroke();
    strokeSeries(ctx, width, height, dpr, upMbps, ceiling, '#ffcf3f', '18');
    strokeSeries(ctx, width, height, dpr, downMbps, ceiling, '#4fd1c5', '22');
}

export function mount(el, ctx) {
    let netCeiling = Number(ctx.settings?.netCeilingMbps) || NET_CEILING_MBPS;
    el.innerHTML = `
    <h2>${ctx.iconSvg?.(14) || ''}<span>System</span></h2>
    <div class="stat-group" data-grp="cpu">
      <div class="stat" data-k="cpu"><span class="lbl">CPU</span><div class="spark"><canvas></canvas></div><span class="val"><b class="num"></b></span></div>
      <div class="stat" data-k="cpu-temp"><span class="lbl">TEMP</span><div class="spark"><canvas></canvas></div><span class="val"><b class="num"></b></span></div>
    </div>
    <div class="stat-group" data-grp="gpu">
      <div class="stat" data-k="gpu"><span class="lbl">GPU</span><div class="spark"><canvas></canvas></div><span class="val"><b class="num"></b></span></div>
      <div class="stat" data-k="gpu-temp"><span class="lbl">TEMP</span><div class="spark"><canvas></canvas></div><span class="val"><b class="num"></b></span></div>
    </div>
    <div class="stat-group" data-grp="mem">
      <div class="stat" data-k="mem"><span class="lbl">RAM</span><div class="bar"><i></i></div><span class="val"><b class="num"></b><small class="sub"></small></span></div>
      <div class="stat" data-k="swap"><span class="lbl">SWAP</span><div class="bar"><i></i></div><span class="val"><b class="num"></b><small class="sub"></small></span></div>
    </div>
    <div class="stat-group" data-grp="disk">
      <div class="stat" data-k="disk"><span class="lbl">DISK</span><div class="bar"><i></i></div><span class="val"><b class="num"></b><small class="sub"></small></span></div>
    </div>
    <div class="stat-group" data-grp="net">
      <div class="stat" data-k="net">
        <span class="lbl">NET</span>
        <div class="spark"><canvas></canvas><span class="net-ceil"></span></div>
        <span class="val net-val"><span class="net-down">↓ 0.00 Mbps</span><span class="net-up">↑ 0.00 Mbps</span></span>
      </div>
    </div>`;

    const bindRow = key => {
        const row = el.querySelector(`[data-k="${key}"]`);
        return {
            row, canvas: row.querySelector('canvas'), bar: row.querySelector('.bar > i'),
            num: row.querySelector('.num'), sub: row.querySelector('.sub'),
            down: row.querySelector('.net-down'), up: row.querySelector('.net-up'), ceil: row.querySelector('.net-ceil'),
        };
    };
    const gpuGroup = el.querySelector('[data-grp="gpu"]');
    const rows = {
        cpu: bindRow('cpu'), cpuTemp: bindRow('cpu-temp'), gpu: bindRow('gpu'), gpuTemp: bindRow('gpu-temp'),
        mem: bindRow('mem'), swap: bindRow('swap'), disk: bindRow('disk'), net: bindRow('net'),
    };
    const hist = {cpu: [], cpuTemp: [], gpu: [], gpuTemp: [], netDown: [], netUp: []};
    const updateCeilLabel = () => { rows.net.ceil.textContent = `${Math.round(netCeiling)}M`; };
    const redrawGraphs = () => {
        drawSparkline(rows.cpu.canvas, hist.cpu, '#ffcf3f');
        if (!rows.cpuTemp.row.hidden) drawSparkline(rows.cpuTemp.canvas, hist.cpuTemp, '#ff9f43');
        if (!rows.gpu.row.hidden) drawSparkline(rows.gpu.canvas, hist.gpu, '#4fd1c5');
        if (!rows.gpuTemp.row.hidden) drawSparkline(rows.gpuTemp.canvas, hist.gpuTemp, '#5bd98a');
        drawNetGraph(rows.net.canvas, hist.netDown, hist.netUp, netCeiling);
    };
    const pushSample = (key, val) => {
        hist[key].push(val ?? 0);
        if (hist[key].length > HISTORY_LEN) hist[key].shift();
    };
    const setBar = (barEl, pct) => {
        barEl.style.width = `${Math.max(0, Math.min(100, Number(pct) || 0))}%`;
        barEl.className = barLevel(pct);
    };

    updateCeilLabel();
    const observer = new ResizeObserver(redrawGraphs);
    observer.observe(el);

    let prevSensors = {cpu: ctx.settings?.cpuTempSensor, gpu: ctx.settings?.gpuLoadSensor, gpuTemp: ctx.settings?.gpuTempSensor};
    ctx.onSettings(next => {
        netCeiling = Number(next?.netCeilingMbps) || NET_CEILING_MBPS;
        if (next?.cpuTempSensor !== prevSensors.cpu) hist.cpuTemp.length = 0;
        if (next?.gpuLoadSensor !== prevSensors.gpu) hist.gpu.length = 0;
        if (next?.gpuTempSensor !== prevSensors.gpuTemp) hist.gpuTemp.length = 0;
        prevSensors = {cpu: next?.cpuTempSensor, gpu: next?.gpuLoadSensor, gpuTemp: next?.gpuTempSensor};
        updateCeilLabel();
        redrawGraphs();
    });

    ctx.bus.on('stats', stats => {
        if (!stats?.cpu || !stats?.mem || !stats?.net) return;
        pushSample('cpu', stats.cpu.pct);
        rows.cpu.num.textContent = `${Math.round(stats.cpu.pct)}%`;

        rows.cpuTemp.row.hidden = stats.cpu.temp == null;
        if (!rows.cpuTemp.row.hidden) {
            pushSample('cpuTemp', stats.cpu.temp);
            rows.cpuTemp.num.textContent = `${Math.round(stats.cpu.temp)}°C`;
        }
        rows.gpu.row.hidden = !(stats.gpu && stats.gpu.pct != null);
        if (!rows.gpu.row.hidden) {
            pushSample('gpu', stats.gpu.pct);
            rows.gpu.num.textContent = `${Math.round(stats.gpu.pct)}%`;
        }
        rows.gpuTemp.row.hidden = !(stats.gpu && stats.gpu.temp != null);
        if (!rows.gpuTemp.row.hidden) {
            pushSample('gpuTemp', stats.gpu.temp);
            rows.gpuTemp.num.textContent = `${Math.round(stats.gpu.temp)}°C`;
        }
        gpuGroup.hidden = rows.gpu.row.hidden && rows.gpuTemp.row.hidden;

        setBar(rows.mem.bar, stats.mem.pct);
        rows.mem.num.textContent = formatGiB(stats.mem.used);
        rows.mem.sub.textContent = `/ ${formatGiB(stats.mem.total)} GB`;

        const swapData = stats.swap || {total: 0, used: 0, pct: 0};
        setBar(rows.swap.bar, swapData.pct);
        rows.swap.num.textContent = formatGiB(swapData.used);
        rows.swap.sub.textContent = `/ ${formatGiB(swapData.total)} GB`;

        if (stats.disk) {
            setBar(rows.disk.bar, stats.disk.pct);
            rows.disk.num.textContent = `${Math.round(stats.disk.pct)}%`;
            rows.disk.sub.textContent = `${formatCapacity(stats.disk.total - stats.disk.used)} free`;
        }

        const downMbps = bytesPerSecToMbps(stats.net.down);
        const upMbps = bytesPerSecToMbps(stats.net.up);
        pushSample('netDown', downMbps);
        pushSample('netUp', upMbps);
        rows.net.down.textContent = `↓ ${formatMbps(downMbps)}`;
        rows.net.up.textContent = `↑ ${formatMbps(upMbps)}`;
        redrawGraphs();
    });

    return () => observer.disconnect();
}
