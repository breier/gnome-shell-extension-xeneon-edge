// SPDX-License-Identifier: GPL-2.0-or-later
import {createGridScroller} from './gridScroll.js';
import {initTouch} from './touch.js';
import {WidgetHost} from './widgetHost.js';

const MIN_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 8000;
const REPLAY_TOPICS = new Set(['bridge', 'server', 'stats', 'media', 'volume', 'weather', 'config', 'starcitizen', 'discord', 'youtube']);

const handlers = new Map();
const lastMessages = new Map();
let socket = null;
let reconnectDelay = MIN_RECONNECT_MS;

function safeInvoke(type, fn, msg) {
    try {
        fn(msg);
    } catch (err) {
        console.warn(`Listener for "${type}" failed: ${err.message}`);
    }
}

const bus = {
    on(type, fn) {
        let set = handlers.get(type);
        if (!set) {
            set = new Set();
            handlers.set(type, set);
        }
        set.add(fn);
        if (REPLAY_TOPICS.has(type) && lastMessages.has(type))
            safeInvoke(type, fn, lastMessages.get(type));
        return () => set.delete(fn);
    },
    emit(type, msg) {
        if (REPLAY_TOPICS.has(type))
            lastMessages.set(type, msg);
        const set = handlers.get(type);
        if (!set)
            return;
        for (const fn of Array.from(set))
            safeInvoke(type, fn, msg);
    },
    send(obj) {
        if (socket?.readyState === WebSocket.OPEN)
            socket.send(JSON.stringify(obj));
    },
};

function connect() {
    socket = new WebSocket(`ws://${location.host}/ws`);
    socket.onopen = () => {
        reconnectDelay = MIN_RECONNECT_MS;
        bus.emit('server', {connected: true});
    };
    socket.onmessage = event => {
        if (typeof event.data !== 'string')
            return;
        try {
            const msg = JSON.parse(event.data);
            if (msg && typeof msg.t === 'string')
                bus.emit(msg.t, msg);
        } catch (err) {
            console.warn(`Invalid WebSocket payload: ${err.message}`);
        }
    };
    socket.onclose = () => {
        bus.emit('server', {connected: false});
        setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(MAX_RECONNECT_MS, reconnectDelay * 2);
    };
}

function readInitialConfig() {
    const raw = document.getElementById('config')?.textContent || '{}';
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
        console.error(`Invalid inline config: ${err.message}`);
        return {};
    }
}

const initialConfig = readInitialConfig();
const initialOrigins = new Set(initialConfig.connectOrigins || []);
document.title = 'Xeneon Edge Dashboard';

const gridEl = document.getElementById('grid');
const scroller = createGridScroller(gridEl);
initTouch(bus, scroller);

const host = new WidgetHost(gridEl, bus, initialConfig, () => scroller.refresh());
host.reconcile(initialConfig);
scroller.refresh();

bus.on('config', ({config}) => {
    if (!config)
        return;
    const nextOrigins = config.connectOrigins || [];
    if (nextOrigins.some(origin => !initialOrigins.has(origin))) {
        location.reload();
        return;
    }
    host.reconcile(config);
    scroller.refresh();
});

connect();
