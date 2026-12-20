import './observer.css';
import { createArena } from './arena.js';
import { createDuckScene } from './ducks-scene.js';
import { createMemoryScene } from './memory-scene.js';
import { language, languagePicker, setLanguage, t } from './i18n.js';
import { formatTourScore, tournamentRules } from './tournament-ui.js';
import { restoreBrawlTargets } from '../shared/brawl-sync.js';
import { COLORS, remainingBalls } from '../shared/game.js';
import { PEEK } from '../shared/peek.js';
import { TOURNAMENT_MODES } from '../shared/tournament.js';
import { createPlayback, OBSERVER_DELAY_MS } from './observer-playback.js';

const $ = selector => document.querySelector(selector);
const arcadeModes = { ducks: createDuckScene, memory: createMemoryScene };
const pad = n => String(n).padStart(2, '0');

export function startObserver(modes) {
  let state, socket, retry, stopped = false, online = false, offset = 0;
  let playback, animation, needsDraw = false;
  let arena, arcade, cameraMode, noWebGL = false;
  const app = $('#app'), canvas = $('#arena'), board = $('#arcade-arena');
  document.body.dataset.screen = 'observer';
  app.innerHTML = `<header class="watch-header">
    <div class="watch-brand">AIM<b>PARTY</b><span id="watch-live"></span></div>
    <div class="watch-title"><small id="watch-stage"></small><h1 id="watch-game"></h1></div>
    <div class="watch-controls"><div id="watch-language"></div>
      <button type="button" id="watch-fullscreen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/></svg></button>
    </div>
  </header>
  <main class="watch-camera">
    <aside class="watch-clock"><strong id="watch-time"></strong><span id="watch-detail"></span></aside>
    <section class="watch-banner" role="status">
      <small id="watch-label"></small><h2 id="watch-headline"></h2><p id="watch-hint"></p>
      <div id="watch-steps">${TOURNAMENT_MODES.map(() => '<i></i>').join('')}</div>
    </section>
  </main>
  <ol class="watch-scores">${COLORS.map((color, i) => `<li style="--team:${color}">
    <span class="watch-seat">${i+1}</span><div><strong></strong><small></small></div><b></b>
  </li>`).join('')}</ol>`;
  $('.watch-camera').prepend(canvas, board);
  const cards = [...document.querySelectorAll('.watch-scores li')];
  const fullscreen = $('#watch-fullscreen');
  fullscreen.hidden = !document.fullscreenEnabled;
  function fullscreenLabel() {
    fullscreen.title = t(document.fullscreenElement ? 'exitFullscreen' : 'fullscreen');
    fullscreen.setAttribute('aria-label', fullscreen.title);
    fullscreen.setAttribute('aria-pressed', String(!!document.fullscreenElement));
  }
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { fullscreenLabel(); }
  });
  document.addEventListener('fullscreenchange', fullscreenLabel);
  function labels() {
    document.documentElement.lang = language;
    document.title = 'AIM PARTY · ' + t('observer');
    $('#watch-language').innerHTML = languagePicker();
    $('.watch-scores').setAttribute('aria-label', t('teamStandings'));
    fullscreenLabel();
    arcade?.refreshLanguage();
    needsDraw = true;
    render();
  }
  $('#watch-language').addEventListener('click', event => {
    const button = event.target.closest('[data-language]');
    if (!button || button.dataset.language === language) return;
    setLanguage(button.dataset.language);
    labels();
    $('#watch-language [aria-pressed="true"]').focus({ preventScroll: true });
  });

  function updateCamera() {
    needsDraw = true;
    const { mode, players, lane, phase } = state;
    if (cameraMode !== mode) {
      cameraMode = mode;
      arcade?.dispose();
      arcade = null;
      const factory = arcadeModes[mode];
      canvas.hidden = !!factory;
      board.hidden = !factory;
      arena?.setVisible(!factory);
      if (factory) {
        arcade = factory(board);
      } else {
        if (!arena && !noWebGL) {
          try { arena = createArena(canvas, null, null, { observer: true }); }
          catch { noWebGL = true; }
        }
        arena?.setMode(mode);
        arena?.setActive(true);
      }
    }
    const now = Date.now() + offset;
    if (arcade) {
      arcade.sync({ ...state, now }, null);
      arcade.setActive(phase === 'playing');
    } else {
      arena?.setPlayers(players, lane);
      arena?.sync(state.targets, now);
    }
  }

  function clock() {
    if (!online) {
      const remaining = playback?.remaining(performance.now());
      if (remaining > 0) {
        const seconds = String(Math.ceil(remaining / 1000));
        if ($('#watch-headline').textContent !== seconds) $('#watch-headline').textContent = seconds;
      }
      return;
    }
    if (!state) return;
    const now = Date.now() + offset;
    if (state.phase === 'countdown') {
      $('#watch-headline').textContent = Math.max(1, Math.ceil((state.startsAt - now) / 1000));
    } else if (state.phase === 'playing') {
      const ms = Math.max(0, (state.arcade?.stageEndsAt ?? state.endsAt) - now);
      const seconds = Math.ceil(ms / 1000);
      const time = state.arcade ? (ms / 1000).toFixed(1) + 's' : pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
      if ($('#watch-time').textContent !== time) $('#watch-time').textContent = time;
    }
  }

  function render() {
    const { phase, code, players = [], tournament, mode, lane } = state ?? {};
    const totals = tournament?.totals ?? {}, waiting = phase === 'tournament-ready', ended = phase === 'tournament-results';
    const playing = online && phase === 'playing';
    const error = noWebGL && !arcade && playing;
    const stage = tournament?.stageIndex ?? 0;
    app.dataset.online = online;
    app.dataset.phase = phase || 'connecting';
    const buffering = !online && playback?.remaining(performance.now()) > 0;
    $('#watch-live').textContent = online || buffering ? t('delayBadge', OBSERVER_DELAY_MS / 1000) : t(state ? 'offline' : 'connecting');
    $('#watch-stage').textContent = state ? `${t('room')} ${code}   ·   ${t('stageNumber', stage+1, TOURNAMENT_MODES.length)}` : t('observer');
    $('#watch-game').textContent = ended ? t('finalScore') : modes[mode]?.name ?? t('connecting');
    $('.watch-clock').hidden = !playing || error;
    $('.watch-banner').hidden = playing && !error;
    if (buffering) {
      $('#watch-label').textContent = t('buffering');
      $('#watch-hint').textContent = t('delayHint', OBSERVER_DELAY_MS / 1000);
      $('#watch-steps').hidden = true;
    } else if (playing && !error) {
      const a = state.arcade;
      $('#watch-detail').textContent = mode === 'peek' ? t('cameraLane', players.find(p => p.id === lane)?.teamName ?? '')
        : mode === 'ducks' ? t('duckPair', Math.max(1, a.flight), a.flights)
        : mode === 'memory' ? t('round', a.round, a.totalRounds)
        : t('watchSpeed', remainingBalls(players), state.brawlSpeed.toFixed(2));
    } else {
      const ready = players.filter(p => p.connected && p.ready).length;
      const winners = ended ? players.filter(p => totals[p.id] === Math.max(...Object.values(totals))) : [];
      const label = ended ? t(winners.length > 1 ? 'jointWinners' : 'winningTeam')
        : waiting ? t(stage ? 'upNext' : 'watchWait') : t('watchStart');
      $('#watch-label').textContent = online ? label : 'AIM PARTY';
      $('#watch-headline').textContent = !online ? t(state ? 'watchingReconnect' : 'connecting')
        : error ? t('noWebgl') : ended ? winners.map(p => p.teamName).join(' · ')
        : waiting && !stage ? `${t('room')} ${code}` : modes[mode].name;
      $('#watch-hint').textContent = !online || error ? '' : ended ? formatTourScore(totals[winners[0].id])
        : waiting ? tournament.interrupted ? t('waitRestart') : t('teamsReady', ready) : tournamentRules[mode];
      $('#watch-steps').hidden = !online || ended || error;
      [...$('#watch-steps').children].forEach((el, i) => el.classList.toggle('filled', i <= stage));
    }
    cards.forEach((card, seat) => {
      const team = players.find(p => p.seat === seat);
      const score = totals[team?.id] ?? 0;
      const rank = 1 + players.filter(p => totals[p.id] > score).length;
      card.classList.toggle('is-ready', !!team?.ready && waiting);
      card.classList.toggle('is-leader', !!team && rank === 1 && (ended || score > 0));
      card.querySelector('strong').textContent = team?.teamName ?? t('team') + ' ' + (seat + 1);
      card.querySelector('small').textContent = !team ? t('waitingTeam')
        : ended ? t('watchRank', rank) : !team.connected ? t('dropped')
        : waiting ? t(team.ready ? 'ready' : 'notReady') : t('watchRank', rank) + ' · ' + t('rawValue', team.score);
      card.querySelector('b').textContent = team ? formatTourScore(score) : '—';
    });
    clock();
  }

  function receive(message, now) {
    if (message.type === 'state') {
      if (message.targetIds) message.targets = restoreBrawlTargets(message, state);
      offset = now - Date.now();
      state = message;
      online = true;
      updateCamera();
      render();
    } else if (message.type === 'shot') {
      if (arcade) arcade.tracer?.(message);
      else arena?.tracer(message);
    } else if (message.type === 'hit') {
      if (arcade) arcade.burst(message);
      else {
        const owner = state.players.find(p => p.id === message.owner);
        const tint = message.mode === 'peek' ? message.penalty ? PEEK.decoyColor : PEEK.realColor : owner.color;
        arena?.burst(message.target, tint);
        if (message.target.disguised) arena?.reveal(message.target);
      }
    }
  }
  function connect() {
    playback = createPlayback();
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/play?observer=1&brawl=1`);
    socket.addEventListener('message', event => {
      const batch = JSON.parse(event.data);
      if (batch.type !== 'observer-batch') return;
      const time = performance.now(), first = playback.remaining(time) === null;
      if (!playback.push(batch, time)) socket.close();
      else if (first) render();
    });
    socket.addEventListener('close', () => {
      if (stopped) return;
      playback = null;
      online = false;
      render();
      retry = setTimeout(connect, 1500);
    });
  }
  // Only the observer owns a shared render loop. No hidden arena or static
  // scoreboard keeps drawing while a different scene is on the projector.
  function frame(time) {
    if (playback?.frame(time, receive) && online && (needsDraw || state.phase === 'playing')) {
      (arcade || arena)?.draw();
      needsDraw = false;
    }
    animation = requestAnimationFrame(frame);
  }
  window.addEventListener('resize', () => { needsDraw = true; });
  labels();
  connect();
  animation = requestAnimationFrame(frame);
  const timer = setInterval(clock, 100);
  window.addEventListener('pagehide', () => {
    stopped = true;
    cancelAnimationFrame(animation);
    clearInterval(timer); clearTimeout(retry);
    socket.close(); arena?.dispose(); arcade?.dispose();
  });
}
