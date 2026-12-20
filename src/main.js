import { language, languagePicker, serverMessage, setLanguage, t } from './i18n.js';
import './style.css';
import { startObserver } from './observer.js';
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
const colorNames = ['blue', 'orange', 'yellow', 'purple'];
function translatedModes() {
  return {
    brawl: { name: 'Balloon Brawl', subtitle: t('brawlSubtitle'), description: t('brawlDescription'), note: t('brawlNote'), fact: t('brawlQuota'), length: t('oneMinute'), title: t('brawlTitle'), rules: t('brawlRules') },
    peek: { name: 'Peek & Decoy', subtitle: t('peekSubtitle'), description: t('peekDescription'), note: t('peekNote'), fact: t('peekWaveLength'), length: t('oneMinute'), title: t('peekTitle'), rules: t('peekRules') },
    ducks: { name: 'Retro Duck Hunt', subtitle: t('ducksSubtitle'), description: t('ducksDescription'), note: t('ducksNote'), fact: t('ducksCount', DUCKS.flights * 2), length: t('ducksFlights', DUCKS.flights), title: t('ducksTitle'), rules: t('ducksRules', DUCKS.flights * 2, DUCKS.flights * 2) },
    memory: { name: 'Shuffle & Shoot', subtitle: t('memorySubtitle'), description: t('memoryDescription'), note: t('memoryNote'), fact: t('memoryCount'), length: t('eightRounds'), title: t('memoryTitle'), rules: t('memoryRules', memoryShuffleMs(1) / 1000, memoryShuffleMs(MEMORY.rounds) / 1000) },
  };
}
let modes = translatedModes();
const isArcade = (mode = state?.mode) => mode === 'ducks' || mode === 'memory';
let arcadeScene, viewMode, lastArcadeStage = '';
const isPeek = () => state?.mode === 'peek';
const accuracy = p => p.shots ? Math.round((state?.mode === 'brawl' ? p.score + p.sabotaged : p.hits) / p.shots * 100) : 0;
const app = $('#app'), linkCode = new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 5) || '';
const office = document.querySelector('meta[name="aim-office"]')?.content;
function renderShell() {
  document.documentElement.lang = language;
  document.querySelector('meta[name="description"]').content = t('description');
  $('#arena').setAttribute('aria-label', t(isPeek() || (!state && chosenMode === 'peek') ? 'peekCanvas' : 'brawlCanvas'));
  $('#arcade-arena').setAttribute('aria-label', t('arcadeCanvas'));
  app.innerHTML = `
<header class="topbar"><button class="brand" data-action="home" aria-label="${t('homeLabel')}"><span class="brand-icon">${icon('ball')}</span><span>AIM<b>PARTY</b></span></button><span class="edition">HACKATHON EDITION</span><div class="tools">${languagePicker()}<span class="connection"><i></i><span id="connection">${t('connecting')}</span></span><button class="how-link" data-action="how">${t('howToPlay')}</button><button class="icon-button" data-action="sound" aria-label="${t('mute')}">${icon('sound')}</button><button class="icon-button" data-action="settings" aria-label="${t('settings')}">${icon('settings')}</button></div></header>
<main id="screen"></main>
<footer class="footer"><span>Built for a little friendly competition.</span><span>${t('footer')}</span></footer>
<dialog id="join-dialog"><div class="dialog-top">${languagePicker()}<button class="icon-button" data-action="close-dialog" aria-label="${t('close')}">${icon('close')}</button></div><h2>${t('joinRoom')}</h2><p>${t('joinHint')}</p><form id="join-form"><label for="join-name">${t('yourName')}</label><input id="join-name" autocomplete="nickname" maxlength="20" placeholder="${t('displayName')}" value="${esc(savedName)}"/><label for="room-code">${t('roomCode')}</label><input id="room-code" autocomplete="off" maxlength="5" minlength="5" pattern="[A-Za-z2-9]{5}" placeholder="ABCDE" required value="${esc(linkCode)}"/><button class="button primary" type="submit">${t('joinAction', icon('users'))}</button></form></dialog>
<dialog id="how-dialog"><div class="dialog-top"><span>A LITTLE CHAOS. A LOT OF FUN.</span><button class="icon-button" data-action="close-dialog" aria-label="${t('close')}">${icon('close')}</button></div><h2>${t('howTitle')}</h2>
<div class="how-step">${icon('trophy')}<div>
  <h3>${t('howTournament')}</h3>
  <p>${t('howTournamentRules')}</p>
  ${TOURNAMENT_MODES.map(mode => `<p><strong>${esc(modes[mode].name)}</strong> ${tournamentRules[mode]}</p>`).join('')}
</div></div>
<h3>${t('howScoring')}</h3><h3>Balloon Brawl</h3><div class="how-step">${icon('users')}<div><h3>${t('howArena')}</h3><p>${t('howArenaBody')}</p></div></div><div class="how-step">${icon('ball')}<div><h3>${t('howQuota')}</h3><p>${t('howQuotaBody')}</p></div></div><div class="how-step">${icon('aim')}<div><h3>${t('howSabotage')}</h3><p>${t('howSabotageBody')}</p></div></div><div class="how-step">${icon('aim')}<div><h3>${t('howPeek')}</h3><p>${t('howPeekBody')}</p></div></div><div class="how-step">${icon('aim')}<div><h3>Retro Duck Hunt</h3><p>${t('howDucksBody', DUCKS.flights * 2, DUCKS.flights, DUCKS.flights * 2)}</p></div></div><div class="how-step">${icon('ball')}<div><h3>Shuffle &amp; Shoot</h3><p>${t('howMemoryBody', memoryShuffleMs(1) / 1000, memoryShuffleMs(MEMORY.rounds) / 1000)}</p></div></div><p class="input-note">${t('howDevices')}</p><p class="tie-note">${t('howWin')}</p><button class="button primary" data-action="close-dialog">${t('howDone')}</button></dialog>
<dialog id="settings-dialog"><div class="dialog-top">${languagePicker()}<button class="icon-button" data-action="close-dialog" aria-label="${t('close')}">${icon('close')}</button></div><h2>${t('aimSettings')}</h2><label class="check-label"><input id="free-aim" type="checkbox" checked/> ${t('cursorMode')}</label><p>${t('cursorDetails')}</p><div class="setting-row"><label for="sensitivity">${t('sensitivity')}</label><output id="sensitivity-value">1.00</output></div><input id="sensitivity" type="range" min="0.0006" max="0.005" step="0.0001" value="0.0022"/><div class="setting-row"><label for="fov">${t('fov')}</label><output id="fov-value">62°</output></div><input id="fov" type="range" min="50" max="85" step="1" value="62"/><button class="button primary" data-action="close-dialog">${t('done')}</button></dialog>`;

  app.insertAdjacentHTML('beforeend', `<dialog id="create-tournament-dialog" aria-labelledby="create-tournament-heading">
  <div class="dialog-top"><h2 id="create-tournament-heading">${t('createTournament')}</h2><button class="icon-button" data-action="close-dialog" aria-label="${t('close')}">${icon('close')}</button></div>
  <div class="create-language">${languagePicker()}</div>
  <p>${t('tournamentInstructions')}</p>
  <ol class="tournament-order">${TOURNAMENT_MODES.map(mode => `<li>${esc(modes[mode].name)}</li>`).join('')}</ol>
  <p>${t('tournamentPoints')}</p>
  <form id="create-tournament-form"><label for="team-name">${t('teamForDevice')}</label><input id="team-name" maxlength="20" required autofocus />
  <button class="button primary" type="submit">${t('createRoom', icon('trophy'))}</button></form>
</dialog>`);

  if (office) {
    $('#join-dialog h2').textContent = t('joinTournament');
    $('#join-dialog p').textContent = office === 'github'
      ? t('publicNotice')
      : t('privateNotice');
    $('#room-code').readOnly = true;
    $('#join-name').value = '';
    $('#join-name').placeholder = t('teamName');
    $('label[for="join-name"]').textContent = t('teamName');
    $('#join-name').required = true;
  }

  $('#free-aim').addEventListener('change', e => { arena?.setFreeAim(e.target.checked); if (document.pointerLockElement) document.exitPointerLock(); updateResume(); });
  $('#sensitivity').addEventListener('input', e => { arena?.setSensitivity(Number(e.target.value)); $('#sensitivity-value').textContent = (Number(e.target.value) / .0022).toFixed(2); });
  $('#fov').addEventListener('input', e => { arena?.setFov(Number(e.target.value)); $('#fov-value').textContent = `${e.target.value}°`; });
  for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', updateResume);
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
  if (socket?.readyState !== WebSocket.OPEN) { toast(t('notConnected')); return false; }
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
const demoPlayers = SEATS.map((_, seat) => ({ id: `demo-${seat}`, seat, color: COLORS[seat], name: ['YOU', 'BYTE', 'PIXEL', 'MERGE'][seat] }));
const demoTargets = [];
let demoSeed = 17;
const demoRandom = () => ((demoSeed = (demoSeed * 1664525 + 1013904223) >>> 0) / 4294967296);
for (let i = 0; i < 24; i++) demoTargets.push(makeBall(`demo-${i}`, demoPlayers[i % 4].id, demoTargets, Date.now() - 1000, demoRandom));
function demo(mode = chosenMode) { selectScene(mode); if (isArcade(mode)) { arcadeScene?.setActive(false); arcadeScene?.sync(null, null); return; } arena?.setActive(false); arena?.setMode(mode); arena?.setPlayers(mode === 'peek' ? [] : demoPlayers, null); arena?.sync(mode === 'peek' ? [] : demoTargets); }

function playerDetail(player, lobby) {
  if (lobby) {
    if (isPeek()) return t('ownLane');
    return isArcade() ? t('sharedArena') : t(colorNames[player.seat] + 'Side');
  }
  if (isPeek()) return t('hitDetail', player.hits, player.decoyHits);
  if (player.denied) return t('lostBalls', player.denied);
  if (canSabotage(player)) return t('sabotageUnlocked');
  if (player.bot) return t('practiceBot');
  if (!player.connected) return t('leaveRoom');
  if (player.teamName) return player.name;
  return player.id === state.host ? t('host') : t('player');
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
        <strong>${esc(p.teamName ?? p.name)} ${p.id === myId ? t('youTag') : ''}</strong>
        <small>${esc(playerDetail(p, lobby))}</small>
      </span>
      ${lobby ? `<span class="ready">${p.id === state.host ? t('host') : t('ready')}</span>` : score}
    </div>`;
  }).join('');
}

function liveTournamentScore(player) {
  return `<span class="live-tournament-score"><strong>${formatTourScore(state.tournament.totals[player.id])}</strong><small>${t('rawValue', player.score.toLocaleString())}</small></span>`;
}
function homeMarkup() {
  return `<section class="home"><div class="hero-copy">
    <span class="eyebrow">AIM TRAINER MEETS PARTY GAME</span>
    <h1>${t('heroFirst')}<br/> ${t('heroSecond')}</h1>
    <button class="button tournament-create" data-action="create-tournament">
      ${t('tournamentAction', icon('trophy'))} <small>${t('tournamentSize')}</small>
    </button>
    <fieldset class="mode-picker"><legend>${t('singleGame')}</legend>
      ${Object.entries(modes).map(([id, m]) => `<label class="mode-option"><input type="radio" name="game-mode" value="${id}" ${chosenMode === id ? 'checked' : ''}/><span><strong>${esc(m.name)}</strong><small>${m.subtitle}</small></span></label>`).join('')}
    </fieldset>
    <p id="mode-description"></p><div class="facts" id="mode-facts"></div>
    <div class="join-controls">
      <label for="player-name">${t('nicknameLabel')}</label>
      <div class="name-field"><span class="name-marker">1</span><input id="player-name" maxlength="20" autocomplete="nickname" placeholder="${t('nicknameHint')}" value="${esc(savedName)}"/></div>
      <div class="action-row"><button class="button primary" data-action="create">${t('createRoom', icon('users'))}</button><button class="button secondary" data-action="join">${t('joinRoom')}</button></div>
      <button class="practice-link" data-action="practice">${t('practice', icon('play'))}</button>
      <p class="input-note">${t('devices')}<br/>${t('practiceHint')}</p>
    </div>
  </div><div class="arena-note"><span class="mini-balloon">${icon('aim')}</span><div><strong id="mode-note"></strong><p>${t('singleGameNotice')}</p></div></div></section>`;
}

function updateHomeMode() {
  if (screen !== 'home') return;
  const m = modes[chosenMode];
  $('#mode-description').innerHTML = m.description;
  $('#mode-facts').innerHTML = `<span>${t('playerCount', icon('users'))}</span><span>${icon('aim')} ${m.fact}</span><span>${m.length}</span>`;
  $('#mode-note').textContent = m.note;
  for (const b of document.querySelectorAll('[data-action="create"],[data-action="join"],[data-action="practice"]')) b.disabled = !online || (!isArcade(chosenMode) && !arena);
  $('[data-action="create-tournament"]').disabled = !online || !arena;
}

function lobbyMarkup() {
  const m = modes[state.mode];
  return `<section class="lobby-layout"><div class="lobby-copy"><span class="eyebrow">${esc(m.name)}</span><h1>${m.title}</h1><p>${t('invitePlayers')}</p><div class="room-share"><span>${t('roomCode')}</span><button data-action="copy-code" class="room-code">${esc(state.code)} ${icon('copy')}</button><button data-action="share" class="share-link">${t('copyInvite', icon('copy'))}</button></div><p class="rule-summary">${m.rules}</p><p class="input-note">${t('deviceHint')}<br/>${t('fillBots')}</p></div><div class="panel lobby-panel"><div class="panel-heading"><h2>${t('playersInRoom')}</h2><span id="player-count">${state.players.length} / 4</span></div><div id="lobby-players">${rows(state.players, true)}</div><div class="empty-seats" id="empty-seats"></div><p class="fill-note"></p><button class="button primary full" data-action="start">${t('start', icon('play'))}</button><button class="text-button full" data-action="leave">${t('leaveRoom')}</button></div></section>`;
}
function arcadePlayMarkup() {
  const m = modes[state.mode];
  return `<section class="arcade-hud"><h1 class="visually-hidden">${esc(m.name)}</h1><ol id="arcade-players" class="arcade-players"></ol><div class="arcade-status panel"><div class="arcade-copy"><span id="arcade-round"></span><strong id="arcade-stage"></strong><small id="arcade-detail"></small><div id="hit-feedback" aria-live="polite"></div></div><div class="arcade-clock"><strong id="arcade-timer">0.0</strong><span>${t('seconds')}</span></div><div class="arcade-ammo"><span>${t('yourAmmo')}</span><strong id="arcade-ammo">0</strong></div></div><div id="countdown-layer" class="countdown-layer" hidden><div class="color-briefing" style="--player:#4a75ed"><p>${esc(m.name)}${state.tournament ? t('allReady') : ''}</p><h2>${state.mode === 'memory' ? t('memoryBrief') : t('ducksBrief')}</h2><p>${state.tournament ? tournamentRules[state.mode] : m.rules}</p><p>${t('arcadeControl')}</p></div><strong id="countdown-number" hidden>3</strong><p id="countdown-hint">${t('getReady')}</p></div></section>`;
}

function playMarkup() {
  if (isArcade()) return arcadePlayMarkup();
  const me = state.players.find(p => p.id === myId), colorName = t(colorNames[me.seat]);
  const briefing = isPeek() ? `<p>${t('peekLabel')}</p><div class="peek-legend"><span>${peekFigureSvg(false)}<b>${t('banditLabel', state.tournament ? tourDeltaText(TOURNAMENT_POINTS.peekHit) : '+1')}</b></span><span>${peekFigureSvg(true)}<b>${t('princessLabel', state.tournament ? tourDeltaText(-TOURNAMENT_POINTS.peekDecoy) : '−2')}</b></span></div><h2>${t('banditBrief')}</h2><p class="briefing-number">${t('hostageBrief')}</p><p>${t('timerRings')}<br/>${t('waveBrief')}</p>` : `<p>${t('yourTarget')}</p><span class="briefing-ball" aria-hidden="true">${me.seat + 1}</span><h2>${t('shootColor', colorName)}</h2><p class="briefing-number">${t('number', me.seat + 1)}</p>`;
  return `<section class="game-hud"><div class="timer"><span>${t('timeLeft')}</span><strong id="match-timer">01:00</strong><div class="timer-track"><i id="timer-progress"></i></div></div><div class="leaderboard panel"><div class="panel-heading"><h2>${state.tournament ? t('runningScores') : t('leaderboard')}</h2><span>${esc(state.code)}</span></div><div id="live-players"></div></div><div id="hit-feed" class="hit-feed"></div><div id="crosshair" class="crosshair" hidden aria-hidden="true">+</div><div id="hit-feedback" aria-live="polite"></div><div class="mission panel" id="mission"><span class="mission-swatch" id="mission-swatch">1</span><div class="mission-copy"><strong id="mission-title"></strong><span id="mission-detail"></span></div><div class="own-score"><strong id="my-score">0</strong><span id="my-quota">/20</span></div></div>${isPeek() ? `<div class="ammo-panel panel" id="ammo-panel"><span>${t('arcadeAmmo')}</span><strong id="ammo-count">2 / 2</strong><div class="ammo-rounds" aria-hidden="true"><i></i><i></i></div><small id="ammo-hint">${t('ammoHint')}</small></div>` : ''}<div class="stats-chip"><span>${t('accuracy')} <b id="my-accuracy">0%</b></span><span>${isPeek() ? t('decoys') : t('sabotages')} <b id="my-sabotaged">0</b> ${isPeek() ? t('timesUnit') : t('ballUnit')}</span></div><div class="control-hint">${isPeek() ? t('peekControls') : t('brawlControls')}</div><div id="countdown-layer" class="countdown-layer" hidden><div class="color-briefing" style="--player:${isPeek() ? PEEK.realColor : COLORS[me.seat]}">${briefing}</div><strong id="countdown-number" hidden>3</strong><p id="countdown-hint"></p></div><div id="resume-layer" class="resume-layer" hidden><div class="panel"><span class="eyebrow">THE CLOCK IS STILL TICKING</span><h2>${t('resumeTitle')}</h2><p>${t('resumeDetail')}</p><button class="button primary full" data-action="resume">${t('resume', icon('aim'))}</button><button class="text-button full" data-action="leave">${t('leaveRound')}</button></div></div></section>`;
}
function resultsMarkup() {
  const sorted = ranking(state.players), winners = sorted.filter(p => p.score === sorted[0].score), me = state.players.find(p => p.id === myId), won = winners.some(p => p.id === myId);
  const brawl = state.mode === 'brawl', ducks = state.mode === 'ducks', cleared = brawl && state.players.every(canSabotage), seconds = Math.ceil((state.endsAt - state.startsAt) / 1000);
  const outcome = state.mode === 'memory' ? t('memoryEnd') : ducks ? t('ducksEnd', DUCKS.flights * 2) : cleared ? t('brawlEnd') : t('timeUp');
  return `<section class="results-layout"><div class="result-copy"><div class="trophy">${icon('trophy')}</div><span class="eyebrow">${esc(modes[state.mode].name)}</span><h1>${won ? t('winnerTitle') : t('rematchTitle')}</h1><p>${t('elapsed', outcome, seconds)}</p><p>${winners.length > 1 ? t('tie', winners.length) : t('leader', esc(winners[0].name))}</p><div class="result-stats"><div><strong>${me.score}${brawl ? `<small>/${RULES.quota - me.denied}</small>` : ''}</strong><span>${t('yourScore')}</span></div><div><strong>${brawl ? me.sabotaged : ducks ? me.hits : me.decoyHits}</strong><span>${brawl ? t('ballsDenied') : ducks ? t('ducksHit') : t('decoyHits')}</span></div></div>${brawl ? me.denied ? `<p class="denied-note">${t('deniedCount', me.denied)}</p>` : '' : `<p class="denied-note">${t('hitCount', me.hits, ducks ? t('shotsUsed', me.shots) : t('penaltyTotal', me.penalties))}</p>`}</div><div class="panel result-panel"><div class="panel-heading"><h2 id="results-heading">${t('results')}</h2><span>${t('secondsValue', seconds)}</span></div><div class="result-table-wrap" tabindex="0" role="region" aria-labelledby="results-heading"><table class="result-table"><thead><tr><th scope="col">${t('rank')}</th><th scope="col">${t('player')}</th><th scope="col">${t('score')}</th><th scope="col">${brawl ? t('sabotages') : t('hits')}</th><th scope="col">${brawl ? t('denied') : ducks ? t('misses') : t('decoys')}</th><th scope="col">${t('accuracy')}</th></tr></thead><tbody>${sorted.map(p => `<tr class="${p.id === myId ? 'is-you' : ''}" style="--player:${p.color}"><td>${sorted.findIndex(other => other.score === p.score) + 1}</td><th scope="row"><span class="result-seat">${p.seat + 1}</span>${esc(p.name)}${p.id === myId ? t('you') : ''}</th><td class="result-points">${p.score}</td><td>${brawl ? p.sabotaged : p.hits}</td><td>${brawl ? p.denied : ducks ? p.shots - p.hits : p.decoyHits}</td><td>${accuracy(p)}%</td></tr>`).join('')}</tbody></table></div><button class="button primary full" data-action="rematch" ${state.host === myId ? '' : 'disabled'}>${state.host === myId ? t('rematch') : t('waitRematch')} ${icon('play')}</button><button class="text-button full" data-action="leave">${t('backHome')}</button></div></section>`;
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

function render(languageChanged = false) {
  const mode = state?.mode || chosenMode;
  const next = !state ? 'home' : ['briefing', 'countdown', 'playing'].includes(state.phase) ? 'playing' : state.phase;
  const attempt = state?.tournament?.attempt;
  const changed = languageChanged || screen !== next || renderedAttempt !== attempt;
  if (changed) {
    if ($('#screen #toast')) document.body.append($('#toast'));
    screen = next; renderedAttempt = attempt; document.body.dataset.screen = screen;
    $('#screen').innerHTML = ({ home: homeMarkup, lobby: lobbyMarkup, playing: playMarkup, results: resultsMarkup,
      'tournament-ready': () => readyMarkup(state, myId, modes), 'tournament-results': () => tournamentResultsMarkup(state, myId, modes) })[screen]();
  }
  selectScene(mode);
  if (changed && !languageChanged) {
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
      next.textContent = t('nextTournament');
    }
  }
}

function updateHud() {
  if (screen === 'tournament-ready') updateTournamentReady($('#tournament-ready'), state, myId);
  if (screen === 'tournament-results') $('#tournament-save').textContent = state.tournament.savePending
    ? t('savePending')
    : t('saved');
  if (screen === 'lobby') {
    $('#lobby-players').innerHTML = rows(state.players, true); $('#player-count').textContent = `${state.players.length} / 4`;
    $('#empty-seats').innerHTML = SEATS.map((_, i) => state.players.some(p => p.seat === i) ? '' : `<div><span style="--player:${COLORS[i]}">${i + 1}</span>${t('openSeat')}</div>`).join('');
    const host = state.host === myId; $('[data-action="start"]').disabled = !host; $('.fill-note').textContent = host ? t('botHint') : t('waitHost');
    arena?.setPlayers(state.players, null);
  }
  if (screen !== 'playing') return;
  if (isArcade()) { updateArcadeHud(); return; }
  const me = state.players.find(p => p.id === myId), unlocked = !isPeek() && canSabotage(me), count = state.targets.filter(t => t.owner === myId).length;
  $('#live-players').innerHTML = rows(state.players); $('#my-score').textContent = me.score; $('#my-quota').textContent = `/${RULES.quota - me.denied}`; $('#my-quota').hidden = isPeek();
  $('#my-accuracy').textContent = `${accuracy(me)}%`; $('#my-sabotaged').textContent = isPeek() ? me.decoyHits : me.sabotaged;
  $('#mission-swatch').textContent = isPeek() ? '2' : me.seat + 1; $('#mission').style.setProperty('--player', isPeek() ? PEEK.realColor : me.color); $('#mission').classList.toggle('unlocked', unlocked);
  $('#mission-title').textContent = isPeek() ? t('peekMission') : unlocked ? t('brawlUnlocked') : t('brawlMission', t(colorNames[me.seat]), me.seat + 1);
  $('#mission-detail').textContent = isPeek() ? t('peekPoints') : unlocked ? t('sabotageDetail') : t('ballCount', count, RULES.quota - me.spawned, me.denied ? t('deniedDetail', me.denied) : '');
  if (state.tournament && (isPeek() || unlocked)) $('#mission-detail').textContent = tournamentRules[state.mode];
  if (state.mode === 'brawl' && state.phase === 'playing') {
    const total = remainingBalls(state.players);
    if (total <= 20) $('#mission-detail').textContent = t('finalRush', total, (state.brawlSpeed ?? 1).toFixed(2));
  }
  if (isPeek()) { arena?.setAmmo(me.ammo, state.wave); updateAmmoHud(); }
  $('#countdown-layer').hidden = !['briefing', 'countdown'].includes(state.phase);
  $('#countdown-layer').classList.toggle('is-counting', state.phase === 'countdown');
  $('#countdown-number').hidden = state.phase !== 'countdown';
  $('#countdown-hint').textContent = state.phase === 'briefing' ? isPeek() ? t('peekCountdown') : t('colorCountdown') : isPeek() ? t('peekDuration') : t('brawlHint');
  if (state.tournament && state.phase === 'briefing') $('#countdown-hint').textContent = t('allReadyCountdown');
  arena?.setPlayers(state.players, myId); arena?.sync(state.targets, Date.now() + offset); updateResume();
}
function updateArcadeHud() {
  const a = state.arcade, me = state.players.find(p => p.id === myId);
  $('#arcade-players').innerHTML = [...state.players].sort((a, b) => a.seat - b.seat).map(p => `<li class="${p.id === myId ? 'is-you' : ''}" style="--player:${p.color}"><span class="seat-number">${p.seat + 1}</span><div><strong>${esc(p.teamName ?? p.name)}${p.id === myId ? t('youSuffix') : ''}</strong><small>${t('ammoCount', p.bot ? t('botPrefix') : '', p.ammo)}</small></div>${state.tournament ? liveTournamentScore(p) : `<b>${p.score}</b>`}</li>`).join('');
  const memory = state.mode === 'memory';
  const labels = memory ? { memorize: t('memorize'), shuffle: t('track'), fire: t('fire'), reveal: t('reveal') } : { ready: t('readyToShoot'), flying: t('fire'), escaping: t('escaped'), between: t('nextPair'), done: t('allDucks', DUCKS.flights * 2) };
  const stage = state.phase === 'playing' ? labels[a?.stage] || t('getReady') : t('getReady');
  $('#arcade-stage').textContent = stage;
  $('#arcade-round').textContent = `${modes[state.mode].name} · ${memory ? t('memoryRound', a?.round || 1) : t('flight', Math.max(1, a?.flight || 1), a?.flights || DUCKS.flights)} · ${state.code}`;
  $('#arcade-ammo').textContent = `${me.ammo} / ${memory ? 1 : 3}`;
  const detail = $('#arcade-detail');
  if (!memory) detail.textContent = t('duckValues', state.tournament ? t('rawScore') : t('firstHit'));
  else if (a?.stage === 'shuffle') detail.textContent = t('shuffleNotice', a.pass);
  else if (a?.stage === 'reveal') detail.textContent = t('revealNotice');
  else if (state.tournament) detail.textContent = tournamentRules.memory;
  else detail.textContent = a?.stage === 'fire' ? t('memoryShot') : t('memorizeNotice');
  $('#countdown-layer').hidden = state.phase === 'playing';
  $('#countdown-layer').classList.toggle('is-counting', state.phase === 'countdown');
  $('#countdown-number').hidden = state.phase !== 'countdown';
  $('#countdown-hint').textContent = state.phase === 'briefing' ? t('briefingHint') : t('sharedTargets');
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
  $('#ammo-hint').textContent = state.phase !== 'playing' ? t('ammoHint') : ammo ? t('reloadHint') : t('waitForWave');
}
function feedback(text, sabotage = false) { const el = $('#hit-feedback'); if (!el) return; if (el.textContent !== text) el.textContent = text; el.className = sabotage ? 'visible sabotage' : 'visible'; clearTimeout(feedbackTimer); feedbackTimer = setTimeout(() => { el.className = ''; el.textContent = ''; }, 650); }
function changeLanguage(next) {
  if (next === language) return;
  // Repaint the menus without reconnecting, losing edits or resetting the round.
  const dialog = $('dialog[open]')?.id;
  const inputs = [...app.querySelectorAll('input[id]')].map(({ id, value, checked }) => ({ id, value, checked }));
  const reconnect = !!$('[data-action="reconnect"]');
  document.body.append($('#toast'));
  $('#toast').classList.remove('visible');
  setLanguage(next);
  modes = translatedModes();
  renderShell();
  arcadeScene?.refreshLanguage();
  feed = [];
  render(true);
  for (const input of inputs) {
    const field = document.getElementById(input.id);
    if (field) { field.value = input.value; field.checked = input.checked; }
  }
  $('#sensitivity-value').textContent = (Number($('#sensitivity').value) / .0022).toFixed(2);
  $('#fov-value').textContent = $('#fov').value + '°';
  const audioButton = $('[data-action="sound"]');
  audioButton.innerHTML = icon(muted ? 'mute' : 'sound');
  audioButton.setAttribute('aria-label', muted ? t('unmute') : t('mute'));
  if (online) connection(true);
  else if (reconnect) $('#connection').innerHTML = t('reconnect');
  const modal = dialog && document.getElementById(dialog);
  if (modal && !modal.open) modal.showModal();
  (modal || app).querySelector('[data-language][aria-pressed="true"]')?.focus({ preventScroll: true });
}

function connection(value) {
  online = value; document.body.classList.toggle('online', value); $('#connection').textContent = value ? ping ? `${ping} ms` : t('connected') : t('offline');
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
        catch { toast(t('keepTab')); }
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
      if (m.phase === 'playing' && m.mode === 'brawl' && !wasUnlocked && canSabotage(m.players.find(p => p.id === myId))) { toast(t('unlockToast')); sound('go'); }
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
        feedback(m.delta > 0 ? points : m.delta < 0 ? t('trapHit', points) : t('neutralBall'), m.delta < 0);
      }
    } else if (m.type === 'hit') {
      const p = state.players.find(p => p.id === m.player), owner = state.players.find(p => p.id === m.owner);
      const points = state.tournament ? tourDeltaText(m.tourDelta) : m.penalty ? String(m.delta) : '+1';
      arena?.burst(m.target, m.mode === 'peek' ? m.penalty ? PEEK.decoyColor : PEEK.realColor : owner.color);
      if (m.mode === 'peek' && m.target.disguised) arena?.reveal(m.target);
      if (m.player === myId) {
        sound(m.penalty ? 'miss' : m.sabotage ? 'sabotage' : 'hit');
        if (m.penalty) {
          const label = m.target.disguised ? t('disguised') : m.target.hostage === 'captive' ? t('hostageHit') : t('decoyHit');
          feedback(`${label} ${points}`, true);
        } else feedback(m.sabotage ? t('sabotageHit') : points, m.sabotage);
      }
      if (m.sabotage && m.owner === myId) feedback(state.tournament ? t('lostBall', points) : t('rivalShot'), true);
      const label = m.sabotage ? t('sabotageFeed', owner.teamName ?? owner.name, state.tournament ? ' ' + points : '') : m.penalty ? t('decoyFeed', points) : points;
      feed.unshift({ label, name: p.teamName ?? p.name, color: p.color, sabotage: m.sabotage, at: Date.now() });
      feed = feed.slice(0, 3);
      renderFeed();
    }
    if (m.type === 'blocked') { feedback(t('blocked')); sound('miss'); }
    if (m.type === 'empty') { sound('empty'); feedback(state?.mode === 'memory' ? t('spentShot') : t('noAmmo')); }
    if (m.type === 'miss') { sound('miss'); if (isPeek() || isArcade()) feedback(m.stolen ? t('taken') : t('misses')); else if (m.stolen) feedback(t('alreadyHit')); }
    if (m.type === 'error') { autoStart = false; toast(serverMessage(m.message)); }
    if (m.type === 'pong') {
      ping = Math.max(1, Math.round(performance.now() - m.sent));
      const sample = m.now - Date.now() + ping / 2;
      offset = state?.mode === 'brawl' && state.phase === 'playing' ? offset + Math.max(-3, Math.min(3, sample - offset)) : sample;
      connection(true);
    }
    if (m.type === 'left' || m.type === 'session-replaced') {
      state = null; feed = []; history.replaceState(null, '', location.pathname); render();
      if (m.type === 'session-replaced') toast(t('sessionReplaced'));
    }
  });
  socket.addEventListener('close', () => {
    connection(false); autoStart = false; state = null; feed = [];
    if (document.pointerLockElement) document.exitPointerLock();
    render();
    $('#connection').innerHTML = t('reconnect');
    const code = new URLSearchParams(location.search).get('room');
    if (storedTeam(code)) {
      reconnectTimer = setTimeout(connect, 1500);
      toast(t('rejoining'));
    } else toast(t('disconnected'));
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
function cursorFallback() { if (arena?.freeAim) return; arena?.setFreeAim(true); $('#free-aim').checked = true; toast(t('cursorFallback')); updateResume(); }
async function lock() { if (isArcade() || arena?.freeAim || document.pointerLockElement) return; try { await arena?.lock(); } catch { cursorFallback(); } }
async function copy(value) {
  try { await navigator.clipboard.writeText(value); toast(t('copied')); }
  catch { const input = document.createElement('textarea'); input.value = value; ($('dialog[open]') || document.body).append(input); input.select(); const copied = document.execCommand('copy'); input.remove(); toast(copied ? t('copied') : value); }
}
let lastCount = 0;
function startPlayer() {
  renderShell();
  try { arena = createArena($('#arena'), shot => { const sent = send({ type: 'shoot', ...shot }); if (sent) { sound('shot'); updateAmmoHud(); } return sent; }, () => { sound('empty'); feedback(t('noAmmo')); }); }
  catch { $('#arena').hidden = true; toast(t('noWebgl')); }
  demo();
  app.addEventListener('change', event => { if (event.target.name === 'game-mode') { chosenMode = event.target.value; updateHomeMode(); demo(); } });
  app.addEventListener('click', async event => {
    const picker = event.target.closest('[data-language]');
    if (picker) { changeLanguage(picker.dataset.language); return; }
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
      case 'sound': muted = !muted; $('[data-action="sound"]').innerHTML = icon(muted ? 'mute' : 'sound'); $('[data-action="sound"]').setAttribute('aria-label', muted ? t('unmute') : t('mute')); if (!muted) sound('hit'); break;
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
  document.addEventListener('pointerlockchange', updateResume); document.addEventListener('pointerlockerror', cursorFallback);
  setInterval(() => {
    if (screen !== 'playing') return;
    const now = Date.now() + offset;
    if (isArcade()) { updateArcadeClock(now); return; }
    const seconds = state.phase !== 'playing' ? state.duration : Math.max(0, Math.ceil((state.endsAt - now) / 1000));
    $('#match-timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`; $('#match-timer').classList.toggle('time-low', seconds <= 10);
    $('#timer-progress').style.width = `${seconds / state.duration * 100}%`;
    if (state.phase === 'countdown') { const count = Math.max(1, Math.ceil((state.startsAt - now) / 1000)); $('#countdown-number').textContent = count; if (count !== lastCount) { lastCount = count; sound('countdown'); } }
    if (isPeek() && state.phase === 'playing') { const remaining = Math.max(0, (Math.min(state.endsAt, state.startsAt + (state.wave + 1) * PEEK.waveMs) - now) / 1000); $('#mission-detail').textContent = t('wave', state.wave + 1, Math.ceil(state.duration * 1000 / PEEK.waveMs), remaining.toFixed(1), state.tournament ? t('wavePoints', tourDeltaText(TOURNAMENT_POINTS.peekHit), tourDeltaText(-TOURNAMENT_POINTS.peekDecoy)) : t('waveBase')); }
    renderFeed();
  }, 100);
  setInterval(() => { if (online) send({ type: 'ping', sent: performance.now() }); }, 4000);
  render(); connect();
  if (linkCode && !storedTeam(linkCode)) $('#join-dialog').showModal();
  window.addEventListener('pagehide', () => { clearTimeout(reconnectTimer); socket?.close(); arena?.dispose(); arcadeScene?.dispose(); audio?.close(); });
}

if (document.querySelector('meta[name="aim-observer"]')) startObserver(modes);
else startPlayer();
