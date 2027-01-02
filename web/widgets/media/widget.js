// SPDX-License-Identifier: GPL-2.0-or-later
const PLAY_PATH = 'M8 5v14l11-7z';
const PAUSE_PATH = 'M6 5h4v14H6zM14 5h4v14h-4z';

function formatTime(microseconds) {
    const sec = Math.max(0, Math.floor((Number(microseconds) || 0) / 1e6));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function mount(el, {bus, signal, setAvailable, iconSvg}) {
    el.innerHTML = `<div class="media-wrap">
    <div class="art">♪</div>
    <div class="info">
      <div class="player">${iconSvg?.(13) || ''}<span class="player-name">Media</span></div>
      <div class="title">Nothing playing</div>
      <div class="artist"></div>
      <div class="prog"><i></i></div>
      <div class="times"><span class="pos">0:00</span><span class="len">0:00</span></div>
      <div class="ctl">
        <button data-c="previous" aria-label="Previous"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg></button>
        <button data-c="playpause" class="main" aria-label="Play/Pause"><svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path class="main-icon" d="${PLAY_PATH}"/></svg></button>
        <button data-c="next" aria-label="Next"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M16 5h2v14h-2zM4 5l11 7-11 7z"/></svg></button>
      </div>
    </div>
    </div>`;

    const artEl = el.querySelector('.art');
    const playerEl = el.querySelector('.player-name');
    const titleEl = el.querySelector('.title');
    const artistEl = el.querySelector('.artist');
    const mainIconEl = el.querySelector('.main-icon');
    const progFillEl = el.querySelector('.prog > i');
    const posEl = el.querySelector('.pos');
    const lenEl = el.querySelector('.len');
    const buttons = Array.from(el.querySelectorAll('button'));

    let media = null;
    let updatedAt = 0;
    let artUrl = null;

    const render = () => {
        const playing = media?.status === 'Playing';
        playerEl.textContent = media ? media.player : 'Media';
        titleEl.textContent = media ? media.title || 'Unknown title' : 'Nothing playing';
        artistEl.textContent = media ? media.artist : '';
        mainIconEl.setAttribute('d', playing ? PAUSE_PATH : PLAY_PATH);

        const nextArt = typeof media?.art === 'string' && media.art.startsWith('/api/art?t=') ? media.art : null;
        if (nextArt !== artUrl) {
            artUrl = nextArt;
            artEl.style.backgroundImage = artUrl ? `url("${artUrl.replace(/["\\]/g, '')}")` : '';
            artEl.textContent = artUrl ? '' : '♪';
        }
        for (const btn of buttons)
            btn.disabled = !media;
        setAvailable?.(Boolean(media));
    };

    const updateProgress = () => {
        if (!media || !media.length) {
            progFillEl.style.width = '0';
            posEl.textContent = '0:00';
            lenEl.textContent = '0:00';
            return;
        }
        const elapsed = media.status === 'Playing' ? (performance.now() - updatedAt) * 1000 : 0;
        const pos = Math.min(media.length, media.position + elapsed);
        progFillEl.style.width = `${(pos / media.length) * 100}%`;
        posEl.textContent = formatTime(pos);
        lenEl.textContent = formatTime(media.length);
    };

    bus.on('media', msg => {
        media = msg.media || null;
        updatedAt = performance.now();
        render();
        updateProgress();
    });

    const timerId = setInterval(updateProgress, 500);
    el.addEventListener('click', event => {
        const btn = event.target.closest('button[data-c]');
        if (btn)
            bus.send({t: 'media', cmd: btn.dataset.c});
    }, {signal});
    render();

    return () => clearInterval(timerId);
}
