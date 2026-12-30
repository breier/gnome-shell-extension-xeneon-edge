// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const MAX_TOUCHES = 2;

export class TouchOverlay {
    constructor({onTouch, getTouchVendor}) {
        this._onTouch = onTouch;
        this._getTouchVendor = getTouchVendor;
        this._widget = null;
        this._signals = [];
        this._slots = new Map();
        this._mouseDown = false;
        this._bounds = null;
    }

    get isActive() {
        return Boolean(this._widget?.visible);
    }

    get monitorSize() {
        return this._bounds ? {w: this._bounds.width, h: this._bounds.height} : null;
    }

    sync(active, monitorGeometry) {
        if (!active || !monitorGeometry) {
            this._slots.clear();
            this._mouseDown = false;
            this._widget?.hide();
            return;
        }
        this._bounds = monitorGeometry;
        if (!this._widget) {
            this._createWidget(monitorGeometry);
        } else {
            this._widget.set_position(monitorGeometry.x, monitorGeometry.y);
            this._widget.set_size(monitorGeometry.width, monitorGeometry.height);
        }
        this._widget.show();
    }

    destroy() {
        if (!this._widget)
            return;
        for (const id of this._signals) {
            if (GObject.signal_handler_is_connected(this._widget, id))
                this._widget.disconnect(id);
        }
        this._signals = [];
        Main.layoutManager.removeChrome(this._widget);
        this._widget.destroy();
        this._widget = null;
        this._bounds = null;
        this._slots.clear();
        this._mouseDown = false;
    }

    _createWidget(monitorGeometry) {
        const widget = new St.Widget({
            reactive: true,
            can_focus: false,
            track_hover: false,
            name: 'xeneon-edge-touch-overlay',
        });
        widget.set_position(monitorGeometry.x, monitorGeometry.y);
        widget.set_size(monitorGeometry.width, monitorGeometry.height);
        this._signals = [
            widget.connect('touch-event', (_a, e) => this._handleTouch(e)),
            widget.connect('button-press-event', (_a, e) => this._handleButton(e, 'down')),
            widget.connect('button-release-event', (_a, e) => this._handleButton(e, 'up')),
            widget.connect('motion-event', (_a, e) => this._handleButton(e, 'move')),
            widget.connect('scroll-event', () => Clutter.EVENT_STOP),
        ];
        this._widget = widget;
        Main.layoutManager.addTopChrome(widget, {
            trackFullscreen: false,
        });
    }

    _normalizeCoords(event) {
        const b = this._bounds;
        if (!b || b.width <= 0 || b.height <= 0)
            return [0, 0];
        const [x, y] = event.get_coords();
        return [
            Math.min(1, Math.max(0, (x - b.x) / b.width)),
            Math.min(1, Math.max(0, (y - b.y) / b.height)),
        ];
    }

    _handleTouch(event) {
        const type = event.type();
        const T = Clutter.EventType;
        if (type !== T.TOUCH_BEGIN && type !== T.TOUCH_UPDATE && type !== T.TOUCH_END && type !== T.TOUCH_CANCEL)
            return Clutter.EVENT_STOP;

        const slot = event.get_event_sequence()?.get_slot() ?? 0;
        const [x, y] = this._normalizeCoords(event);

        if (type === T.TOUCH_BEGIN) {
            if (this._slots.has(slot)) {
                this._onTouch({t: 'touch', ph: 'cancel', id: this._slots.get(slot), x, y, src: 'touch'});
                this._slots.delete(slot);
            }
            if (this._slots.size >= MAX_TOUCHES)
                return Clutter.EVENT_STOP;
            const used = new Set(this._slots.values());
            const id = used.has(0) ? 1 : 0;
            this._slots.set(slot, id);
            this._onTouch({t: 'touch', ph: 'down', id, x, y, src: 'touch'});
            return Clutter.EVENT_STOP;
        }

        const id = this._slots.get(slot);
        if (id === undefined)
            return Clutter.EVENT_STOP;
        const ph = type === T.TOUCH_UPDATE ? 'move' : type === T.TOUCH_END ? 'up' : 'cancel';
        this._onTouch({t: 'touch', ph, id, x, y, src: 'touch'});
        if (ph !== 'move')
            this._slots.delete(slot);
        return Clutter.EVENT_STOP;
    }

    _handleButton(event, ph) {
        const dev = event.get_source_device();
        const emulated = (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED) !== 0;
        const touchVendor = this._getTouchVendor();
        const fromPanel = Boolean(touchVendor) && dev?.get_vendor_id()?.toLowerCase() === touchVendor;
        if (emulated || fromPanel || dev?.get_device_type() === Clutter.InputDeviceType.TOUCHSCREEN_DEVICE)
            return Clutter.EVENT_STOP;

        if (ph === 'down') {
            if (event.get_button() !== 1)
                return Clutter.EVENT_STOP;
            this._mouseDown = true;
        } else if (!this._mouseDown) {
            return Clutter.EVENT_STOP;
        } else if (ph === 'up') {
            if (event.get_button() !== 1)
                return Clutter.EVENT_STOP;
            this._mouseDown = false;
        }

        const [x, y] = this._normalizeCoords(event);
        this._onTouch({t: 'touch', ph, id: 0, x, y, src: 'mouse'});
        return Clutter.EVENT_STOP;
    }
}
