import './style.css';
import { createArena } from './arena.js';
import { restoreBrawlTargets } from '../shared/brawl-sync.js';
import { RULES, COLORS, SEATS, canSabotage, makeBall, ranking, remainingBalls } from '../shared/game.js';
import { PEEK } from '../shared/peek.js';
import { DUCKS } from '../shared/ducks.js';
import { MEMORY, memoryShuffleMs } from '../shared/memory.js';
import { TOURNAMENT_MODES, TOURNAMENT_POINTS } from '../shared/tournament.js';
import { peekFigureSvg } from './peek-actors.js';
import { createDuckScene } from './ducks-scene.js';
import { createMemoryScene } from './memory-scene.js';
import { downloadTournament, formatTourScore, readyMarkup, tourDeltaText, tournamentResultsMarkup, tournamentRules, updateTournamentReady } from './tournament-ui.js';

const $ = selector => document.querySelector(selector);
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const paths = {
  ball: '<circle cx="12" cy="12" r="9"/><path d="M5 5c8 1 13 6 14 14M19 5C11 6 6 11 5 19"/>',
  users: '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m0-18a4 4 0 0 1 0 8m3 4a4 4 0 0 1 3 4v2"/>',
  aim: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/>',
  play: '<path d="m8 4 12 8-12 8V4Z"/>',
  sound: '<path d="m10 5-5 4H2v6h3l5 4V5Zm5 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="m10 5-5 4H2v6h3l5 4V5Zm6 4 6 6m0-6-6 6"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M15 5V3H3v12h2"/>',
  trophy: '<path d="M8 3h8v6a4 4 0 0 1-8 0V3Zm0 2H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 2v6m-4 2h8"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.ball}</svg>`;
let savedName = ''; try { savedName = localStorage.getItem('brawl-name') || ''; } catch { /* A nickname also works without local storage. */ }
let state, myId, socket, online = false, screen = '', autoStart = false, offset = 0, muted = false, ping = 0, audio, toastTimer, feedbackTimer, feed = [];
let renderedAttempt, reconnectTimer;
const joinedTeams = new Map();
let chosenMode = 'brawl';
const modes = {
  brawl: { name: 'Balloon Brawl', subtitle: 'สนามร่วม · ป่วนเพื่อน', description: 'ลูกบอลของคุณ คะแนนของคุณ<br/>แต่เพื่อนอาจยิงทิ้งก่อนคุณก็ได้', note: 'คนละมุม เวทีเดียวกัน', fact: 'คนละ 20 ลูก', length: '60 วินาที', title: 'จองมุมให้พร้อม.<br/>แล้วมาเจอกันบนเวที', rules: 'เริ่ม 10 · เหลือ 7 แล้วเติม · คนละ 20 ลูก<br/>เก็บลูกที่เหลือของตัวเองหมด จึงตัดลูกของเพื่อนได้<br/>20 ลูกสุดท้ายรวมทั้งสนาม ยิ่งเหลือน้อยยิ่งเร็ว' },
  peek: { name: 'Peek & Decoy', subtitle: 'สนามส่วนตัว · ระวังเป้าหลอก', description: 'ดูให้ชัดก่อนลั่นไก<br/>ยิงโจรคาดผ้าปิดตา อย่าเผลอยิงเจ้าหญิง', note: 'ARCADE SIGHT · เล็งแล้วคลิกยิง', fact: 'ชุดละ 1.5 วินาที', length: '60 วินาที', title: 'ดูให้ชัด.<br/>อย่าเผลอลั่นไก!', rules: 'สนามแยกของแต่ละคน · เป้าชุดละ 1.5 วินาที<br/>อาร์เคด 2 นัดต่อชุด · โจร +1 · เจ้าหญิง −2<br/>ระวังตัวประกันและเจ้าหญิงปลอมเป็นโจร สังเกตข้อมือสีชมพู' },
  ducks: { name: 'Retro Duck Hunt', subtitle: 'ย้อนยุค · แย่งยิงเป็ด', description: 'บรรยากาศตลับเกมที่คิดถึง<br/>เป็ดบินเป็นคู่ ใครยิงได้ก่อนเก็บคะแนนไป', note: '3 นัด เป็ด 2 ตัว ใครไวกว่าชนะ', fact: `${DUCKS.flights * 2} ตัว · บินเป็นคู่`, length: `${DUCKS.flights} ชุดบิน`, title: 'กลับไปยุคตลับ.<br/>แล้วเล็งให้ทันเป็ด!', rules: `เป็ดสุ่มจุดบินออกมาเป็นคู่ รวม ${DUCKS.flights * 2} ตัว · คนละ 3 นัดต่อคู่<br/>ดำ 500 · น้ำเงิน 1,000 · แดง 1,500 · ใครยิงก่อนรับคะแนน<br/>ยิงครบ ${DUCKS.flights * 2} ตัวคนเดียว โบนัส 10,000` },
  memory: { name: 'Shuffle & Shoot', subtitle: 'จำให้แม่น · แย่งยิงดาว', description: 'จำดาวให้ได้ แล้วตามให้ทัน<br/>ลูกโป่งสลับที่ แต่โอกาสยิงมีแค่นัดเดียว', note: 'ลูกโป่งสีดำ · สลับเร็วขึ้นทุกรอบ', fact: '13 ลูก · คนละ 1 นัด', length: '8 รอบ', title: 'จำให้แม่น.<br/>แล้วยิงให้ไวก่อนเพื่อน!', rules: `จำดาว +3 และลูกต้องห้าม −3 ใน 0.9 วินาที<br/>ลูกโป่งสีดำ · สลับเร็วขึ้นทุกรอบ ${memoryShuffleMs(1) / 1000} → ${memoryShuffleMs(MEMORY.rounds) / 1000} วินาที<br/>ยิงคนละ 1 นัดใน 2 วินาที · 8 รอบ` },
};
const isArcade = (mode = state?.mode) => mode === 'ducks' || mode === 'memory';
let arcadeScene, viewMode, lastArcadeStage = '';
const isPeek = () => state?.mode === 'peek';
const accuracy = p => p.shots ? Math.round((state?.mode === 'brawl' ? p.score + p.sabotaged : p.hits) / p.shots * 100) : 0;
const app = $('#app'), linkCode = new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 5) || '';
const office = document.querySelector('meta[name="aim-office"]')?.content;
app.innerHTML = `
<header class="topbar"><button class="brand" data-action="home" aria-label="AIM PARTY หน้าหลัก"><span class="brand-icon">${icon('ball')}</span><span>AIM<b>PARTY</b></span></button><span class="edition">HACKATHON EDITION</span><div class="tools"><span class="connection"><i></i><span id="connection">กำลังเชื่อมต่อ</span></span><button class="how-link" data-action="how">วิธีเล่น</button><button class="icon-button" data-action="sound" aria-label="ปิดเสียง">${icon('sound')}</button><button class="icon-button" data-action="settings" aria-label="ตั้งค่า">${icon('settings')}</button></div></header>
<main id="screen"></main>
<footer class="footer"><span>Built for a little friendly competition.</span><span>4 ด่านให้เลือก · 4 ผู้เล่น</span></footer>
<dialog id="join-dialog"><div class="dialog-top"><span>THE MORE, THE MERRIER</span><button class="icon-button" data-action="close-dialog" aria-label="ปิด">${icon('close')}</button></div><h2>เข้าห้องเพื่อน</h2><p>ใส่รหัส 5 ตัวสำหรับห้องเล่นทีละด่านหรือ Tournament</p><form id="join-form"><label for="join-name">ชื่อผู้เล่นหรือชื่อทีม</label><input id="join-name" autocomplete="nickname" maxlength="20" placeholder="ชื่อที่ใช้ในห้อง" value="${esc(savedName)}"/><label for="room-code">รหัสห้อง</label><input id="room-code" autocomplete="off" maxlength="5" minlength="5" pattern="[A-Za-z2-9]{5}" placeholder="ABCDE" required value="${esc(linkCode)}"/><button class="button primary" type="submit">เข้าร่วมเวที ${icon('users')}</button></form></dialog>
<dialog id="how-dialog"><div class="dialog-top"><span>A LITTLE CHAOS. A LOT OF FUN.</span><button class="icon-button" data-action="close-dialog" aria-label="ปิด">${icon('close')}</button></div><h2>เลือกด่าน แล้วมาแข่งกัน</h2>
<div class="how-step">${icon('trophy')}<div>
  <h3>Tournament · สะสมคะแนน 4 ด่าน</h3>
  <p>แต่ละทีมใช้เครื่องเดิม เปลี่ยนคนเล่นได้ก่อนกดพร้อม เริ่มเมื่อทั้ง 4 ทีมพร้อม คะแนนสูงสุดด่านละ 100 หักจากยอดสะสมได้จนเหลือ 0</p>
  ${TOURNAMENT_MODES.map(mode => `<p><strong>${esc(modes[mode].name)}</strong> ${tournamentRules[mode]}</p>`).join('')}
</div></div>
<h3>กติกาและคะแนนดิบของแต่ละด่าน</h3><h3>Balloon Brawl</h3><div class="how-step">${icon('users')}<div><h3>4 คน คนละด้านของเวที</h3><p>ลูกบอลเด้งทั้งแกน X, Y, Z ในห้องกระจก ทุกคนเห็นเป้าชุดเดียวกัน แยกเจ้าของด้วยสีและเลข 1–4</p></div></div><div class="how-step">${icon('ball')}<div><h3>โควตาคนละ 20 ลูก</h3><p>เริ่ม 10 ลูก เหลือ 7 หรือน้อยกว่าจะทยอยเติมกลับถึง 10 จนโควตาหมด ยิงสีตัวเองได้ลูกละ 1 คะแนน</p></div></div><div class="how-step">${icon('aim')}<div><h3>ยิงครบแล้ว ไปป่วนเพื่อนได้!</h3><p>ยิงลูกของตัวเองที่เหลืออยู่ให้หมด จะปลดล็อกยิงสีคนอื่น แม้บางลูกถูกเพื่อนตัดไปแล้ว ลูกที่ถูกตัดจะไม่เกิดคืนและเจ้าของเก็บคะแนนลูกนั้นไม่ได้ คุณไม่ได้คะแนนเพิ่มจากการป่วน เมื่อทั้งสนามเหลือรวมไม่เกิน 20 ลูก รวมลูกที่รอเติม ลูกบอลจะเร็วขึ้นเรื่อยๆ ยิ่งเหลือน้อยยิ่งเร็ว สูงสุด 2.5 เท่า</p></div></div><div class="how-step">${icon('aim')}<div><h3>Peek &amp; Decoy · สนามส่วนตัว</h3><p>เป้าโผล่ซ้าย–ขวาของกำแพง และด้านบนของลัง ชุดใหม่ทุก 1.5 วินาที กล้องนิ่ง เลื่อนเป้าเล็งด้วยเมาส์ กระสุน 2 นัดต่อชุด วงเขียว → เหลือง → แดงบอกเวลาโผล่ที่เหลือ วงเตือนไม่ได้ยืนยันว่าเป็นโจรจริง ยิงโจรคาดผ้าปิดตาได้ 1 คะแนน ห้ามยิงเจ้าหญิง จะถูกหัก 2 คะแนน บางชุดมีโจรจับเจ้าหญิงบังตัว เล็งส่วนโจรที่พ้นตัวประกัน และมีเจ้าหญิงปลอมเป็นโจร สังเกตผ้าที่ข้อมือสีชมพู ยิงแล้วจะเปิดหน้ากากเฉลยและหัก 2 คะแนนเหมือนกัน กระสุนหมดต้องรอเป้าชุดถัดไป ยิงพลาดไม่เพิ่มคะแนน ต่ำสุด 0 ทุกคนมีเป้าของตัวเอง ไม่มีการยิงตัดกัน เล่นจนครบ 60 วินาที</p></div></div><div class="how-step">${icon('aim')}<div><h3>Retro Duck Hunt</h3><p>เป็ดสุ่มบินจากขอบล่าง ซ้าย หรือขวาเป็นคู่ รวม ${DUCKS.flights * 2} ตัว คนละ 3 นัดต่อคู่ แย่งยิงเป็ดดำ 500 น้ำเงิน 1,000 แดง 1,500 คะแนน คนยิงถึงก่อนรับคะแนน เล่นครบ ${DUCKS.flights} คู่แล้วสรุปผล ยิงครบ ${DUCKS.flights * 2} ตัวคนเดียวได้โบนัส 10,000</p></div></div><div class="how-step">${icon('ball')}<div><h3>Shuffle &amp; Shoot</h3><p>จำดาว +3 และลูกต้องห้าม −3 ใน 0.9 วินาที ลูกโป่งทุกลูกสีดำ สลับ 4 ช่วง เริ่ม ${memoryShuffleMs(1) / 1000} วินาที เร็วขึ้นทุกรอบจนเหลือ ${memoryShuffleMs(MEMORY.rounds) / 1000} วินาที แล้วยิงได้คนละ 1 นัดภายใน 2 วินาที ลูกธรรมดาได้ 0 คนที่ยิงถึงก่อนเท่านั้นได้สิทธิ์ เฉลยแล้วเล่นต่อจนครบ 8 รอบ คะแนนติดลบได้</p></div></div><p class="input-note">เล่นพร้อมกันใช้เมาส์และเบราว์เซอร์คนละเครื่องเข้าห้องเดียวกัน การเสียบเมาส์หลายตัวกับคอมเครื่องเดียวจะใช้เคอร์เซอร์ร่วมกัน โหมดลองเล่นเติมบอตให้ครบ 4 คน</p><p class="tie-note">Balloon Brawl แข่งสูงสุด 1 นาที ถ้าเก็บครบทั้งสนามจะจบทันที คะแนนมากสุดชนะ คะแนนเท่ากันชนะร่วมกัน</p><button class="button primary" data-action="close-dialog">เข้าใจแล้ว ไปเล่นกัน</button></dialog>
<dialog id="settings-dialog"><div class="dialog-top"><span>MAKE YOURSELF COMFORTABLE</span><button class="icon-button" data-action="close-dialog" aria-label="ปิด">${icon('close')}</button></div><h2>ตั้งค่าการเล็ง</h2><label class="check-label"><input id="free-aim" type="checkbox" checked/> ใช้เคอร์เซอร์คลิกเป้า</label><p>ใช้กับ Balloon Brawl เท่านั้น: ปิดเพื่อเล็งแบบ FPS ส่วน Peek ใช้เมาส์เลื่อนเป้าแบบอาร์เคดเสมอ</p><div class="setting-row"><label for="sensitivity">ความไวเมาส์แบบ FPS</label><output id="sensitivity-value">1.00</output></div><input id="sensitivity" type="range" min="0.0006" max="0.005" step="0.0001" value="0.0022"/><div class="setting-row"><label for="fov">มุมมองแนวตั้ง</label><output id="fov-value">62°</output></div><input id="fov" type="range" min="50" max="85" step="1" value="62"/><button class="button primary" data-action="close-dialog">เรียบร้อย</button></dialog>`;

