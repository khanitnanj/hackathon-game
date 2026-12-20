import { t } from './i18n.js';
import { DUCKS, DUCK_TYPES, duckParts, duckPositionAt } from '../shared/ducks.js';

export function createDuckScene(canvas, onShoot) {
  const ctx = canvas.getContext('2d'), effects = [];
  let state = null, myId = null, offset = 0, active = false, disposed = false, raf = 0, view = { scale: 1, x: 0, y: 0 }, pointer = null, lastShot = -Infinity;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const oldLabel = canvas.getAttribute('aria-label'), oldCursor = canvas.style.cursor;
  function refreshLanguage(redraw = true) {
    canvas.setAttribute('aria-label', t('ducksCanvas', DUCKS.flights * 2));
    if (redraw) draw();
  }
  refreshLanguage(false);
  canvas.style.cursor = 'crosshair';
  const rect = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(w), Math.ceil(h)); };
  const text = (value, x, y, size = 20, color = '#fff5d8', align = 'left') => {
    ctx.font = `bold ${size}px ui-monospace, monospace`; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(value, x, y);
  };
  function resize() {
    const box = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(box.width * dpr)); canvas.height = Math.max(1, Math.round(box.height * dpr));
    const scale = Math.min(box.width / DUCKS.width, box.height / DUCKS.height);
    view = { scale, x: (box.width - DUCKS.width * scale) / 2, y: (box.height - DUCKS.height * scale) / 2, dpr };
    draw();
  }
  function bush(x, y, scale, color) {
    rect(x + 8 * scale, y, 28 * scale, 12 * scale, color);
    rect(x, y + 8 * scale, 46 * scale, 19 * scale, color);
    rect(x - 7 * scale, y + 20 * scale, 60 * scale, 18 * scale, color);
  }
  function scenery() {
    rect(0, 0, 1000, 600, '#7acbd7');
    rect(0, 280, 1000, 195, '#91d5ce');
    rect(784, 53, 62, 62, '#ffeb98'); rect(775, 68, 80, 34, '#ffeb98');
    for (const [x, y, s] of [[160, 71, 1], [485, 111, .7], [867, 181, .7]]) {
      rect(x, y, 112 * s, 17 * s, '#e6f0d7'); rect(x + 20 * s, y - 14 * s, 59 * s, 17 * s, '#e6f0d7');
    }
    for (let i = 0; i < 13; i++) bush(i * 86 - 18, 371 + (i % 3) * 9, 1.8, '#558e70');
    rect(70, 199, 31, 238, '#654e46'); rect(91, 235, 36, 15, '#654e46'); rect(115, 201, 14, 45, '#654e46');
    rect(56, 278, 23, 14, '#654e46'); rect(51, 256, 12, 35, '#654e46');
    for (const [x, y, s] of [[31, 145, 2], [69, 108, 2.3], [113, 160, 1.7], [8, 203, 1.5]]) bush(x, y, s, '#357151');
    for (let i = 0; i < 18; i++) bush(i * 62 - 11, 417 + (i % 2) * 6, 1.2, '#2b684e');
    rect(0, 468, 1000, 132, '#ad9064'); rect(0, 462, 1000, 16, '#d2c082');
    rect(352, 477, 375, 22, '#5caaa6'); rect(330, 492, 429, 14, '#5caaa6'); rect(380, 506, 319, 9, '#5caaa6');
    rect(400, 482, 80, 4, '#b1ddd0'); rect(589, 496, 92, 4, '#b1ddd0');
    for (let i = 0; i < 80; i++) {
      const x = (i * 113) % 1000, y = 464 + (i * 37) % 55;
      if (x < 320 || x > 760 || y < 476) { rect(x, y, 4, 10, '#4a7450'); rect(x - 4, y + 3, 4, 3, '#4a7450'); }
    }
    rect(0, 535, 1000, 65, '#1b3038'); rect(0, 535, 1000, 4, '#e8d9a5');
    text('PIXEL MARSH', 27, 37, 24, '#1e5c5b');
    text('1984 FEEL / 4P DUEL', 973, 37, 16, '#1e5c5b', 'right');
    DUCK_TYPES.forEach((type, i) => {
      rect(312 + i * 137, 562, 13, 13, type.color);
      text(String(type.points), 332 + i * 137, 575, 18);
    });
  }
  function drawDuck(duck, now) {
    let p = duckPositionAt(duck, now), angle = 0;
    if (duck.status === 'hit') {
      const elapsed = Math.max(0, now - duck.hitAt) / 1000;
      if (elapsed > .65) return;
      p = { ...duck.hitPosition, y: duck.hitPosition.y + elapsed * elapsed * .7 }; angle = Math.min(1.6, elapsed * 3);
    }
    if (duck.status === 'escaped') {
      const remaining = Math.max(0, (state.arcade.stageEndsAt - now) / DUCKS.escapeMs);
      p = { ...duck.escapePosition, y: duck.escapePosition.y - (1 - remaining) * .9 };
    }
    ctx.save(); ctx.translate(Math.round(p.x * 1000), Math.round(p.y * 600)); ctx.scale(p.facing * 3, 3); ctx.rotate(angle);
    for (const [x, y, w, h, color] of duckParts(duck.type, p.flap)) rect(x, y, w, h, color);
    ctx.restore();
  }
  function banner(title, subtitle) {
    rect(284, 200, 432, 112, '#163b42'); rect(292, 208, 416, 96, '#24534e');
    text(title, 500, 250, 30, '#fff1ab', 'center'); text(subtitle, 500, 283, 18, '#e7ebce', 'center');
  }
  function draw() {
    if (disposed) return;
    const now = Date.now() + offset, a = state?.arcade;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#12232c'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const { scale, x, y, dpr } = view;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, x * dpr, y * dpr); ctx.imageSmoothingEnabled = false;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, 1000, 600); ctx.clip(); scenery();
    if (a) {
      a.ducks.forEach(duck => drawDuck(duck, now));
      text(t('duckPair', Math.max(1, a.flight), a.flights), 27, 575, 21);
      const me = state.players.find(p => p.id === myId), ammo = me?.ammo || 0;
      for (let i = 0; me && i < 3; i++) {
        const color = i < ammo ? '#ffe591' : '#506064';
        rect(785 + i * 23, 554, 12, 25, color); rect(788 + i * 23, 548, 6, 6, color);
      }
      if (me) text(`${ammo} / 3`, 968, 575, 20, '#fff1ab', 'right');
      const total = DUCKS.flights * 2, markerStart = (DUCKS.width - ((total - 1) * 25 + 17)) / 2;
      for (let i = 0; i < total; i++) {
        const result = a.results[i], current = i >= a.results.length && i < a.results.length + (a.stage === 'flying' || a.stage === 'escaping' ? 2 : 0);
        const owner = result && state.players.find(p => p.id === result.owner);
        rect(markerStart + i * 25, 515, 17, 10, owner?.color || (result ? '#75575b' : current ? '#fff1ab' : '#566b62'));
      }
      if (a.stage === 'ready') banner(t('duckReady'), t('duckShots'));
      if (a.stage === 'between') {
        const hits = a.ducks.filter(d => d.status === 'hit').length;
        banner(t(hits === 2 ? 'duckPerfect' : hits ? 'duckOneAway' : 'duckBothAway'), t('duckNext', Math.max(1, Math.ceil((a.stageEndsAt - now) / 1000))));
      }
      if (a.stage === 'escaping') text(t('duckEscape'), 500, 120, 32, '#703a3a', 'center');
      if (a.stage === 'flying') {
        text(`${(Math.max(0, a.stageEndsAt - now) / 1000).toFixed(1)}s`, 973, 79, 26, '#173d45', 'right');
        if (me && ammo === 0) { rect(354, 80, 292, 35, '#173d45'); text(t('duckNoAmmo'), 500, 104, 17, '#fff1ab', 'center'); }
      }
      if (a.stage === 'done') banner(t('duckDone'), t('duckResults', total));
    } else {
      const demo = { x: .57, y: .37, vx: .13, vy: -.11, spawnAt: now - 1100, type: 0, status: 'flying' };
      drawDuck(demo, now); banner('RETRO DUCKS', t('duckDemo'));
    }
    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i], age = (performance.now() - e.at) / (e.name ? 1200 : 650);
      if (age >= 1) { effects.splice(i, 1); continue; }
      ctx.globalAlpha = 1 - age;
      if (e.delta) text(`+${e.delta}`, e.x * 1000, e.y * 600 - 35 - age * 40, 27, '#fff4a8', 'center');
      if (e.name) {
        const y = Math.max(65, e.y * 600 - 75 - (reducedMotion ? 0 : age * 30));
        ctx.font = 'bold 19px "Noto Sans Thai", system-ui, sans-serif';
        const width = ctx.measureText(e.name).width + 24;
        const x = Math.max(width / 2 + 8, Math.min(992 - width / 2, e.x * 1000));
        rect(x - width / 2, y - 22, width, 31, '#163b42');
        ctx.fillStyle = e.color; ctx.textAlign = 'center'; ctx.fillText(e.name, x, y);
      }
      ctx.strokeStyle = e.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(e.x * 1000, e.y * 600, 10 + (reducedMotion ? 0 : age * 35), 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (pointer && active) {
      const px = pointer.x * 1000, py = pointer.y * 600;
      ctx.strokeStyle = '#fff8cf'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, 12, 0, Math.PI * 2); ctx.moveTo(px - 19, py); ctx.lineTo(px - 6, py); ctx.moveTo(px + 6, py); ctx.lineTo(px + 19, py); ctx.moveTo(px, py - 19); ctx.lineTo(px, py - 6); ctx.moveTo(px, py + 6); ctx.lineTo(px, py + 19); ctx.stroke();
    }
    ctx.restore();
  }
  function animate() { raf = 0; if (disposed || !active || document.hidden) return; draw(); raf = requestAnimationFrame(animate); }
  function resume() { cancelAnimationFrame(raf); raf = 0; if (!disposed && active && !document.hidden) raf = requestAnimationFrame(animate); else draw(); }
  function pointFrom(event) {
    const box = canvas.getBoundingClientRect(), x = (event.clientX - box.left - view.x) / (view.scale * 1000), y = (event.clientY - box.top - view.y) / (view.scale * 600);
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
  }
  const move = event => { pointer = pointFrom(event); };
  const leave = () => { pointer = null; };
  function fire(event) {
    if (event.button !== 0 || !active || state?.phase !== 'playing' || state.arcade?.stage !== 'flying' || Date.now() + offset >= state.arcade.stageEndsAt || performance.now() - lastShot < 125) return;
    const point = pointFrom(event); if (!point) return;
    lastShot = performance.now(); onShoot({ point });
    effects.push({ ...point, color: '#fff8cf', at: performance.now() });
  }
  const observer = new ResizeObserver(resize); observer.observe(canvas);
  if (onShoot) {
    canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerleave', leave); canvas.addEventListener('pointerdown', fire);
  }
  if (onShoot) document.addEventListener('visibilitychange', resume);
  resize();
  return {
    draw, refreshLanguage,
    sync(next, id) { state = next; myId = id; offset = (next?.now || Date.now()) - Date.now(); if (!active) draw(); },
    setActive(value) { active = value; if (onShoot) resume(); },
    burst(event) {
      if (!event.target || event.mode !== 'ducks') return;
      const player = state?.players.find(p => p.id === event.player);
      const delta = event.tourDelta === undefined ? event.delta : (event.tourDelta / 100).toFixed(2);
      effects.push({ x: event.target.x, y: event.target.y, delta, name: player?.teamName ?? player?.name ?? t('player'), color: player?.color || '#fff8cf', at: performance.now() });
      if (!active) draw();
    },
    dispose() {
      disposed = true; cancelAnimationFrame(raf); observer.disconnect();
      canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerleave', leave); canvas.removeEventListener('pointerdown', fire); document.removeEventListener('visibilitychange', resume);
      if (oldLabel === null) canvas.removeAttribute('aria-label'); else canvas.setAttribute('aria-label', oldLabel);
      canvas.style.cursor = oldCursor;
    },
  };
}
