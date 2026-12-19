import { COLORS, SEATS } from '../shared/game.js';
import { TOURNAMENT_MODES, TOURNAMENT_POINTS as POINTS } from '../shared/tournament.js';

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const formatTourScore = hundredths => (hundredths / 100).toFixed(2);
const signed = points => points < 0 ? `−${Math.abs(points).toFixed(2)}` : points > 0 ? `+${points.toFixed(2)}` : '0.00';
export const tourDeltaText = delta => signed(delta / 100);

export const tournamentRules = {
  ducks: 'แย่งยิงเป็ด 8 คู่ คนละ 3 นัดต่อคู่ นำคะแนนดิบรวมโบนัสมาเทียบกับคะแนนเต็มของเป็ดชุดนี้ คิดเป็น 100 คะแนน',
  peek: `ยิงโจร ${tourDeltaText(POINTS.peekHit)} คะแนน ยิงเจ้าหญิงหรือตัวประกัน ${tourDeltaText(-POINTS.peekDecoy)} จากยอดสะสม`,
  memory: `จำดาวและลูกต้องห้าม ยิงได้คนละนัดต่อรอบ ดาว ${tourDeltaText(POINTS.memoryStar)} ลูกต้องห้าม ${tourDeltaText(-POINTS.memoryForbidden)} จากยอดสะสม`,
  brawl: `ลูกตัวเอง +${POINTS.brawlHit / 100} คะแนน เมื่อเคลียร์ครบแล้ว ตัดลูกเพื่อนได้และหักยอดสะสมทีมเพื่อนลูกละ ${POINTS.brawlSabotage / 100} คะแนน`,
};

