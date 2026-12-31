// SPDX-License-Identifier: GPL-2.0-or-later
export const STREAM_CAPTURE_SNIPPET = `
  const FRAME_INTERVAL_MS = 100;
  const FRAME_MAX_W = 640;
  const FRAME_MAX_H = 360;
  const FRAME_QUALITY = 0.68;
  const findWatchStream = () => eachExport(req, v => {
    if (typeof v !== 'function') return false;
    const s = String(v);
    return s.includes('STREAM_WATCH') && s.length < 1500;
  });
  const watchStreamFn = findWatchStream();
  let capTimer = 0;
  let capCanvas = null;
  const stopStreamCapture = () => {
    if (capTimer) { clearInterval(capTimer); capTimer = 0; }
    capCanvas = null;
  };
  const pickStreamVideo = () => {
    if (typeof document === 'undefined') return null;
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      if (v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0 || v.paused) continue;
      const area = v.videoWidth * v.videoHeight;
      if (area > bestArea) { best = v; bestArea = area; }
    }
    return best;
  };
  const pushVideoFrame = () => {
    const v = pickStreamVideo();
    if (!v || typeof document === 'undefined') return;
    const scale = Math.min(1, FRAME_MAX_W / v.videoWidth, FRAME_MAX_H / v.videoHeight);
    const w = Math.max(1, Math.round(v.videoWidth * scale));
    const h = Math.max(1, Math.round(v.videoHeight * scale));
    if (!capCanvas) capCanvas = document.createElement('canvas');
    if (capCanvas.width !== w || capCanvas.height !== h) { capCanvas.width = w; capCanvas.height = h; }
    const ctx = capCanvas.getContext('2d');
    if (!ctx) return;
    try {
      ctx.drawImage(v, 0, 0, w, h);
      const data = capCanvas.toDataURL('image/jpeg', FRAME_QUALITY);
      if (data && data.startsWith('data:image/jpeg;base64,')) push({type: 'frame', data});
    } catch (e) {
      if (e?.name !== 'SecurityError' && e?.name !== 'InvalidStateError')
        console.warn('[xeneon-edge] frame capture failed:', e?.message);
    }
  };
  const startStreamCapture = streamObj => {
    stopStreamCapture();
    if (streamObj && watchStreamFn) {
      const active = StreamStore && StreamStore.getAllActiveStreamsForChannel
        ? (StreamStore.getAllActiveStreamsForChannel(streamObj.channelId) || []) : [];
      if (!active.some(s => s && s.ownerId === streamObj.ownerId)) {
        try { watchStreamFn(streamObj, {allowMultiple: false}); } catch (e) { console.warn('[xeneon-edge] watchStream failed:', e?.message); }
      }
    }
    pushVideoFrame();
    capTimer = setInterval(pushVideoFrame, FRAME_INTERVAL_MS);
  };
`;