app.insertAdjacentHTML('beforeend', `<dialog id="create-tournament-dialog" aria-labelledby="create-tournament-heading">
  <div class="dialog-top"><h2 id="create-tournament-heading">สร้าง Tournament</h2><button class="icon-button" data-action="close-dialog" aria-label="ปิด">${icon('close')}</button></div>
  <p>ใช้ 4 เครื่อง ทีมละเครื่อง กดพร้อมก่อนทุกด่าน เปลี่ยนคนเล่นได้โดยทีมเดิมเก็บคะแนนต่อ</p>
  <ol class="tournament-order">${TOURNAMENT_MODES.map(mode => `<li>${esc(modes[mode].name)}</li>`).join('')}</ol>
  <p>ด่านละ 100 คะแนน หักจากยอดสะสมได้จนเหลือ 0 ถ้าคะแนนรวมเท่ากันจะชนะร่วมกัน</p>
  <form id="create-tournament-form"><label for="team-name">ชื่อทีมประจำเครื่อง</label><input id="team-name" maxlength="20" required autofocus />
  <button class="button primary" type="submit">สร้างห้อง ${icon('trophy')}</button></form>
</dialog>`);

if (office) {
  $('#join-dialog h2').textContent = 'เข้าร่วม Tournament';
  $('#join-dialog p').textContent = office === 'github'
    ? 'เมื่อแข่งจบ ระบบจะเผยแพร่ชื่อทีมและคะแนนบน GitHub สาธารณะ กรุณาใช้ชื่อทีมที่แชร์ได้'
    : 'ใส่ชื่อทีมเพื่อเข้าร่วมการแข่งขัน เมื่อครบ 4 ทีมแล้วให้ทุกทีมกดพร้อม';
  $('#room-code').readOnly = true;
  $('#join-name').value = '';
  $('#join-name').placeholder = 'ชื่อทีม';
  $('#join-name').required = true;
}