export function readyMarkup(state, myId, modes) {
  const me = state.players.find(player => player.id === myId);
  const { stageIndex, lastStage } = state.tournament;
  return `<dialog id="tournament-ready" aria-labelledby="tournament-stage-heading">
    <div>
      <div class="tournament-room"><button type="button" data-action="copy-code" aria-label="คัดลอกรหัสห้อง ${esc(state.code)}">ห้อง <strong>${esc(state.code)}</strong></button><button type="button" data-action="share" class="share-link">คัดลอกลิงก์ห้อง</button></div>
      <p class="eyebrow">TOURNAMENT · ด่าน ${stageIndex + 1} / ${TOURNAMENT_MODES.length}</p>
      <h2 id="tournament-stage-heading">${esc(modes[state.mode].name)}</h2>
      <p>${tournamentRules[state.mode]}</p>
      ${lastStage ? `<p class="tournament-last">ผลด่าน ${esc(modes[lastStage.mode].name)} และยอดสะสม</p>` : ''}
      <ul id="tournament-teams" class="tournament-teams" aria-label="ทีมและคะแนนสะสม"></ul>
    </div>
    <div>
      <p id="tournament-status" role="status"></p>
      <form id="tournament-ready-form">
        <label for="stage-player">ชื่อผู้เล่นด่านนี้</label>
        <input id="stage-player" maxlength="20" autocomplete="nickname" value="${esc(me.name)}" required autofocus />
        <button class="button primary" id="tournament-ready-button" type="submit">พร้อม</button>
      </form>
      <button class="button primary" id="tournament-restart" data-action="restart-tournament" hidden>เปิด Ready เพื่อเล่นด่านนี้ใหม่</button>
      <button class="text-button full" data-action="leave">ออกจาก Tournament</button>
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
    ? `ด่านนี้ถูกยกเลิกเพราะมีทีมหลุด ยอดสะสมคืนเป็นก่อนเริ่มด่านแล้ว ${connected < SEATS.length ? `รอทีมกลับเข้าห้อง (${connected}/${SEATS.length})` : 'รอหัวหน้าห้องเปิด Ready อีกครั้ง'}`
    : `พร้อม ${readyCount}/${SEATS.length} ทีม · เริ่มเมื่อทุกทีมเชื่อมต่อและกดพร้อม`;
  const statusText = `${status}${tournament.savePending ? ' · กำลังลองบันทึกข้อมูลใหม่' : ''}`;
  const statusElement = dialog.querySelector('#tournament-status');
  if (statusElement.textContent !== statusText) statusElement.textContent = statusText;
  dialog.querySelector('#tournament-teams').innerHTML = SEATS.map((_, seat) => {
    const player = state.players.find(p => p.seat === seat);
    const last = tournament.lastStage?.teams.find(p => p.teamId === player?.id);
    return `<li style="--player:${COLORS[seat]}"><span class="seat-number">${seat + 1}</span>
      <div><strong>${player ? esc(player.teamName) : 'รอทีมเข้าห้อง'}${player?.id === myId ? ' · ทีมคุณ' : ''}</strong>
      ${last ? `<small>ดิบ ${last.rawScore.toLocaleString()} · สุทธิ ${tourDeltaText(last.net)}</small>` : ''}</div>
      ${player ? `<span class="tournament-team-total">${formatTourScore(tournament.totals[player.id])}</span>
      <span class="tournament-team-state" data-ready="${player.ready}">${player.connected ? player.ready ? 'พร้อม' : 'ยังไม่พร้อม' : 'หลุด'}</span>` : ''}</li>`;
  }).join('');
  const form = dialog.querySelector('form');
  form.hidden = tournament.interrupted;
  form.querySelector('input').readOnly = me.ready;
  dialog.querySelector('#tournament-ready-button').textContent = me.ready ? 'ยกเลิกพร้อม' : 'พร้อม';
  const restart = dialog.querySelector('#tournament-restart');
  restart.hidden = !(host && tournament.interrupted);
  restart.disabled = connected !== SEATS.length;
}

export function tournamentResultsMarkup(state, myId, modes) {
  const result = state.tournament.result;
  const winners = result.teams.filter(team => team.rank === 1).map(team => esc(team.teamName)).join(' · ');
  return `<section class="tournament-results panel" aria-labelledby="tournament-results-heading">
    <p class="eyebrow">TOURNAMENT · ${esc(state.code)}</p>
    <h1 id="tournament-results-heading" tabindex="-1">ผล Tournament</h1>
    <p>${result.winners.length > 1 ? 'ทีมชนะร่วม' : 'ทีมชนะ'} <strong>${winners}</strong></p>
    <div class="result-table-wrap" tabindex="0" role="region" aria-label="คะแนนและผู้เล่นรายด่าน">
      <table class="result-table"><thead><tr><th scope="col">อันดับ</th><th scope="col">ทีม</th><th scope="col">รวม</th>
      ${result.order.map(mode => `<th scope="col">${esc(modes[mode].name)}</th>`).join('')}</tr></thead>
      <tbody>${result.teams.map(team => `<tr class="${team.teamId === myId ? 'is-you' : ''}" style="--player:${COLORS[team.seat - 1]}"><td>${team.rank}</td>
        <th scope="row"><span class="result-seat">${team.seat}</span>${esc(team.teamName)}${team.teamId === myId ? ' (คุณ)' : ''}</th>
        <td class="result-points">${team.total.toFixed(2)}</td>
        ${result.stages.map(stage => {
          const score = stage.teams.find(row => row.teamId === team.teamId);
          return `<td><strong class="tournament-stage-score ${score.net < 0 ? 'negative' : ''}">${signed(score.net)}</strong>
            <small>${esc(score.playerName)}<br/>ดิบ ${score.rawScore.toLocaleString()}</small></td>`;
        }).join('')}</tr>`).join('')}</tbody></table>
    </div>
    <p id="tournament-save" role="status"></p>
    <div class="action-row"><button class="button primary" data-action="download-tournament">ดาวน์โหลด JSON</button><button class="button secondary" data-action="leave">กลับหน้าหลัก</button></div>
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
