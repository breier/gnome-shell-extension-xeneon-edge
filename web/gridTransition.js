// SPDX-License-Identifier: GPL-2.0-or-later
const vtName = id => `vt-${String(id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;

function routeFocus(target, mounted, dock) {
    if (!target) return;
    if (target.type === 'pill') {
        dock.getButton(target.id)?.focus({preventScroll: true});
        return;
    }
    const entry = mounted.get(target.id);
    if (!entry) return;
    if (!entry.minBtn.hidden) {
        entry.minBtn.focus({preventScroll: true});
        return;
    }
    entry.el.tabIndex = -1;
    entry.el.focus({preventScroll: true});
}

export function createGridTransition() {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const tagged = new Set();
    let seq = 0;

    const clearTags = () => {
        for (const el of tagged) {
            el.style.removeProperty('view-transition-name');
            el.style.removeProperty('view-transition-class');
        }
        tagged.clear();
    };

    const tagVisible = (mounted, dock, morphSet) => {
        clearTags();
        for (const [id, entry] of mounted.entries()) {
            if (entry.el.classList.contains('is-minimized')) continue;
            const cls = morphSet.has(id) ? 'widget-tile widget-morph' : 'widget-tile';
            entry.el.style.setProperty('view-transition-name', vtName(id));
            entry.el.style.setProperty('view-transition-class', cls);
            tagged.add(entry.el);
        }
        for (const [id, btn] of dock.entries()) {
            const cls = morphSet.has(id) ? 'widget-tile widget-morph widget-pill' : 'widget-tile widget-pill';
            btn.style.setProperty('view-transition-name', vtName(id));
            btn.style.setProperty('view-transition-class', cls);
            tagged.add(btn);
        }
    };

    return {
        run({animate, mounted, dock, morphIds = [], focusTarget = null, apply}) {
            if (!animate || typeof document.startViewTransition !== 'function' || reducedMotion.matches) {
                clearTags();
                apply();
                routeFocus(focusTarget, mounted, dock);
                return;
            }
            const mySeq = ++seq;
            const morphSet = new Set(morphIds);
            tagVisible(mounted, dock, morphSet);
            const vt = document.startViewTransition(() => {
                apply();
                tagVisible(mounted, dock, morphSet);
            });
            vt.finished.finally(() => {
                if (mySeq === seq)
                    clearTags();
                routeFocus(focusTarget, mounted, dock);
            });
        },
        destroy() {
            seq++;
            clearTags();
        },
    };
}
