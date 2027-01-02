// SPDX-License-Identifier: GPL-2.0-or-later
const DRAWERS = {
    starcitizen(cr) {
        cr.moveTo(12, 3); cr.lineTo(15, 10); cr.lineTo(21, 16); cr.lineTo(21, 18);
        cr.lineTo(15, 16.5); cr.lineTo(14, 21); cr.lineTo(16, 22.5); cr.lineTo(12, 21);
        cr.lineTo(8, 22.5); cr.lineTo(10, 21); cr.lineTo(9, 16.5); cr.lineTo(3, 18);
        cr.lineTo(3, 16); cr.lineTo(9, 10); cr.closePath();
        cr.fill();
    },
    discord(cr) {
        cr.arc(7.5, 13, 1.5, 0, Math.PI * 2); cr.fill();
        cr.arc(16.5, 13, 1.5, 0, Math.PI * 2); cr.fill();
        cr.newSubPath();
        cr.moveTo(5, 7); cr.curveTo(7.2, 5.6, 9.5, 5, 12, 5);
        cr.curveTo(14.5, 5, 16.8, 5.6, 19, 7);
        cr.curveTo(20.2, 10, 20.8, 13, 20.5, 16.5);
        cr.curveTo(18.7, 17.9, 16.8, 18.7, 14.7, 19); cr.lineTo(13.7, 17.3);
        cr.newSubPath();
        cr.moveTo(5, 7); cr.curveTo(3.8, 10, 3.2, 13, 3.5, 16.5);
        cr.curveTo(5.3, 17.9, 7.2, 18.7, 9.3, 19); cr.lineTo(10.3, 17.3);
        cr.stroke();
    },
    fps(cr) {
        cr.newSubPath(); cr.arc(12, 16, 9, Math.PI, 0); cr.stroke();
        cr.moveTo(12, 16); cr.lineTo(16, 11); cr.stroke();
        cr.newSubPath(); cr.arc(12, 16, 1.3, 0, Math.PI * 2); cr.stroke();
    },
    media(cr) {
        cr.moveTo(9, 18); cr.lineTo(9, 6); cr.lineTo(20, 4); cr.lineTo(20, 16); cr.stroke();
        cr.newSubPath(); cr.arc(6.5, 18, 2.5, 0, Math.PI * 2); cr.stroke();
        cr.newSubPath(); cr.arc(17.5, 16, 2.5, 0, Math.PI * 2); cr.stroke();
    },
    system(cr) {
        cr.moveTo(3, 12); cr.lineTo(7, 12); cr.lineTo(9.5, 6);
        cr.lineTo(13.5, 18); cr.lineTo(16, 12); cr.lineTo(21, 12);
        cr.stroke();
    },
    clock(cr) {
        cr.newSubPath(); cr.arc(12, 12, 9, 0, Math.PI * 2); cr.stroke();
        cr.moveTo(12, 7); cr.lineTo(12, 12); cr.lineTo(15.5, 14); cr.stroke();
    },
    volume(cr) {
        cr.moveTo(11, 5); cr.lineTo(6, 9); cr.lineTo(3, 9); cr.lineTo(3, 15);
        cr.lineTo(6, 15); cr.lineTo(11, 19); cr.closePath(); cr.stroke();
        cr.newSubPath(); cr.arc(12, 12, 4.9, -Math.PI / 4, Math.PI / 4); cr.stroke();
        cr.newSubPath(); cr.arc(12, 12, 8.5, -Math.PI / 4, Math.PI / 4); cr.stroke();
    },
    youtube(cr) {
        cr.moveTo(4, 6.2); cr.curveTo(4, 4.8, 5.2, 4, 6.6, 4);
        cr.lineTo(17.4, 4); cr.curveTo(18.8, 4, 20, 4.8, 20, 6.2);
        cr.lineTo(20, 17.8); cr.curveTo(20, 19.2, 18.8, 20, 17.4, 20);
        cr.lineTo(6.6, 20); cr.curveTo(5.2, 20, 4, 19.2, 4, 17.8);
        cr.closePath();
        cr.moveTo(10, 8.5); cr.lineTo(10, 15.5); cr.lineTo(16, 12); cr.closePath();
        cr.setFillRule(1);
        cr.fill();
    },
};

export const hasWidgetIcon = id => Object.prototype.hasOwnProperty.call(DRAWERS, id);

export function drawWidgetIcon(cr, id, x, y, size) {
    const draw = DRAWERS[id];
    if (!draw) return false;
    cr.save();
    cr.translate(x, y);
    cr.scale(size / 24, size / 24);
    cr.setLineWidth(2.1);
    cr.setLineCap(1);
    cr.setLineJoin(1);
    draw(cr);
    cr.restore();
    return true;
}
