// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

const MAX_WEATHER_BYTES = 65536;
const decoder = new TextDecoder('utf-8');

export class OpenMeteoClient {
    constructor({httpSession, cancellable}) {
        this._httpSession = httpSession;
        this._cancellable = cancellable;
    }

    fetch(cfg) {
        if (!cfg.weatherEnabled || !this._httpSession)
            return Promise.resolve(null);
        if (
            !Number.isFinite(cfg.weatherLat) || cfg.weatherLat < -90 || cfg.weatherLat > 90 ||
            !Number.isFinite(cfg.weatherLon) || cfg.weatherLon < -180 || cfg.weatherLon > 180
        )
            return Promise.resolve(null);

        const tempUnit = cfg.weatherFahrenheit ? 'fahrenheit' : 'celsius';
        const windUnit = cfg.weatherFahrenheit ? 'mph' : 'kmh';
        const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(cfg.weatherLat)}` +
            `&longitude=${encodeURIComponent(cfg.weatherLon)}` +
            '&current=temperature_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m' +
            '&daily=temperature_2m_max,temperature_2m_min' +
            `&temperature_unit=${tempUnit}&wind_speed_unit=${windUnit}&timezone=auto&forecast_days=1`;
        const msg = Soup.Message.new('GET', url);

        return new Promise(resolve => {
            this._httpSession.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (sess, res) => {
                try {
                    const gbytes = sess.send_and_read_finish(res);
                    if (msg.get_status() !== 200 || gbytes.get_size() > MAX_WEATHER_BYTES) {
                        resolve(null);
                        return;
                    }
                    const data = JSON.parse(decoder.decode(gbytes.toArray()));
                    const temp = Number(data?.current?.temperature_2m);
                    const code = Number(data?.current?.weather_code);
                    const wind = Number(data?.current?.wind_speed_10m);
                    const windDir = Number(data?.current?.wind_direction_10m);
                    const max = Number(data?.daily?.temperature_2m_max?.[0]);
                    const min = Number(data?.daily?.temperature_2m_min?.[0]);
                    if (![temp, code, max, min].every(Number.isFinite)) {
                        resolve(null);
                        return;
                    }
                    resolve({
                        temp,
                        code,
                        day: Boolean(data.current.is_day),
                        wind: Number.isFinite(wind) ? wind : null,
                        windDir: Number.isFinite(windDir) ? windDir : null,
                        windUnit: cfg.weatherFahrenheit ? 'mph' : 'km/h',
                        max,
                        min,
                        unit: cfg.weatherFahrenheit ? '°F' : '°C',
                    });
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`[xeneon-edge] Weather refresh failed: ${e.message}`);
                    resolve(null);
                }
            });
        });
    }
}