function toast(message) {
  const toast = $('#toast');
  const parent = $('dialog[open]') || document.body;
  parent.append(toast);
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3200);
}
function send(message) {
  if (socket?.readyState !== WebSocket.OPEN) { toast('ยังเชื่อมต่อไม่ได้ ลองเชื่อมต่อใหม่'); return false; }
  if (message.type === 'shoot' && state?.tournament) message.attempt = state.tournament.attempt;
  socket.send(JSON.stringify(message));
  return true;
}

function storedTeam(code) {
  if (!code) return null;
  if (joinedTeams.has(code)) return joinedTeams.get(code);
  try { return JSON.parse(localStorage.getItem(`aim-party-team-${code}`)); }
  catch { return null; }
}

function joinRoom(code, name) {
  const key = code.trim().toUpperCase();
  const resume = storedTeam(key);
  return resume ? send({ type: 'resume-tournament', code: key, ...resume }) : send({ type: 'join', code: key, name });
}
function nickname() { savedName = ($('#player-name')?.value.trim() || savedName || 'Player').slice(0, 20); try { localStorage.setItem('brawl-name', savedName); } catch { /* No storage is needed to join. */ } return savedName; }
function sound(kind) {
  if (muted) return;
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume();
    const oscillator = audio.createOscillator(), gain = audio.createGain(); oscillator.connect(gain); gain.connect(audio.destination);
    const frequency = { shot: 280, empty: 110, hit: 920, sabotage: 520, countdown: 680, go: 1300, miss: 140 }[kind];
    if (kind === 'shot' && isPeek()) {
      const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * .075), audio.sampleRate), data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
      const noise = audio.createBufferSource(), shotGain = audio.createGain(); noise.buffer = buffer; shotGain.gain.value = .08;
      noise.connect(shotGain); shotGain.connect(audio.destination); noise.start(); noise.onended = () => { noise.disconnect(); shotGain.disconnect(); };
    }
    oscillator.type = kind === 'shot' ? 'triangle' : 'sine'; oscillator.frequency.setValueAtTime(frequency, audio.currentTime); oscillator.frequency.exponentialRampToValueAtTime(frequency * 1.5, audio.currentTime + .1);
    gain.gain.setValueAtTime(.035, audio.currentTime); gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .15); oscillator.start(); oscillator.stop(audio.currentTime + .16);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  } catch { /* Silent play remains available. */ }
}
let arena;
try { arena = createArena($('#arena'), shot => { const sent = send({ type: 'shoot', ...shot }); if (sent) { sound('shot'); updateAmmoHud(); } return sent; }, () => { sound('empty'); feedback('กระสุนหมด รอเป้าชุดถัดไป'); }); }
catch { $('#arena').hidden = true; toast('สนาม 3D เปิดไม่ได้ ลอง Chrome หรือ Edge ที่เปิด Hardware acceleration'); }
const demoPlayers = SEATS.map((_, seat) => ({ id: `demo-${seat}`, seat, color: COLORS[seat], name: ['YOU', 'BYTE', 'PIXEL', 'MERGE'][seat] }));
const demoTargets = [];
let demoSeed = 17;
const demoRandom = () => ((demoSeed = (demoSeed * 1664525 + 1013904223) >>> 0) / 4294967296);
for (let i = 0; i < 24; i++) demoTargets.push(makeBall(`demo-${i}`, demoPlayers[i % 4].id, demoTargets, Date.now() - 1000, demoRandom));
function demo(mode = chosenMode) { selectScene(mode); if (isArcade(mode)) { arcadeScene?.setActive(false); arcadeScene?.sync(null, null); return; } arena?.setActive(false); arena?.setMode(mode); arena?.setPlayers(mode === 'peek' ? [] : demoPlayers, null); arena?.sync(mode === 'peek' ? [] : demoTargets); }
demo();

function playerDetail(player, lobby) {
  if (lobby) {
    if (isPeek()) return 'สนามส่วนตัว';
    return isArcade() ? 'สนามร่วม · เมาส์คนละเครื่อง' : SEATS[player.seat].name;
  }
  if (isPeek()) return `ยิงถูก ${player.hits} · ยิงหลอก ${player.decoyHits}`;
  if (player.denied) return `ถูกตัด ${player.denied} ลูก`;
  if (canSabotage(player)) return 'ปลดล็อกป่วนเพื่อนแล้ว';
  if (player.bot) return 'บอตฝึกซ้อม';
  if (!player.connected) return 'ออกจากห้อง';
  if (player.teamName) return player.name;
  return player.id === state.host ? 'หัวหน้าห้อง' : 'ผู้เล่น';
}

function rows(players, lobby = false) {
  const totals = state.tournament?.totals;
  const sorted = totals ? [...players].sort((a, b) => totals[b.id] - totals[a.id] || a.seat - b.seat)
    : lobby ? [...players].sort((a, b) => a.seat - b.seat) : ranking(players);
  return sorted.map(p => {
    const quota = isPeek() ? '' : `<small>/${RULES.quota - p.denied}</small>`;
    const score = totals ? liveTournamentScore(p) : `<span class="player-score">${p.score}${quota}</span>`;
    return `<div class="player-row ${p.id === myId ? 'is-you' : ''}" style="--player:${p.color}">
      <span class="seat-number">${p.seat + 1}</span>
      <span class="player-info">
        <strong>${esc(p.teamName ?? p.name)} ${p.id === myId ? '<em>คุณ</em>' : ''}</strong>
        <small>${esc(playerDetail(p, lobby))}</small>
      </span>
      ${lobby ? `<span class="ready">${p.id === state.host ? 'HOST' : 'พร้อม'}</span>` : score}
    </div>`;
  }).join('');
}

