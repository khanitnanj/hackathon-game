import { MEMORY, makeMemoryRound, memoryPositionAt } from '../shared/memory.js';
import { TOURNAMENT_POINTS } from '../shared/tournament.js';
import { tourDeltaText } from './tournament-ui.js';

const starPoints = tourDeltaText(TOURNAMENT_POINTS.memoryStar);
const forbiddenPoints = tourDeltaText(-TOURNAMENT_POINTS.memoryForbidden);

const PHASES = {
  memorize: ['จำให้แม่น!', 'ดาว +3  ·  กากบาท −3'],
  shuffle: ['ตามลูกเดิมให้ทัน', 'ห้ามยิงระหว่างสลับตำแหน่ง'],
  fire: ['ยิง!', 'คนละ 1 นัด · ใครถึงก่อน ได้ก่อน'],
  reveal: ['เฉลย!', 'ดาว +3  ·  กากบาท −3  ·  ลูกอื่น 0'],
};

export function createMemoryScene(canvas, onShoot) {
  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const previewRound = makeMemoryRound(0, () => .42);
  const preview = { stage: 'memorize', round: 1, totalRounds: MEMORY.rounds, balloons: previewRound.balloons.map(b => ({ ...b, role: b.id === previewRound.starId ? 'star' : b.id === previewRound.forbiddenId ? 'forbidden' : 'normal' })) };
  let state = null, myId = null, active = false, frame = 0, offset = 0;
  let width = 1000, height = 600, scale = 1, left = 0, top = 0, firedRound = 0, pointer = null;
  let reduced = reduceMotion.matches;
  const effects = [], tracers = [];
  const previousCursor = canvas.style.cursor;
  canvas.style.cursor = 'crosshair';
  canvas.setAttribute('aria-label', 'จำดาวและระวังลูกกากบาทในกลุ่มลูกโป่ง 13 ลูก ยิงได้คนละหนึ่งนัดเมื่อขึ้นคำว่ายิง');

  function pill(x, y, w, h, fill, stroke) {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2);
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
  }

  function text(value, x, y, size = 18, color = '#263c52', weight = 600, align = 'center') {
    ctx.font = `${weight} ${size}px "Noto Sans Thai", system-ui, sans-serif`;
    ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(value, x, y);
  }

  function star(x, y, size, fill = '#fff5bd') {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + i * Math.PI / 5, radius = i % 2 ? size * .46 : size;
      const px = x + Math.cos(angle) * radius, py = y + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = '#7b580e'; ctx.lineWidth = 2; ctx.stroke();
  }

  function mark(role, x, y) {
    ctx.beginPath(); ctx.arc(x, y, 24, 0, Math.PI * 2);
    ctx.fillStyle = role === 'star' ? '#fff4bc' : '#fff6ef'; ctx.fill();
    if (role === 'star') star(x, y - 1, 20, '#e3aa26');
    else {
      ctx.strokeStyle = '#903b3c'; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x - 10, y - 10); ctx.lineTo(x + 10, y + 10);
      ctx.moveTo(x + 10, y - 10); ctx.lineTo(x - 10, y + 10); ctx.stroke();
    }
  }

  function background() {
    const sky = ctx.createLinearGradient(0, 0, 0, 600);
    sky.addColorStop(0, '#e7f5f1'); sky.addColorStop(1, '#fff4db');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, 1000, 600);
    ctx.save(); ctx.globalAlpha = .5; ctx.fillStyle = '#fff';
    for (const [x, y, w] of [[82, 134, 110], [855, 158, 140], [430, 120, 120]]) {
      ctx.beginPath(); ctx.ellipse(x, y, w / 2, 15, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = '#cfe5d9';
    ctx.beginPath(); ctx.moveTo(0, 540); ctx.quadraticCurveTo(250, 476, 510, 551); ctx.quadraticCurveTo(800, 488, 1000, 544); ctx.lineTo(1000, 600); ctx.lineTo(0, 600); ctx.fill();
    for (let x = -30, i = 0; x < 1060; x += 74, i++) {
      ctx.fillStyle = i % 2 ? '#e9b5ac' : '#e4bf72';
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 70, 0); ctx.lineTo(x + 35, 31); ctx.fill();
    }
    ctx.strokeStyle = '#a8bdb1'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, 1); ctx.lineTo(1000, 1); ctx.stroke();
    for (const [x, y, r, color] of [[56, 324, 4, '#c9b3d8'], [942, 338, 5, '#a4c9c0'], [76, 480, 3, '#e8c17c'], [924, 487, 4, '#dda7a1']]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    }
  }

  function balloon(ball, board, now) {
    const position = memoryPositionAt(ball, board, now), x = position.x * 1000, y = position.y * 600;
    const claimed = Boolean(ball.claimedBy), revealed = board.stage === 'reveal';
    const special = ball.role === 'star' || ball.role === 'forbidden';
    const player = state?.players?.find(p => p.id === ball.claimedBy);
    ctx.save();
    // The essential shuffle follows the exact server path; only decorative motion is reduced.
    const idle = !reduced && board.stage === 'memorize' ? Math.sin(now / 650 + ball.slot) * 1.5 : 0;
    ctx.translate(x, y + idle);
    if (claimed && !revealed) {
      ctx.globalAlpha = .5;
      ctx.beginPath(); ctx.ellipse(0, 0, 35, 43, 0, 0, Math.PI * 2);
      ctx.setLineDash([4, 6]); ctx.strokeStyle = player?.color || '#80918d'; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      pill(-48, -10, 96, 24, player?.color || '#637f86');
      text((player?.teamName ?? player?.name ?? 'ยิงแล้ว').slice(0, 10), 0, 2, 12, '#fff', 700);
      ctx.restore(); return;
    }
    ctx.strokeStyle = '#6f8780'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, 50); ctx.bezierCurveTo(-10, 62, 11, 67, 1, 81); ctx.stroke();
    if (revealed && special) {
      ctx.beginPath(); ctx.ellipse(0, 0, 51, 60, 0, 0, Math.PI * 2);
      ctx.fillStyle = ball.role === 'star' ? '#f9dd70' : '#f2c2bb'; ctx.fill();
      ctx.strokeStyle = ball.role === 'star' ? '#ae7c13' : '#a55450'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.save();
    ctx.shadowColor = '#263d5220'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 6;
    const surface = ctx.createRadialGradient(-17, -25, 3, 0, 0, 58);
    surface.addColorStop(0, '#656565'); surface.addColorStop(.4, '#242424'); surface.addColorStop(1, ball.color);
    ctx.beginPath(); ctx.ellipse(0, 0, 43, 51, 0, 0, Math.PI * 2); ctx.fillStyle = surface; ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#294b5935'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 49); ctx.lineTo(-6, 57); ctx.lineTo(6, 57); ctx.closePath(); ctx.fillStyle = ball.color; ctx.fill();
    ctx.strokeStyle = '#ffffffa6'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.ellipse(-15, -16, 13, 22, .4, Math.PI, Math.PI * 1.55); ctx.stroke();
    if (special) mark(ball.role, 0, -1);
    if (revealed && special) {
      const isStar = ball.role === 'star';
      const label = state?.tournament ? isStar ? starPoints : forbiddenPoints : isStar ? '+3' : '−3';
      pill(-40, 65, 80, 27, isStar ? '#fff2b4' : '#ffded6', isStar ? '#b98c2e' : '#c07d72');
      text(label, 0, 79, state?.tournament ? 17 : 21, isStar ? '#79530d' : '#8e3a3d', 800);
    }
    if (revealed && claimed) {
      pill(-45, -74, 90, 22, player?.color || '#637f86');
      text((player?.teamName ?? player?.name ?? 'ยิงแล้ว').slice(0, 10), 0, -63, 12, '#fff', 700);
    }
    ctx.restore();
  }

  function draw() {
    const now = Date.now() + offset, board = state?.arcade?.balloons ? state.arcade : preview;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#d8e9e2'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, left * dpr, top * dpr);
    background();
    const [title, hint] = PHASES[board.stage] || PHASES.memorize;
    const subtitle = state?.tournament && (board.stage === 'memorize' || board.stage === 'reveal')
      ? `ดาว ${starPoints}  ·  กากบาท ${forbiddenPoints}` : hint;
    const localPlayer = state?.players?.find(p => p.id === myId);
    const used = board.stage === 'fire' && (firedRound === board.round || localPlayer?.ammo === 0);
    text(used ? 'ยิงแล้ว!' : title, 500, 63, 32, board.stage === 'fire' ? '#236a60' : '#263c52', 800);
    text(used ? 'รอดูว่าใครจำแม่นที่สุด' : subtitle, 500, 96, 16, '#466273', 500);
    pill(38, 49, 154, 36, '#ffffffc9', '#b3cec3'); text('MEMORY HEIST', 115, 68, 13, '#476c65', 800);
    pill(816, 49, 145, 36, '#ffffffc9', '#b3cec3'); text(`รอบ ${board.round} / ${board.totalRounds}`, 888, 68, 17, '#476c65', 700);
    if (board.stageEndsAt && state?.phase === 'playing') {
      const fraction = Math.max(0, Math.min(1, (board.stageEndsAt - now) / (board.stageEndsAt - board.stageStartedAt)));
      pill(350, 119, 300, 5, '#bbd6cc');
      if (fraction > .01) pill(350, 119, 300 * fraction, 5, board.stage === 'fire' ? '#448b7c' : '#cfad59');
    }
    if (board.stage === 'shuffle') text(`สลับ ${board.pass} / 4`, 500, 557, 17, '#466273', 700);
    else if (board.stage === 'fire') {
      pill(370, 539, 260, 36, used ? '#dce8e1' : '#2d766c');
      text(used ? 'กระสุนหมด · รอเฉลย' : 'มีโอกาสเพียง 1 นัด', 500, 558, 17, used ? '#48665a' : '#fff', 700);
    } else text(board.stage === 'reveal' ? 'ใครแย่งดาวได้? เช็กคะแนนด้านบน' : 'จำสัญลักษณ์ แล้วตามลูกโป่งให้ทัน', 500, 558, 17, '#466273', 600);
    // Draw moving balloons last so their paths remain visible across stationary ones.
    const ordered = [...board.balloons].sort((a, b) => Number(Boolean(board.moves?.some(m => m.id === a.id))) - Number(Boolean(board.moves?.some(m => m.id === b.id))));
    for (const ball of ordered) balloon(ball, board, now);
    for (let i = tracers.length - 1; i >= 0; i--) {
      const t = tracers[i], age = performance.now() - t.at;
      if (age >= 160) { tracers.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = .9 * (1 - age / 160); ctx.strokeStyle = t.color; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(140 + t.seat * 240, 598); ctx.lineTo(t.point.x * 1000, t.point.y * 600); ctx.stroke(); ctx.restore();
    }
    for (let i = effects.length - 1; i >= 0; i--) {
      const effect = effects[i], age = (performance.now() - effect.at) / 1000;
      if (age > .75) { effects.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = Math.max(0, 1 - age / .75);
      const x = effect.x * 1000, y = effect.y * 600;
      if (!reduced) {
        for (let j = 0; j < 8; j++) {
          const angle = j * Math.PI / 4, distance = 14 + age * 85;
          ctx.beginPath(); ctx.arc(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance, 3 * (1 - age), 0, Math.PI * 2);
          ctx.fillStyle = effect.color; ctx.fill();
        }
      }
      text(effect.label, x, y - 24 - (reduced ? 0 : age * 45), 33, effect.color, 800);
      ctx.restore();
    }
    if (pointer && active && board.stage === 'fire' && !used) {
      ctx.beginPath(); ctx.arc(pointer.x * 1000, pointer.y * 600, 13, 0, Math.PI * 2);
      ctx.strokeStyle = '#183f4e'; ctx.lineWidth = 2; ctx.stroke();
    }
  }

  function animate() { draw(); if (active) frame = requestAnimationFrame(animate); }
  function resize() {
    const rect = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width || 1000; height = rect.height || 600;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    scale = Math.min(width / 1000, height / 600); left = (width - scale * 1000) / 2; top = (height - scale * 600) / 2;
    draw();
  }
  function pointFrom(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left - left) / (scale * 1000), y: (event.clientY - rect.top - top) / (scale * 600) };
  }
  function shoot(event) {
    if (!active || event.button !== 0 || state?.phase !== 'playing') return;
    const board = state.arcade, now = Date.now() + offset;
    if (!board || board.stage !== 'fire' || now < board.stageStartedAt || now >= board.stageEndsAt || firedRound === board.round) return;
    if (state.players.find(p => p.id === myId)?.ammo !== 1) return;
    const point = pointFrom(event);
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
    event.preventDefault();
    if (onShoot({ point }) !== false) { firedRound = board.round; tracer({ player: myId, point }); }
  }
  function tracer(event) {
    const player = state?.players.find(p => p.id === event.player);
    if (!active || !player || !event.point) return;
    tracers.push({ point: event.point, color: player.color, seat: player.seat, at: performance.now() });
  }
  function move(event) { pointer = pointFrom(event); }
  function leave() { pointer = null; }
  function motionChanged() { reduced = reduceMotion.matches; }
  const observer = new ResizeObserver(resize); observer.observe(canvas);
  canvas.addEventListener('pointerdown', shoot); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerleave', leave);
  reduceMotion.addEventListener('change', motionChanged);
  resize();

  return {
    sync(value, playerId) {
      state = value; myId = playerId;
      if (value?.now) offset = value.now - Date.now();
      if (!value?.arcade || value.phase === 'lobby') firedRound = 0;
      if (!active) draw();
    },
    setActive(value) {
      if (active === value) return;
      active = value;
      cancelAnimationFrame(frame);
      if (active) frame = requestAnimationFrame(animate);
      else { pointer = null; effects.length = tracers.length = 0; draw(); }
    },
    tracer,
    burst(event) {
      const point = event.target || event.point;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
      const delta = event.delta || 0;
      const label = event.tourDelta !== undefined ? tourDeltaText(event.tourDelta)
        : delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : event.stolen ? 'ช้าไป!' : '0';
      effects.push({ x: point.x, y: point.y, at: performance.now(), label, color: delta > 0 ? '#8c640f' : delta < 0 ? '#a53947' : '#285969' });
      if (effects.length > 16) effects.shift();
    },
    dispose() {
      active = false; cancelAnimationFrame(frame); observer.disconnect();
      canvas.removeEventListener('pointerdown', shoot); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerleave', leave);
      reduceMotion.removeEventListener('change', motionChanged); canvas.style.cursor = previousCursor;
    },
  };
}
