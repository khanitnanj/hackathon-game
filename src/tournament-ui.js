import { languagePicker, t } from './i18n.js';
import { COLORS, SEATS } from '../shared/game.js';
import { TOURNAMENT_MODES, TOURNAMENT_POINTS as POINTS } from '../shared/tournament.js';

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const formatTourScore = hundredths => (hundredths / 100).toFixed(2);
const signed = points => points < 0 ? `−${Math.abs(points).toFixed(2)}` : points > 0 ? `+${points.toFixed(2)}` : '0.00';
export const tourDeltaText = delta => signed(delta / 100);

export const tournamentRules = {
  get ducks() { return t('ducksTournament'); },
  get peek() { return t('peekTournament', tourDeltaText(POINTS.peekHit), tourDeltaText(-POINTS.peekDecoy)); },
  get memory() { return t('memoryTournament', tourDeltaText(POINTS.memoryStar), tourDeltaText(-POINTS.memoryForbidden)); },
  get brawl() { return t('brawlTournament', POINTS.brawlHit / 100, POINTS.brawlSabotage / 100); },
};

export function readyMarkup(state, myId, modes) {
  const me = state.players.find(player => player.id === myId);
  const { stageIndex, lastStage } = state.tournament;
  return `<dialog id="tournament-ready" aria-labelledby="tournament-stage-heading">
    <div>
      <div class="tournament-room"><button type="button" data-action="copy-code" aria-label="${t('copyCode', esc(state.code))}">${t('room')} <strong>${esc(state.code)}</strong></button><button type="button" data-action="share" class="share-link">${t('copyLink')}</button></div>
      <p class="eyebrow">${t('stage', stageIndex + 1, TOURNAMENT_MODES.length)}</p>
      <h2 id="tournament-stage-heading">${esc(modes[state.mode].name)}</h2>
      <p>${tournamentRules[state.mode]}</p>
      ${lastStage ? `<p class="tournament-last">${t('previousStage', esc(modes[lastStage.mode].name))}</p>` : ''}
      <ul id="tournament-teams" class="tournament-teams" aria-label="${t('teamStandings')}"></ul>
    </div>
    <div>
      <p id="tournament-status" role="status"></p>
      <form id="tournament-ready-form">
        <div class="stage-language"><label for="stage-player">${t('stagePlayer')}</label>${languagePicker()}</div>
        <input id="stage-player" maxlength="20" autocomplete="nickname" value="${esc(me.name)}" required autofocus />
        <button class="button primary" id="tournament-ready-button" type="submit">${t('ready')}</button>
      </form>
      <button class="button primary" id="tournament-restart" data-action="restart-tournament" hidden>${t('restartStage')}</button>
      <button class="text-button full" data-action="leave">${t('leaveTournament')}</button>
    </div>
  </dialog>`;
}

export function updateTournamentReady(dialog, state, myId) {
  const tournament = state.tournament;
  const me = state.players.find(player => player.id === myId);
  const host = state.host === myId;
  const readyCount = state.players.filter(player => player.ready && player.connected).length;
  const connected = state.players.filter(player => player.connected).length;
  const status = tournament.interrupted
    ? t('interrupted', connected < SEATS.length ? t('waitRejoin', connected, SEATS.length) : t('waitRestart'))
    : t('readyCount', readyCount, SEATS.length);
  const statusText = `${status}${tournament.savePending ? t('savingAgain') : ''}`;
  const statusElement = dialog.querySelector('#tournament-status');
  if (statusElement.textContent !== statusText) statusElement.textContent = statusText;
  dialog.querySelector('#tournament-teams').innerHTML = SEATS.map((_, seat) => {
    const player = state.players.find(p => p.seat === seat);
    const last = tournament.lastStage?.teams.find(p => p.teamId === player?.id);
    return `<li style="--player:${COLORS[seat]}"><span class="seat-number">${seat + 1}</span>
      <div><strong>${player ? esc(player.teamName) : t('waitingTeam')}${player?.id === myId ? t('yourTeam') : ''}</strong>
      ${last ? `<small>${t('rawNet', last.rawScore.toLocaleString(), tourDeltaText(last.net))}</small>` : ''}</div>
      ${player ? `<span class="tournament-team-total">${formatTourScore(tournament.totals[player.id])}</span>
      <span class="tournament-team-state" data-ready="${player.ready}">${player.connected ? player.ready ? t('ready') : t('notReady') : t('dropped')}</span>` : ''}</li>`;
  }).join('');
  const form = dialog.querySelector('form');
  form.hidden = tournament.interrupted;
  form.querySelector('input').readOnly = me.ready;
  dialog.querySelector('#tournament-ready-button').textContent = me.ready ? t('cancelReady') : t('ready');
  const restart = dialog.querySelector('#tournament-restart');
  restart.hidden = !(host && tournament.interrupted);
  restart.disabled = connected !== SEATS.length;
}

export function tournamentResultsMarkup(state, myId, modes) {
  const result = state.tournament.result;
  const winners = result.teams.filter(team => team.rank === 1).map(team => esc(team.teamName)).join(' · ');
  return `<section class="tournament-results panel" aria-labelledby="tournament-results-heading">
    <p class="eyebrow">TOURNAMENT · ${esc(state.code)}</p>
    <h1 id="tournament-results-heading" tabindex="-1">${t('tournamentResults')}</h1>
    <p>${result.winners.length > 1 ? t('jointWinners') : t('winningTeam')} <strong>${winners}</strong></p>
    <div class="result-table-wrap" tabindex="0" role="region" aria-label="${t('stageScores')}">
      <table class="result-table"><thead><tr><th scope="col">${t('rank')}</th><th scope="col">${t('team')}</th><th scope="col">${t('total')}</th>
      ${result.order.map(mode => `<th scope="col">${esc(modes[mode].name)}</th>`).join('')}</tr></thead>
      <tbody>${result.teams.map(team => `<tr class="${team.teamId === myId ? 'is-you' : ''}" style="--player:${COLORS[team.seat - 1]}"><td>${team.rank}</td>
        <th scope="row"><span class="result-seat">${team.seat}</span>${esc(team.teamName)}${team.teamId === myId ? t('you') : ''}</th>
        <td class="result-points">${team.total.toFixed(2)}</td>
        ${result.stages.map(stage => {
          const score = stage.teams.find(row => row.teamId === team.teamId);
          return `<td><strong class="tournament-stage-score ${score.net < 0 ? 'negative' : ''}">${signed(score.net)}</strong>
            <small>${esc(score.playerName)}<br/>${t('rawValue', score.rawScore.toLocaleString())}</small></td>`;
        }).join('')}</tr>`).join('')}</tbody></table>
    </div>
    <p id="tournament-save" role="status"></p>
    <div class="action-row"><button class="button primary" data-action="download-tournament">${t('download')}</button><button class="button secondary" data-action="leave">${t('backHome')}</button></div>
  </section>`;
}

export function downloadTournament(result) {
  const file = new Blob([`${JSON.stringify(result, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `tournament-${result.tournamentId}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