function liveTournamentScore(player) {
  return `<span class="live-tournament-score"><strong>${formatTourScore(state.tournament.totals[player.id])}</strong><small>ดิบ ${player.score.toLocaleString()}</small></span>`;
}
function homeMarkup() {
  return `<section class="home"><div class="hero-copy">
    <span class="eyebrow">AIM TRAINER MEETS PARTY GAME</span>
    <h1>เล็งให้ไว.<br/> ยิงให้ถูกเป้า!</h1>
    <button class="button tournament-create" data-action="create-tournament">
      ${icon('trophy')} สร้าง Tournament <small>4 ทีม · 4 ด่าน</small>
    </button>
    <fieldset class="mode-picker"><legend>เลือกเล่นทีละด่าน</legend>
      ${Object.entries(modes).map(([id, m]) => `<label class="mode-option"><input type="radio" name="game-mode" value="${id}" ${chosenMode === id ? 'checked' : ''}/><span><strong>${esc(m.name)}</strong><small>${m.subtitle}</small></span></label>`).join('')}
    </fieldset>
    <p id="mode-description"></p><div class="facts" id="mode-facts"></div>
    <div class="join-controls">
      <label for="player-name">ขอชื่อไว้ประกาศผู้ชนะหน่อย</label>
      <div class="name-field"><span class="name-marker">1</span><input id="player-name" maxlength="20" autocomplete="nickname" placeholder="ชื่อที่เพื่อนเรียก" value="${esc(savedName)}"/></div>
      <div class="action-row"><button class="button primary" data-action="create">สร้างห้อง ${icon('users')}</button><button class="button secondary" data-action="join">เข้าห้องเพื่อน</button></div>
      <button class="practice-link" data-action="practice">${icon('play')} ลองเล่นกับบอตก่อน</button>
      <p class="input-note">เล่นพร้อมกันใช้คนละเครื่องเข้าห้องเดียวกัน<br/>ลองคนเดียวได้ มีบอตจำลองผู้เล่นอีก 3 คน</p>
    </div>
  </div><div class="arena-note"><span class="mini-balloon">${icon('aim')}</span><div><strong id="mode-note"></strong><p>เลือกเล่นแยกด่าน คะแนนเริ่มใหม่ทุกเกม</p></div></div></section>`;
}

function updateHomeMode() {
  if (screen !== 'home') return;
  const m = modes[chosenMode];
  $('#mode-description').innerHTML = m.description;
  $('#mode-facts').innerHTML = `<span>${icon('users')} 4 คน</span><span>${icon('aim')} ${m.fact}</span><span>${m.length}</span>`;
  $('#mode-note').textContent = m.note;
  for (const b of document.querySelectorAll('[data-action="create"],[data-action="join"],[data-action="practice"]')) b.disabled = !online || (!isArcade(chosenMode) && !arena);
  $('[data-action="create-tournament"]').disabled = !online || !arena;
}

function lobbyMarkup() {
  const m = modes[state.mode];
  return `<section class="lobby-layout"><div class="lobby-copy"><span class="eyebrow">${esc(m.name)}</span><h1>${m.title}</h1><p>ชวนเพื่อนมาครบ 4 คน หรือให้บอตมาร่วมวง</p><div class="room-share"><span>รหัสห้อง</span><button data-action="copy-code" class="room-code">${esc(state.code)} ${icon('copy')}</button><button data-action="share" class="share-link">คัดลอกลิงก์ชวนเพื่อน ${icon('copy')}</button></div><p class="rule-summary">${m.rules}</p><p class="input-note">ผู้เล่นใช้คนละเครื่องเข้าลิงก์ห้องเดียวกัน<br/>ช่องว่างจะเติมบอตให้เมื่อเริ่มเกม</p></div><div class="panel lobby-panel"><div class="panel-heading"><h2>ผู้เล่นในห้อง</h2><span id="player-count">${state.players.length} / 4</span></div><div id="lobby-players">${rows(state.players, true)}</div><div class="empty-seats" id="empty-seats"></div><p class="fill-note"></p><button class="button primary full" data-action="start">เริ่มสนุกกัน ${icon('play')}</button><button class="text-button full" data-action="leave">ออกจากห้อง</button></div></section>`;
}
function arcadePlayMarkup() {
  const m = modes[state.mode];
  return `<section class="arcade-hud"><h1 class="visually-hidden">${esc(m.name)}</h1><ol id="arcade-players" class="arcade-players"></ol><div class="arcade-status panel"><div class="arcade-copy"><span id="arcade-round"></span><strong id="arcade-stage"></strong><small id="arcade-detail"></small><div id="hit-feedback" aria-live="polite"></div></div><div class="arcade-clock"><strong id="arcade-timer">0.0</strong><span>วินาที</span></div><div class="arcade-ammo"><span>กระสุนของคุณ</span><strong id="arcade-ammo">0</strong></div></div><div id="countdown-layer" class="countdown-layer" hidden><div class="color-briefing" style="--player:#4a75ed"><p>${esc(m.name)}${state.tournament ? ' · พร้อม 4/4 ทีม' : ''}</p><h2>${state.mode === 'memory' ? 'จำดาว แล้วแย่งยิงให้ทัน' : 'เป็ดบินเป็นคู่ เล็งให้ไว'}</h2><p>${state.tournament ? tournamentRules[state.mode] : m.rules}</p><p>คลิกซ้ายเพื่อยิง · ทุกคนเห็นสนามเดียวกัน</p></div><strong id="countdown-number" hidden>3</strong><p id="countdown-hint">เตรียมพร้อม</p></div></section>`;
}

