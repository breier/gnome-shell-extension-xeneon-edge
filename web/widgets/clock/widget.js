// SPDX-License-Identifier: GPL-2.0-or-later
const WEATHER = [
    [[0], '☀️', '🌙', 'Clear'],
    [[1, 2], '🌤️', '☁️', 'Partly cloudy'],
    [[3], '☁️', '☁️', 'Overcast'],
    [[45, 48], '🌫️', '🌫️', 'Fog'],
    [[51, 53, 55, 56, 57], '🌦️', '🌧️', 'Drizzle'],
    [[61, 63, 65, 66, 67, 80, 81, 82], '🌧️', '🌧️', 'Rain'],
    [[71, 73, 75, 77, 85, 86], '🌨️', '🌨️', 'Snow'],
    [[95, 96, 99], '⛈️', '⛈️', 'Thunderstorm'],
];
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function compassDir(deg) {
    if (!Number.isFinite(deg))
        return '';
    return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export function formatWind(w) {
    if (!w || !Number.isFinite(w.wind))
        return '';
    const speed = `${Math.round(w.wind)} ${w.windUnit || 'km/h'}`;
    const dir = compassDir(w.windDir);
    return dir ? `${speed} ${dir}` : speed;
}

export function mount(el, ctx) {
    const {bus, config} = ctx;
    let settings = {...ctx.settings};

    el.innerHTML = `
    <i id="bridge-dot" title="Touch overlay status"></i>
    <div class="clock-wrap">
      <div class="clock-main">
        <div class="time"><span class="hm"></span><span class="sec"></span></div>
        <div class="date"></div>
      </div>
      <div class="weather" hidden><span class="wi"></span><div class="wbody"><div class="wmain"><span class="wt"></span><span class="ww" hidden></span></div><small class="wd"></small></div></div>
    </div>`;

    const hm = el.querySelector('.hm');
    const sec = el.querySelector('.sec');
    const date = el.querySelector('.date');
    const tick = () => {
        const d = new Date();
        const opts = {hour: '2-digit', minute: '2-digit'};
        if (settings.timeFormat === '24h')
            opts.hour12 = false;
        else if (settings.timeFormat === '12h')
            opts.hour12 = true;
        hm.textContent = d.toLocaleTimeString([], opts);
        sec.hidden = settings.showSeconds === false;
        sec.textContent = String(d.getSeconds()).padStart(2, '0');
        date.textContent = d.toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'});
    };
    tick();
    const timerId = setInterval(tick, 1000);

    const dot = el.querySelector('#bridge-dot');
    const state = {server: true, connected: false, overlay: false};
    const paint = () => {
        dot.className = !state.server || !state.connected ? '' : state.overlay ? 'ok' : 'warn';
        dot.title = !state.server || !state.connected
            ? 'Extension disconnected'
            : state.overlay
                ? 'Touch overlay active (focus protected)'
                : 'Connected, overlay inactive';
    };
    bus.on('bridge', m => {
        state.connected = m.connected;
        state.overlay = Boolean(m.overlay);
        paint();
    });
    bus.on('server', m => {
        state.server = m.connected;
        paint();
    });
    paint();

    const box = el.querySelector('.weather');
    let weatherCfg = config.weather;
    let lastWeather = null;

    const paintWeather = () => {
        if (!settings.weatherEnabled || !weatherCfg || !lastWeather) {
            box.hidden = true;
            return;
        }
        const row = WEATHER.find(r => r[0].includes(lastWeather.code)) || [0, '🌡️', '🌡️', ''];
        box.hidden = false;
        box.querySelector('.wi').textContent = lastWeather.day ? row[1] : row[2];
        box.querySelector('.wt').textContent = `${Math.round(lastWeather.temp)}${lastWeather.unit}`;
        const ww = box.querySelector('.ww');
        const windText = formatWind(lastWeather);
        ww.hidden = !windText;
        ww.textContent = windText;
        const label = settings.weatherLabel || weatherCfg.label || '';
        box.querySelector('.wd').textContent = `${label} · ${row[3]} · ${Math.round(lastWeather.min)}/${Math.round(lastWeather.max)}`;
    };

    ctx.onSettings(next => {
        settings = {...next};
        tick();
        paintWeather();
    });

    ctx.onConfig(next => {
        weatherCfg = next.weather;
        paintWeather();
    });

    bus.on('weather', ({weather: w}) => {
        lastWeather = w || null;
        paintWeather();
    });

    return () => clearInterval(timerId);
}
