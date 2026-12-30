// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {loadValidatedArt} from './artLoader.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const DBUS_PROPS_IFACE = 'org.freedesktop.DBus.Properties';
const DBUS_TIMEOUT_MS = 2500;
const MAX_PLAYERS = 16;

const COMMANDS = {
    playpause: 'PlayPause',
    next: 'Next',
    previous: 'Previous',
    stop: 'Stop',
};

function isCancelled(err) {
    return Boolean(err?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED));
}

function dbusCall(bus, dest, path, iface, method, params, cancellable) {
    return new Promise((resolve, reject) => {
        bus.call(
            dest,
            path,
            iface,
            method,
            params,
            null,
            Gio.DBusCallFlags.NONE,
            DBUS_TIMEOUT_MS,
            cancellable,
            (conn, res) => {
                try {
                    resolve(conn.call_finish(res));
                } catch (e) {
                    reject(e);
                }
            }
        );
    });
}

export class MprisClient {
    constructor({httpSession = null} = {}) {
        this._cancellable = new Gio.Cancellable();
        this._httpSession = httpSession;
        this._currentPlayer = null;
        this._currentArtUrl = null;
        this._polling = false;
    }

    async poll() {
        if (this._polling)
            return undefined;
        this._polling = true;
        try {
            const bus = Gio.DBus.session;
            const reply = await dbusCall(
                bus,
                'org.freedesktop.DBus',
                '/org/freedesktop/DBus',
                'org.freedesktop.DBus',
                'ListNames',
                null,
                this._cancellable
            );
            const [allNames] = reply.recursiveUnpack();
            const names = allNames.filter(n => n.startsWith(MPRIS_PREFIX)).slice(0, MAX_PLAYERS);
            if (!names.length) {
                this._currentPlayer = null;
                this._currentArtUrl = null;
                return null;
            }

            const infos = await this._queryPlayers(bus, names);
            if (!infos.length)
                return null;

            const pick =
                infos.find(i => i.props.PlaybackStatus === 'Playing') ||
                infos.find(i => i.name === this._currentPlayer) ||
                infos[0];
            this._currentPlayer = pick.name;

            const md = pick.props.Metadata || {};
            const artUrl = typeof md['mpris:artUrl'] === 'string' ? md['mpris:artUrl'] : null;
            this._currentArtUrl = artUrl;
            const artist = md['xesam:artist'];

            return {
                player: pick.name.slice(MPRIS_PREFIX.length).replace(/\.instance.*$/, ''),
                status: pick.props.PlaybackStatus || 'Stopped',
                title: String(md['xesam:title'] || ''),
                artist: Array.isArray(artist) ? artist.join(', ') : String(artist || ''),
                album: String(md['xesam:album'] || ''),
                length: Number(md['mpris:length']) || 0,
                position: Number(pick.props.Position) || 0,
                art: artUrl ? `/api/art?t=${encodeURIComponent(artUrl)}` : null,
                canControl: pick.props.CanControl !== false,
            };
        } catch (e) {
            if (!isCancelled(e))
                console.warn(`[xeneon-edge] MPRIS poll failed: ${e.message}`);
            return null;
        } finally {
            this._polling = false;
        }
    }

    async sendCommand(cmd) {
        const method = COMMANDS[cmd];
        if (!method || !this._currentPlayer)
            return;
        try {
            await dbusCall(
                Gio.DBus.session,
                this._currentPlayer,
                MPRIS_PATH,
                MPRIS_PLAYER_IFACE,
                method,
                null,
                this._cancellable
            );
        } catch (e) {
            if (!isCancelled(e))
                console.warn(`[xeneon-edge] MPRIS ${method} failed: ${e.message}`);
        }
    }

    async readCurrentArt(requestedUrl, Soup) {
        if (!this._currentArtUrl || this._currentArtUrl !== requestedUrl)
            return null;
        return loadValidatedArt({
            artUrl: this._currentArtUrl,
            httpSession: this._httpSession,
            cancellable: this._cancellable,
            Soup,
        });
    }

    destroy() {
        this._cancellable.cancel();
        this._httpSession = null;
    }

    async _queryPlayers(bus, names) {
        const infos = [];
        for (const name of names) {
            try {
                const reply = await dbusCall(
                    bus,
                    name,
                    MPRIS_PATH,
                    DBUS_PROPS_IFACE,
                    'GetAll',
                    new GLib.Variant('(s)', [MPRIS_PLAYER_IFACE]),
                    this._cancellable
                );
                const [props] = reply.recursiveUnpack();
                infos.push({name, props});
            } catch (e) {
                if (!isCancelled(e) && !e.matches?.(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN))
                    console.warn(`[xeneon-edge] MPRIS GetAll(${name}) failed: ${e.message}`);
            }
        }
        return infos;
    }
}