function playMarkup() {
  if (isArcade()) return arcadePlayMarkup();
  const me = state.players.find(p => p.id === myId), colorName = SEATS[me.seat].name.replace('ฝั่ง', 'สี');
  const briefing = isPeek() ? `<p>PEEK &amp; DECOY · สนามของคุณ</p><div class="peek-legend"><span>${peekFigureSvg(false)}<b>ยิงโจร ${state.tournament ? tourDeltaText(TOURNAMENT_POINTS.peekHit) : '+1'}</b></span><span>${peekFigureSvg(true)}<b>ห้ามยิงเจ้าหญิง ${state.tournament ? tourDeltaText(-TOURNAMENT_POINTS.peekDecoy) : '−2'}</b></span></div><h2>ยิงโจรคาดผ้าปิดตา</h2><p class="briefing-number">เล็งพ้นตัวประกัน · ระวังโจรข้อมือสีชมพู</p><p>วงเขียว → เหลือง → แดง = เวลาที่เหลือ<br/>2 นัดต่อชุด · 1.5 วินาที · วงเตือนไม่ได้รับรองว่าเป็นโจรจริง</p>` : `<p>เป้าของคุณในรอบนี้</p><span class="briefing-ball" aria-hidden="true">${me.seat + 1}</span><h2>ยิงลูกบอล${colorName}</h2><p class="briefing-number">หมายเลข ${me.seat + 1}</p>`;
  return `<section class="game-hud"><div class="timer"><span>TIME LEFT</span><strong id="match-timer">01:00</strong><div class="timer-track"><i id="timer-progress"></i></div></div><div class="leaderboard panel"><div class="panel-heading"><h2>${state.tournament ? 'คะแนนสะสม' : 'ใครนำอยู่?'}</h2><span>${esc(state.code)}</span></div><div id="live-players"></div></div><div id="hit-feed" class="hit-feed"></div><div id="crosshair" class="crosshair" hidden aria-hidden="true">+</div><div id="hit-feedback" aria-live="polite"></div><div class="mission panel" id="mission"><span class="mission-swatch" id="mission-swatch">1</span><div class="mission-copy"><strong id="mission-title"></strong><span id="mission-detail"></span></div><div class="own-score"><strong id="my-score">0</strong><span id="my-quota">/20</span></div></div>${isPeek() ? `<div class="ammo-panel panel" id="ammo-panel"><span>ARCADE SIGHT · กระสุน</span><strong id="ammo-count">2 / 2</strong><div class="ammo-rounds" aria-hidden="true"><i></i><i></i></div><small id="ammo-hint">2 นัดต่อชุดเป้า</small></div>` : ''}<div class="stats-chip"><span>แม่นยำ <b id="my-accuracy">0%</b></span><span>${isPeek() ? 'ยิงหลอก' : 'ตัดเพื่อน'} <b id="my-sabotaged">0</b> ${isPeek() ? 'ครั้ง' : 'ลูก'}</span></div><div class="control-hint">${isPeek() ? 'เลื่อนเมาส์เพื่อเล็ง · คลิกยิง · 2 นัดต่อชุด' : 'คลิกซ้ายเพื่อยิง <span>·</span> Esc เพื่อปล่อยเมาส์'}</div><div id="countdown-layer" class="countdown-layer" hidden><div class="color-briefing" style="--player:${isPeek() ? PEEK.realColor : COLORS[me.seat]}">${briefing}</div><strong id="countdown-number" hidden>3</strong><p id="countdown-hint"></p></div><div id="resume-layer" class="resume-layer" hidden><div class="panel"><span class="eyebrow">THE CLOCK IS STILL TICKING</span><h2>กลับไปเล็งเป้ากัน</h2><p>รอบนี้ยังไม่จบ เวลายังเดินอยู่</p><button class="button primary full" data-action="resume">กลับเข้าสนาม ${icon('aim')}</button><button class="text-button full" data-action="leave">ออกจากรอบนี้</button></div></div></section>`;
}
function resultsMarkup() {
  const sorted = ranking(state.players), winners = sorted.filter(p => p.score === sorted[0].score), me = state.players.find(p => p.id === myId), won = winners.some(p => p.id === myId);
  const brawl = state.mode === 'brawl', ducks = state.mode === 'ducks', cleared = brawl && state.players.every(canSabotage), seconds = Math.ceil((state.endsAt - state.startsAt) / 1000);
  const outcome = state.mode === 'memory' ? 'เล่นครบ 8 รอบแล้ว' : ducks ? `เป็ดออกครบ ${DUCKS.flights * 2} ตัวแล้ว` : cleared ? 'เก็บครบทั้งสนาม จบรอบทันที' : 'หมดเวลาแล้ว';
  return `<section class="results-layout"><div class="result-copy"><div class="trophy">${icon('trophy')}</div><span class="eyebrow">${esc(modes[state.mode].name)}</span><h1>${won ? 'รอบนี้ขออวดหน่อย!' : 'แก้มืออีกรอบไหม?'}</h1><p>${outcome} · ใช้เวลา ${seconds} วินาที</p><p>${winners.length > 1 ? `ชนะร่วมกัน ${winners.length} คน` : `${esc(winners[0].name)} ทำคะแนนได้มากที่สุด`}</p><div class="result-stats"><div><strong>${me.score}${brawl ? `<small>/${RULES.quota - me.denied}</small>` : ''}</strong><span>คะแนนของคุณ</span></div><div><strong>${brawl ? me.sabotaged : ducks ? me.hits : me.decoyHits}</strong><span>${brawl ? 'ลูกที่คุณตัดเพื่อน' : ducks ? 'เป็ดที่คุณยิงได้' : 'ครั้งที่ยิงเป้าหลอก'}</span></div></div>${brawl ? me.denied ? `<p class="denied-note">รอบนี้คุณถูกตัดไป ${me.denied} ลูก</p>` : '' : `<p class="denied-note">ยิงโดน ${me.hits} เป้า · ${ducks ? `ใช้กระสุน ${me.shots} นัด` : `ถูกหักรวม ${me.penalties} คะแนน`}</p>`}</div><div class="panel result-panel"><div class="panel-heading"><h2 id="results-heading">ผลการแข่งขัน</h2><span>${seconds} วินาที</span></div><div class="result-table-wrap" tabindex="0" role="region" aria-labelledby="results-heading"><table class="result-table"><thead><tr><th scope="col">อันดับ</th><th scope="col">ผู้เล่น</th><th scope="col">คะแนน</th><th scope="col">${brawl ? 'ตัดเพื่อน' : 'ยิงโดน'}</th><th scope="col">${brawl ? 'ถูกตัด' : ducks ? 'ยิงพลาด' : 'ยิงหลอก'}</th><th scope="col">แม่นยำ</th></tr></thead><tbody>${sorted.map(p => `<tr class="${p.id === myId ? 'is-you' : ''}" style="--player:${p.color}"><td>${sorted.findIndex(other => other.score === p.score) + 1}</td><th scope="row"><span class="result-seat">${p.seat + 1}</span>${esc(p.name)}${p.id === myId ? ' (คุณ)' : ''}</th><td class="result-points">${p.score}</td><td>${brawl ? p.sabotaged : p.hits}</td><td>${brawl ? p.denied : ducks ? p.shots - p.hits : p.decoyHits}</td><td>${accuracy(p)}%</td></tr>`).join('')}</tbody></table></div><button class="button primary full" data-action="rematch" ${state.host === myId ? '' : 'disabled'}>${state.host === myId ? 'กลับห้องรอ • เล่นอีกรอบ' : 'รอหัวหน้าห้องเริ่มรอบใหม่'} ${icon('play')}</button><button class="text-button full" data-action="leave">กลับหน้าหลัก</button></div></section>`;
}
function selectScene(mode) {
  document.body.dataset.mode = mode;
  document.title = state ? `AIM PARTY · ${state.tournament ? 'Tournament · ' : ''}${modes[mode].name}` : 'AIM PARTY · Hackathon Arena';
  if (viewMode === mode) return;
  viewMode = mode; arcadeScene?.dispose(); arcadeScene = null;
  arena?.setActive(false); arena?.setVisible(!isArcade(mode));
  $('#arcade-arena').hidden = !isArcade(mode);
  if (isArcade(mode)) {
    if (document.pointerLockElement) document.exitPointerLock();
    const factory = mode === 'ducks' ? createDuckScene : createMemoryScene;
    arcadeScene = factory($('#arcade-arena'), shot => { const sent = send({ type: 'shoot', ...shot }); if (sent) sound('shot'); return sent; });
  } else { if (mode === 'peek' && document.pointerLockElement) document.exitPointerLock(); arena?.setMode(mode); }
}

function render() {
  const mode = state?.mode || chosenMode;
  const next = !state ? 'home' : ['briefing', 'countdown', 'playing'].includes(state.phase) ? 'playing' : state.phase;
  const attempt = state?.tournament?.attempt;
  const changed = screen !== next || renderedAttempt !== attempt;
  if (changed) {
    if ($('#screen #toast')) document.body.append($('#toast'));
    screen = next; renderedAttempt = attempt; document.body.dataset.screen = screen;
    $('#screen').innerHTML = ({ home: homeMarkup, lobby: lobbyMarkup, playing: playMarkup, results: resultsMarkup,
      'tournament-ready': () => readyMarkup(state, myId, modes), 'tournament-results': () => tournamentResultsMarkup(state, myId, modes) })[screen]();
  }
  selectScene(mode);
  if (changed) {
    lastArcadeStage = '';
    if (screen === 'playing' && !isArcade()) { arena?.setPlayers(state.players, myId); arena?.setActive(true, state.players.find(p => p.id === myId).seat); }
    else if (screen !== 'playing') { if (document.pointerLockElement) document.exitPointerLock(); demo(mode); }
  }
  updateHomeMode(); updateHud();
  if (changed && screen === 'tournament-ready') {
    const dialog = $('#tournament-ready');
    dialog.addEventListener('cancel', event => event.preventDefault());
    dialog.showModal();
  }
  if (changed && screen === 'tournament-results') {
    $('#tournament-results-heading').focus();
    if (office) {
      const next = $('.tournament-results [data-action="leave"]');
      next.dataset.action = 'next-tournament';
      next.textContent = 'เข้าร่วมรอบถัดไป';
    }
  }
}

