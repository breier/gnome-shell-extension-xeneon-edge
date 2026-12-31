// SPDX-License-Identifier: GPL-2.0-or-later
const MAX_TOUCHES = 2;
const TAP_SLOP_PX = 36;

export function initTouch(bus, scroller = null) {
    const active = new Map();

    const dispatchPointer = (type, st, x, y, target) => {
        const up = type === 'pointerup' || type === 'pointercancel';
        target.dispatchEvent(
            new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                composed: true,
                pointerId: st.pointerId,
                pointerType: st.pointerType,
                isPrimary: st.primary,
                clientX: x,
                clientY: y,
                screenX: x,
                screenY: y,
                width: 1,
                height: 1,
                pressure: up ? 0 : 0.5,
                button: type === 'pointermove' ? -1 : 0,
                buttons: up ? 0 : 1,
            })
        );
    };

    const setPressed = (st, on) => st.btn?.classList.toggle('pressed', on);

    bus.on('touch', msg => {
        if (typeof msg.x !== 'number' || typeof msg.y !== 'number' || !Number.isFinite(msg.x) || !Number.isFinite(msg.y))
            return;
        const x = Math.min(1, Math.max(0, msg.x)) * window.innerWidth;
        const y = Math.min(1, Math.max(0, msg.y)) * window.innerHeight;
        const key = `${msg.src}:${msg.id}`;
        const existing = active.get(key);

        if (msg.ph === 'down') {
            if (existing) {
                active.delete(key);
                setPressed(existing, false);
                dispatchPointer('pointercancel', existing, existing.x0, existing.y0, existing.target);
            }
            if (active.size >= MAX_TOUCHES)
                return;
            const target = document.elementFromPoint(x, y) || document.body;
            const primary = active.size === 0;
            const st = {
                pointerId: active.size ? 2 : 1 + (msg.src === 'mouse' ? 10 : 0),
                pointerType: msg.src === 'mouse' ? 'mouse' : 'touch',
                primary,
                target,
                x0: x,
                y0: y,
                scrolling: false,
                btn: target.closest('button,[data-press]'),
            };
            active.set(key, st);
            if (primary)
                scroller?.onDown(target, x, y);
            setPressed(st, true);
            dispatchPointer('pointerdown', st, x, y, target);
            return;
        }

        if (!existing)
            return;

        if (msg.ph === 'move') {
            if (existing.primary && scroller?.onMove(x, y)) {
                if (!existing.scrolling) {
                    existing.scrolling = true;
                    setPressed(existing, false);
                    dispatchPointer('pointercancel', existing, x, y, existing.target);
                }
                return;
            }
            if (existing.btn && Math.hypot(x - existing.x0, y - existing.y0) > TAP_SLOP_PX)
                setPressed(existing, false);
            dispatchPointer('pointermove', existing, x, y, existing.target);
            return;
        }

        if (msg.ph !== 'up' && msg.ph !== 'cancel')
            return;

        active.delete(key);
        setPressed(existing, false);
        const cancelled = msg.ph === 'cancel';
        if (existing.scrolling) {
            scroller?.onEnd(cancelled);
            return;
        }
        if (existing.primary)
            scroller?.cancel();
        dispatchPointer(cancelled ? 'pointercancel' : 'pointerup', existing, x, y, existing.target);

        if (cancelled || !existing.btn || existing.btn.disabled)
            return;
        if (Math.hypot(x - existing.x0, y - existing.y0) > TAP_SLOP_PX)
            return;
        const clickTarget = existing.btn.isConnected
            ? existing.btn
            : document.elementFromPoint(x, y)?.closest('button,[data-press]');
        if (clickTarget && !clickTarget.disabled)
            clickTarget.click();
    });

    bus.on('server', msg => {
        if (msg.connected)
            return;
        scroller?.cancel();
        for (const st of active.values()) {
            setPressed(st, false);
            dispatchPointer('pointercancel', st, st.x0, st.y0, st.target);
        }
        active.clear();
    });
}
