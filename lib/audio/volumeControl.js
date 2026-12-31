// SPDX-License-Identifier: GPL-2.0-or-later
import GObject from 'gi://GObject';

const MAX_VOLUME_RATIO = 1.5;

export class VolumeControl {
    constructor({mixer = null, onChanged = null} = {}) {
        this._mixer = mixer;
        this._onChanged = onChanged;
        this._mixerSignals = [];
        this._sink = null;
        this._sinkSignals = [];

        if (this._mixer) {
            this._mixerSignals = [
                this._mixer.connect('default-sink-changed', () => this._bindDefaultSink()),
                this._mixer.connect('state-changed', () => this._bindDefaultSink()),
            ];
            this._bindDefaultSink();
        }
    }

    getVolume() {
        const sink = this._currentSink();
        if (!sink)
            return null;
        const norm = this._mixer.get_vol_max_norm();
        if (!norm)
            return null;
        return {
            value: Math.max(0, Math.min(MAX_VOLUME_RATIO, sink.volume / norm)),
            muted: Boolean(sink.is_muted),
        };
    }

    setVolume(value) {
        const num = Number(value);
        if (!Number.isFinite(num))
            return;
        const sink = this._currentSink();
        if (!sink)
            return;
        const norm = this._mixer.get_vol_max_norm();
        if (!norm)
            return;
        const clamped = Math.max(0, Math.min(MAX_VOLUME_RATIO, num));
        sink.volume = Math.round(clamped * norm);
        sink.push_volume();
        if (clamped > 0 && sink.is_muted)
            sink.change_is_muted(false);
    }

    toggleMute() {
        const sink = this._currentSink();
        if (sink)
            sink.change_is_muted(!sink.is_muted);
    }

    destroy() {
        this._unbindSink();
        if (this._mixer) {
            for (const id of this._mixerSignals) {
                if (GObject.signal_handler_is_connected(this._mixer, id))
                    this._mixer.disconnect(id);
            }
        }
        this._mixerSignals = [];
        this._mixer = null;
        this._onChanged = null;
    }

    _currentSink() {
        if (!this._mixer)
            return null;
        return this._sink || this._mixer.get_default_sink();
    }

    _bindDefaultSink() {
        this._unbindSink();
        if (!this._mixer)
            return;
        const sink = this._mixer.get_default_sink();
        if (!sink)
            return;
        this._sink = sink;
        this._sinkSignals = [
            sink.connect('notify::volume', () => this._onChanged?.(this.getVolume())),
            sink.connect('notify::is-muted', () => this._onChanged?.(this.getVolume())),
        ];
        this._onChanged?.(this.getVolume());
    }

    _unbindSink() {
        if (this._sink) {
            for (const id of this._sinkSignals) {
                if (GObject.signal_handler_is_connected(this._sink, id))
                    this._sink.disconnect(id);
            }
        }
        this._sinkSignals = [];
        this._sink = null;
    }
}