function updateHud() {
  if (screen === 'tournament-ready') updateTournamentReady($('#tournament-ready'), state, myId);
  if (screen === 'tournament-results') $('#tournament-save').textContent = state.tournament.savePending
    ? 'เครื่องโฮสต์กำลังลองบันทึกอีกครั้ง คุณดาวน์โหลดผลได้แล้ว'
    : 'บันทึกผลลงเครื่องโฮสต์แล้ว';
  if (screen === 'lobby') {
    $('#lobby-players').innerHTML = rows(state.players, true); $('#player-count').textContent = `${state.players.length} / 4`;
    $('#empty-seats').innerHTML = SEATS.map((_, i) => state.players.some(p => p.seat === i) ? '' : `<div><span style="--player:${COLORS[i]}">${i + 1}</span>มุมว่าง รอเพื่อนเข้ามา</div>`).join('');
    const host = state.host === myId; $('[data-action="start"]').disabled = !host; $('.fill-note').textContent = host ? 'เริ่มได้เลย มุมที่ว่างจะเติมบอตให้' : 'รอหัวหน้าห้องเริ่มรอบ';
    arena?.setPlayers(state.players, null);
  }
  if (screen !== 'playing') return;
  if (isArcade()) { updateArcadeHud(); return; }
  const me = state.players.find(p => p.id === myId), unlocked = !isPeek() && canSabotage(me), count = state.targets.filter(t => t.owner === myId).length;
  $('#live-players').innerHTML = rows(state.players); $('#my-score').textContent = me.score; $('#my-quota').textContent = `/${RULES.quota - me.denied}`; $('#my-quota').hidden = isPeek();
  $('#my-accuracy').textContent = `${accuracy(me)}%`; $('#my-sabotaged').textContent = isPeek() ? me.decoyHits : me.sabotaged;
  $('#mission-swatch').textContent = isPeek() ? '2' : me.seat + 1; $('#mission').style.setProperty('--player', isPeek() ? PEEK.realColor : me.color); $('#mission').classList.toggle('unlocked', unlocked);
  $('#mission-title').textContent = isPeek() ? 'ยิงโจรคาดตา · ห้ามยิงเจ้าหญิง' : unlocked ? 'เคลียร์แล้ว! ยิงสีเพื่อนได้เลย' : `ยิงลูก${['สีน้ำเงิน', 'สีส้ม', 'สีเหลือง', 'สีม่วง'][me.seat]} หมายเลข ${me.seat + 1}`;
  $('#mission-detail').textContent = isPeek() ? 'โจร +1 · ตัวประกัน / โจรปลอม −2 · ต่ำสุด 0' : unlocked ? 'ตัดโอกาสทำคะแนนของเพื่อน ลูกที่ตัดไม่บวกคะแนนให้คุณ' : `บนเวที ${count} · รอเติม ${RULES.quota - me.spawned}${me.denied ? ` · ถูกตัด ${me.denied}` : ''}`;
  if (state.tournament && (isPeek() || unlocked)) $('#mission-detail').textContent = tournamentRules[state.mode];
  if (state.mode === 'brawl' && state.phase === 'playing') {
    const total = remainingBalls(state.players);
    if (total <= 20) $('#mission-detail').textContent = `ท้ายเกมเหลือรวม ${total} ลูก · ความเร็ว ${(state.brawlSpeed ?? 1).toFixed(2)}×`;
  }
  if (isPeek()) { arena?.setAmmo(me.ammo, state.wave); updateAmmoHud(); }
  $('#countdown-layer').hidden = !['briefing', 'countdown'].includes(state.phase);
  $('#countdown-layer').classList.toggle('is-counting', state.phase === 'countdown');
  $('#countdown-number').hidden = state.phase !== 'countdown';
  $('#countdown-hint').textContent = state.phase === 'briefing' ? isPeek() ? 'จำเป้าจริงกับเป้าหลอกไว้ เตรียมพร้อม' : 'จำสีของคุณไว้ กำลังจะเริ่มนับถอยหลัง' : isPeek() ? 'เป้าจะโผล่ 1.5 วินาทีต่อชุด ดูให้ชัดก่อนยิง' : 'เก็บลูกของตัวเองที่เหลือให้หมด แล้วไปป่วนเพื่อน';
  if (state.tournament && state.phase === 'briefing') $('#countdown-hint').textContent = 'พร้อม 4/4 ทีม · กำลังจะเริ่มนับถอยหลัง';
  arena?.setPlayers(state.players, myId); arena?.sync(state.targets, Date.now() + offset); updateResume();
}
function updateArcadeHud() {
  const a = state.arcade, me = state.players.find(p => p.id === myId);
  $('#arcade-players').innerHTML = [...state.players].sort((a, b) => a.seat - b.seat).map(p => `<li class="${p.id === myId ? 'is-you' : ''}" style="--player:${p.color}"><span class="seat-number">${p.seat + 1}</span><div><strong>${esc(p.teamName ?? p.name)}${p.id === myId ? ' · คุณ' : ''}</strong><small>${p.bot ? 'บอต · ' : ''}${p.ammo} นัด</small></div>${state.tournament ? liveTournamentScore(p) : `<b>${p.score}</b>`}</li>`).join('');
  const memory = state.mode === 'memory';
  const labels = memory ? { memorize: 'จำให้แม่น!', shuffle: 'ตามลูกเดิมให้ทัน', fire: 'ยิง!', reveal: 'เฉลย!' } : { ready: 'เตรียมยิง', flying: 'ยิง!', escaping: 'เป็ดบินหนีแล้ว', between: 'เตรียมเป็ดคู่ถัดไป', done: `ครบ ${DUCKS.flights * 2} ตัวแล้ว` };
  const stage = state.phase === 'playing' ? labels[a?.stage] || 'เตรียมพร้อม' : 'เตรียมพร้อม';
  $('#arcade-stage').textContent = stage;
  $('#arcade-round').textContent = `${modes[state.mode].name} · ${memory ? `รอบ ${a?.round || 1} / 8` : `คู่ที่ ${Math.max(1, a?.flight || 1)} / ${a?.flights || DUCKS.flights}`} · ${state.code}`;
  $('#arcade-ammo').textContent = `${me.ammo} / ${memory ? 1 : 3}`;
  const detail = $('#arcade-detail');
  if (!memory) detail.textContent = `คนละ 3 นัดต่อคู่ · ${state.tournament ? 'คะแนนดิบ' : 'ใครยิงถึงก่อนรับคะแนน'} · ดำ 500 / น้ำเงิน 1,000 / แดง 1,500`;
  else if (a?.stage === 'shuffle') detail.textContent = `สลับ ${a.pass} / 4 · ห้ามยิงระหว่างสลับ`;
  else if (a?.stage === 'reveal') detail.textContent = 'เฉลยตำแหน่งและคะแนน ก่อนเริ่มรอบถัดไป';
  else if (state.tournament) detail.textContent = tournamentRules.memory;
  else detail.textContent = a?.stage === 'fire' ? 'คนละ 1 นัด · ดาว +3 · ลูกต้องห้าม −3 · ลูกอื่น 0' : 'จำดาว +3 และลูกต้องห้าม −3 ให้ทัน 0.9 วินาที';
  $('#countdown-layer').hidden = state.phase === 'playing';
  $('#countdown-layer').classList.toggle('is-counting', state.phase === 'countdown');
  $('#countdown-number').hidden = state.phase !== 'countdown';
  $('#countdown-hint').textContent = state.phase === 'briefing' ? 'อ่านกติกา แล้วเตรียมเมาส์ให้พร้อม' : 'ทุกคนเห็นเป้าเดียวกัน ใครยิงถึงก่อนรับคะแนน';
  const stageKey = `${a?.round || a?.flight}:${a?.stage}`;
  if (state.phase === 'playing' && stageKey !== lastArcadeStage) { clearTimeout(feedbackTimer); $('#hit-feedback').className = ''; $('#hit-feedback').textContent = stage; lastArcadeStage = stageKey; if (a?.stage === 'fire' || a?.stage === 'flying') sound('go'); }
  arcadeScene?.sync({ ...state, now: Date.now() + offset }, myId); arcadeScene?.setActive(state.phase === 'playing');
  updateArcadeClock(Date.now() + offset);
}
function updateArcadeClock(now) {
  const until = state.phase === 'playing' ? state.arcade?.stageEndsAt || now : state.startsAt;
  $('#arcade-timer').textContent = (Math.max(0, until - now) / 1000).toFixed(1);
  if (state.phase === 'countdown') {
    const count = Math.max(1, Math.ceil((state.startsAt - now) / 1000)); $('#countdown-number').textContent = count;
    if (count !== lastCount) { lastCount = count; sound('countdown'); }
  }
}
function updateResume() {
  if (screen !== 'playing' || isArcade()) return;
  $('#resume-layer').hidden = state.phase !== 'playing' || !!arena?.freeAim || !!document.pointerLockElement;
  $('#crosshair').hidden = !!arena?.freeAim || state.phase !== 'playing';
}
function updateAmmoHud() {
  if (screen !== 'playing' || !isPeek()) return;
  const ammo = arena?.ammo ?? 0, text = `${ammo} / ${PEEK.ammo}`;
  if ($('#ammo-count').textContent !== text) $('#ammo-count').textContent = text;
  $('#ammo-panel').classList.toggle('is-empty', ammo === 0);
  document.querySelectorAll('.ammo-rounds i').forEach((round, index) => round.classList.toggle('is-spent', index >= ammo));
  $('#ammo-hint').textContent = state.phase !== 'playing' ? '2 นัดต่อชุดเป้า' : ammo ? 'ชุดใหม่เติมกระสุนอัตโนมัติ' : 'กระสุนหมด · รอชุดถัดไป';
}
function feedback(text, sabotage = false) { const el = $('#hit-feedback'); if (!el) return; if (el.textContent !== text) el.textContent = text; el.className = sabotage ? 'visible sabotage' : 'visible'; clearTimeout(feedbackTimer); feedbackTimer = setTimeout(() => { el.className = ''; el.textContent = ''; }, 650); }
function connection(value) {
  online = value; document.body.classList.toggle('online', value); $('#connection').textContent = value ? ping ? `${ping} ms` : 'เชื่อมต่อแล้ว' : 'ออฟไลน์';
  updateHomeMode();
}
function connect() {
  clearTimeout(reconnectTimer);
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/play?brawl=1`);
  socket.addEventListener('open', () => {
    connection(true);
    const code = new URLSearchParams(location.search).get('room')?.toUpperCase();
    const resume = storedTeam(code);
    if (resume) send({ type: 'resume-tournament', code, ...resume });
  });
  socket.addEventListener('message', event => {
    let m; try { m = JSON.parse(event.data); } catch { return; }
    if (m.type === 'hello') { myId = m.id; offset = m.now - Date.now(); }
    if (m.type === 'joined') {
      myId = m.id;
      history.replaceState(null, '', `?room=${m.code}`);
      if (m.resume) {
        joinedTeams.set(m.code, m.resume);
        try { localStorage.setItem(`aim-party-team-${m.code}`, JSON.stringify(m.resume)); }
        catch { toast('เบราว์เซอร์บันทึกข้อมูลทีมไม่ได้ โปรดเปิดแท็บนี้ไว้'); }
      }
      if (autoStart) { autoStart = false; send({ type: 'start' }); }
    }
    if (m.type === 'state') {
      const previousPhase = state?.phase, previousPlayer = state?.players.find(p => p.id === myId);
      const wasUnlocked = state?.mode === 'brawl' && previousPlayer && canSabotage(previousPlayer);
      if (m.targetIds) m.targets = restoreBrawlTargets(m, state);
      // Don't move every ball back and forth as individual packets arrive late.
      if (m.mode !== 'brawl' || previousPhase !== 'playing') offset = m.now - Date.now() + ping / 2;
      state = m; chosenMode = m.mode; render();
      if (m.phase === 'briefing' && previousPhase !== 'briefing') lastCount = 0;
      if (previousPhase !== 'playing' && m.phase === 'playing') sound('go');
      if (m.phase === 'playing' && m.mode === 'brawl' && !wasUnlocked && canSabotage(m.players.find(p => p.id === myId))) { toast('เก็บลูกของตัวเองหมดแล้ว! ไปตัดลูกของเพื่อนได้'); sound('go'); }
      if (m.phase !== previousPhase && ['results', 'tournament-ready', 'tournament-results'].includes(m.phase)) { if (previousPhase) sound('go'); feed = []; }
    }
    if (m.type === 'shot' && m.mode === 'brawl' && m.player === myId && state?.phase === 'playing') {
      const me = state.players.find(p => p.id === myId);
      me.shots = m.shots ?? me.shots + 1;
      $('#my-accuracy').textContent = `${accuracy(me)}%`;
    }
    if (m.type === 'shot' && m.player !== myId) {
      if (m.mode === 'memory') arcadeScene?.tracer(m);
      else arena?.tracer(m);
    }
    if (m.type === 'hit' && isArcade(m.mode)) {
      arcadeScene?.burst(m);
      if (m.player === myId) {
        sound(m.delta < 0 ? 'miss' : 'hit');
        const points = state.tournament ? tourDeltaText(m.tourDelta) : m.delta > 0 ? `+${m.delta}` : m.delta;
        feedback(m.delta > 0 ? points : m.delta < 0 ? `${points} ลูกต้องห้าม!` : 'ลูกธรรมดา · 0 คะแนน', m.delta < 0);
      }
    } else if (m.type === 'hit') {
      const p = state.players.find(p => p.id === m.player), owner = state.players.find(p => p.id === m.owner);
      const points = state.tournament ? tourDeltaText(m.tourDelta) : m.penalty ? String(m.delta) : '+1';
      arena?.burst(m.target, m.mode === 'peek' ? m.penalty ? PEEK.decoyColor : PEEK.realColor : owner.color);
      if (m.mode === 'peek' && m.target.disguised) arena?.reveal(m.target);
      if (m.player === myId) {
        sound(m.penalty ? 'miss' : m.sabotage ? 'sabotage' : 'hit');
        if (m.penalty) {
          const label = m.target.disguised ? 'เจ้าหญิงปลอมตัว!' : m.target.hostage === 'captive' ? 'โดนตัวประกัน!' : 'เป้าหลอก!';
          feedback(`${label} ${points}`, true);
        } else feedback(m.sabotage ? 'ตัดคะแนน!' : points, m.sabotage);
      }
      if (m.sabotage && m.owner === myId) feedback(state.tournament ? `ถูกตัดลูก ${points}` : 'เพื่อนตัดลูกของคุณ!', true);
      const label = m.sabotage ? `ตัด ${owner.teamName ?? owner.name}${state.tournament ? ' ' + points : ''}` : m.penalty ? `เป้าหลอก ${points}` : points;
      feed.unshift({ label, name: p.teamName ?? p.name, color: p.color, sabotage: m.sabotage, at: Date.now() });
      feed = feed.slice(0, 3);
      renderFeed();
    }
    if (m.type === 'blocked') { feedback('ยิงสีตัวเองให้ครบก่อน'); sound('miss'); }
    if (m.type === 'empty') { sound('empty'); feedback(state?.mode === 'memory' ? 'ใช้สิทธิ์ยิงแล้ว รอรอบถัดไป' : 'กระสุนหมด รอเป้าชุดถัดไป'); }
    if (m.type === 'miss') { sound('miss'); if (isPeek() || isArcade()) feedback(m.stolen ? 'เพื่อนยิงลูกนี้ไปก่อนแล้ว' : 'ยิงพลาด'); else if (m.stolen) feedback('ลูกนี้ถูกยิงไปแล้ว'); }
    if (m.type === 'error') { autoStart = false; toast(m.message); }
    if (m.type === 'pong') {
      ping = Math.max(1, Math.round(performance.now() - m.sent));
      const sample = m.now - Date.now() + ping / 2;
      offset = state?.mode === 'brawl' && state.phase === 'playing' ? offset + Math.max(-3, Math.min(3, sample - offset)) : sample;
      connection(true);
    }
    if (m.type === 'left' || m.type === 'session-replaced') {
      state = null; feed = []; history.replaceState(null, '', location.pathname); render();
      if (m.type === 'session-replaced') toast('ทีมนี้เชื่อมต่อผ่านแท็บอื่นแล้ว');
    }
  });
  socket.addEventListener('close', () => {
    connection(false); autoStart = false; state = null; feed = [];
    if (document.pointerLockElement) document.exitPointerLock();
    render();
    $('#connection').innerHTML = '<button data-action="reconnect">เชื่อมต่อใหม่</button>';
    const code = new URLSearchParams(location.search).get('room');
    if (storedTeam(code)) {
      reconnectTimer = setTimeout(connect, 1500);
      toast('หลุดจากเซิร์ฟเวอร์ กำลังกลับเข้าทีมเดิม');
    } else toast('หลุดจากเซิร์ฟเวอร์ กดเชื่อมต่อใหม่เพื่อเข้าห้องอีกครั้ง');
  });
  socket.addEventListener('error', () => connection(false));
}
function renderFeed() {
  const list = $('#hit-feed');
  if (!list) return;
  list.innerHTML = feed.filter(p => Date.now() - p.at < 3000).map(p =>
    `<div style="--player:${p.color}"><strong>${esc(p.name)}</strong>${icon(p.sabotage ? 'aim' : 'balloon')}<span>${esc(p.label)}</span></div>`
  ).join('');
}
function cursorFallback() { if (arena?.freeAim) return; arena?.setFreeAim(true); $('#free-aim').checked = true; toast('เบราว์เซอร์ล็อกเมาส์ไม่ได้ ใช้เคอร์เซอร์คลิกเป้าแทน'); updateResume(); }
async function lock() { if (isArcade() || arena?.freeAim || document.pointerLockElement) return; try { await arena?.lock(); } catch { cursorFallback(); } }
async function copy(value) {
  try { await navigator.clipboard.writeText(value); toast('คัดลอกแล้ว ส่งให้เพื่อนได้เลย'); }
  catch { const input = document.createElement('textarea'); input.value = value; ($('dialog[open]') || document.body).append(input); input.select(); const copied = document.execCommand('copy'); input.remove(); toast(copied ? 'คัดลอกแล้ว ส่งให้เพื่อนได้เลย' : value); }
}
app.addEventListener('change', event => { if (event.target.name === 'game-mode') { chosenMode = event.target.value; updateHomeMode(); demo(); } });
app.addEventListener('click', async event => {
  const action = event.target.closest('[data-action]')?.dataset.action;
  switch (action) {
    case 'home': if (state) send({ type: 'leave' }); break;
    case 'create': send({ type: 'create', name: nickname(), mode: chosenMode }); sound('countdown'); break;
    case 'create-tournament': $('#create-tournament-dialog').showModal(); break;
    case 'restart-tournament': send({ type: 'restart-tournament-stage', attempt: state.tournament.attempt }); break;
    case 'download-tournament': downloadTournament(state.tournament.result); break;
    case 'practice': autoStart = true; if (!send({ type: 'create', name: nickname(), mode: chosenMode })) autoStart = false; sound('countdown'); break;
    case 'join': $('#join-name').value = nickname(); $('#join-dialog').showModal(); break;
    case 'how': $('#how-dialog').showModal(); break;
    case 'settings': if (document.pointerLockElement) document.exitPointerLock(); $('#settings-dialog').showModal(); break;
    case 'close-dialog': event.target.closest('dialog').close(); break;
    case 'start': send({ type: 'start' }); sound('countdown'); lock(); break;
    case 'resume': lock(); break;
    case 'leave': send({ type: 'leave' }); break;
    case 'rematch': send({ type: 'rematch' }); break;
    case 'copy-code': if (state) copy(state.code); break;
    case 'next-tournament': if (!state?.tournament?.savePending) location.replace(location.pathname); break;
    case 'share': if (state) copy(location.origin + location.pathname + (office ? '' : '?room=' + state.code)); break;
    case 'sound': muted = !muted; $('[data-action="sound"]').innerHTML = icon(muted ? 'mute' : 'sound'); $('[data-action="sound"]').setAttribute('aria-label', muted ? 'เปิดเสียง' : 'ปิดเสียง'); if (!muted) sound('hit'); break;
    case 'reconnect': if (!online && socket?.readyState !== WebSocket.CONNECTING) connect(); break;
  }
});
app.addEventListener('submit', event => {
  switch (event.target.id) {
    case 'join-form':
      event.preventDefault();
      if (joinRoom($('#room-code').value, $('#join-name').value.trim() || nickname())) $('#join-dialog').close();
      break;
    case 'create-tournament-form':
      event.preventDefault();
      if (send({ type: 'create', mode: 'tournament', name: $('#team-name').value.trim() })) $('#create-tournament-dialog').close();
      break;
    case 'tournament-ready-form': {
      event.preventDefault();
      const me = state.players.find(p => p.id === myId);
      if (send({ type: 'tournament-ready', attempt: state.tournament.attempt, ready: !me.ready, name: $('#stage-player').value.trim() })) sound('countdown');
      break;
    }
  }
});
$('#free-aim').addEventListener('change', e => { arena?.setFreeAim(e.target.checked); if (document.pointerLockElement) document.exitPointerLock(); updateResume(); });
$('#sensitivity').addEventListener('input', e => { arena?.setSensitivity(Number(e.target.value)); $('#sensitivity-value').textContent = (Number(e.target.value) / .0022).toFixed(2); });
$('#fov').addEventListener('input', e => { arena?.setFov(Number(e.target.value)); $('#fov-value').textContent = `${e.target.value}°`; });
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', updateResume);
document.addEventListener('pointerlockchange', updateResume); document.addEventListener('pointerlockerror', cursorFallback);
let lastCount = 0;
setInterval(() => {
  if (screen !== 'playing') return;
  const now = Date.now() + offset;
  if (isArcade()) { updateArcadeClock(now); return; }
  const seconds = state.phase !== 'playing' ? state.duration : Math.max(0, Math.ceil((state.endsAt - now) / 1000));
  $('#match-timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`; $('#match-timer').classList.toggle('time-low', seconds <= 10);
  $('#timer-progress').style.width = `${seconds / state.duration * 100}%`;
  if (state.phase === 'countdown') { const count = Math.max(1, Math.ceil((state.startsAt - now) / 1000)); $('#countdown-number').textContent = count; if (count !== lastCount) { lastCount = count; sound('countdown'); } }
  if (isPeek() && state.phase === 'playing') { const remaining = Math.max(0, (Math.min(state.endsAt, state.startsAt + (state.wave + 1) * PEEK.waveMs) - now) / 1000); $('#mission-detail').textContent = `ชุดที่ ${state.wave + 1}/${Math.ceil(state.duration * 1000 / PEEK.waveMs)} · เหลือ ${remaining.toFixed(1)} วิ · 2 นัด · ${state.tournament ? `โจร ${tourDeltaText(TOURNAMENT_POINTS.peekHit)} / เจ้าหญิง ${tourDeltaText(-TOURNAMENT_POINTS.peekDecoy)}` : 'โจร +1 / เจ้าหญิง −2'}`; }
  renderFeed();
}, 100);
setInterval(() => { if (online) send({ type: 'ping', sent: performance.now() }); }, 4000);
render(); connect();
if (linkCode && !storedTeam(linkCode)) $('#join-dialog').showModal();
window.addEventListener('pagehide', () => { clearTimeout(reconnectTimer); socket?.close(); arena?.dispose(); arcadeScene?.dispose(); audio?.close(); });
