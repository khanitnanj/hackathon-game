import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COLORS } from '../shared/game.js';
import { TOURNAMENT_MODES, TOURNAMENT_POINTS as POINTS } from '../shared/tournament.js';

export const TOURNAMENT_READY = 'tournament-ready';
export const TOURNAMENT_RESULTS = 'tournament-results';
export const resumeHash = token => createHash('sha256').update(token).digest('hex');

const version = 1;
const stageIndex = tournament => Math.min(tournament.stages.length, TOURNAMENT_MODES.length - 1);

export function createTournament(room) {
  room.tournament = { id: randomUUID(), startedAt: null, endedAt: null, stages: [], retryAt: null };
  prepareTournamentStage(room);
}

export function prepareTournamentStage(room, interrupted = false) {
  const tournament = room.tournament;
  Object.assign(tournament, { attempt: randomUUID(), scores: {}, interrupted });
  room.players.forEach(player => { player.ready = false; });
  room.mode = TOURNAMENT_MODES[stageIndex(tournament)];
  Object.assign(room, { phase: TOURNAMENT_READY, targets: [], arcade: null, wave: -1, startsAt: 0, endsAt: 0 });
}

function previousTotal(tournament, id) {
  return tournament.stages.at(-1)?.teams.find(team => team.teamId === id)?.total ?? 0;
}

function applyPoints(room, id, points) {
  const tournament = room.tournament;
  const entry = tournament.scores[id] ??= { earned: 0, penalty: 0, deducted: 0, total: previousTotal(tournament, id) };
  const earned = Math.max(points, 0);
  const penalty = Math.max(-points, 0);
  const deducted = Math.min(entry.total, penalty);
  entry.earned += earned;
  entry.penalty += penalty;
  entry.deducted += deducted;
  entry.total += earned - deducted;
  return earned - deducted;
}

function duckPoints(room, player) {
  const earned = Math.round(player.score * POINTS.maximum / room.arcade.tournamentCeiling);
  return earned - (room.tournament.scores[player.id]?.earned ?? 0);
}

function hitPoints(room, event) {
  switch (room.mode) {
    case 'ducks': return duckPoints(room, room.players.find(player => player.id === event.player));
    case 'peek': return event.penalty ? -POINTS.peekDecoy : POINTS.peekHit;
    case 'memory': return event.delta < 0 ? -POINTS.memoryForbidden : event.delta > 0 ? POINTS.memoryStar : 0;
    case 'brawl': return event.sabotage ? -POINTS.brawlSabotage : POINTS.brawlHit;
  }
}

export function scoreTournamentHit(room, event) {
  if (!room.tournament || event.type !== 'hit') return;
  // For a Brawl cut the owner loses points and the shooter gains none.
  const team = event.sabotage ? event.owner : event.player;
  event.tourDelta = applyPoints(room, team, hitPoints(room, event));
}

export function finishTournamentStage(room) {
  const tournament = room.tournament;
  const stage = {
    mode: room.mode,
    startedAt: room.startsAt,
    endedAt: room.endsAt,
    ...(room.mode === 'ducks' ? { rawScoreCeiling: room.arcade.tournamentCeiling } : {}),
    teams: room.players.map(player => {
      // Duck Hunt awards its perfect bonus in the game engine at the end.
      if (room.mode === 'ducks') applyPoints(room, player.id, duckPoints(room, player));
      const { earned = 0, penalty = 0, deducted = 0, total = previousTotal(tournament, player.id) } = tournament.scores[player.id] ?? {};
      return { teamId: player.id, playerName: player.name, rawScore: player.score, earned, penalty, deducted, net: earned - deducted, total };
    }),
  };
  tournament.stages.push(stage);
  if (tournament.stages.length === TOURNAMENT_MODES.length) {
    tournament.endedAt = room.endsAt;
    room.phase = TOURNAMENT_RESULTS;
  } else prepareTournamentStage(room);
}

export function tournamentSnapshot(room) {
  const tournament = room.tournament;
  if (!tournament) return undefined;
  return {
    id: tournament.id, stageIndex: stageIndex(tournament), attempt: tournament.attempt,
    interrupted: tournament.interrupted, savePending: tournament.retryAt !== null,
    lastStage: room.phase === TOURNAMENT_READY ? tournament.stages.at(-1) : undefined,
    totals: Object.fromEntries(room.players.map(({ id }) => [id, tournament.scores[id]?.total ?? previousTotal(tournament, id)])),
    ...(tournament.endedAt !== null ? { result: tournamentResult(room) } : {}),
  };
}

function tournamentResult(room) {
  const tournament = room.tournament;
  const teams = room.players.map(({ id, teamName, seat }) => ({ teamId: id, teamName, seat: seat + 1, total: previousTotal(tournament, id) }));
  teams.sort((a, b) => b.total - a.total || a.seat - b.seat);
  return {
    schemaVersion: version, scoringVersion: version, tournamentId: tournament.id,
    status: 'completed', startedAt: tournament.startedAt, endedAt: tournament.endedAt, order: TOURNAMENT_MODES,
    teams: teams.map(team => ({ ...team, total: team.total / 100, rank: teams.findIndex(other => other.total === team.total) + 1 })),
    winners: teams.filter(team => team.total === teams[0].total).map(team => team.teamId),
    stages: tournament.stages.map(stage => ({ ...stage, teams: stage.teams.map(({ earned, penalty, deducted, net, total, ...team }) => ({
      ...team, earned: earned / 100, penalty: penalty / 100, deducted: deducted / 100, net: net / 100, total: total / 100,
    })) })),
  };
}

function writeJson(file, data) {
  const temporary = `${file}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export class TournamentStore {
  constructor(directory) {
    this.directory = directory;
    this.checkpoints = join(directory, '.checkpoints');
    this.codes = new Map();
    let files = [];
    try { files = readdirSync(this.checkpoints); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const file of files) {
      const match = /^([A-Z2-9]{5})-([a-f0-9-]{36})\.json$/.exec(file);
      if (match) this.codes.set(match[1], match[2]);
    }
  }

  save(room) {
    const { id, startedAt, endedAt, stages, interrupted } = room.tournament;
    const { code, host } = room;
    mkdirSync(this.checkpoints, { recursive: true, mode: 0o700 });
    const teams = room.players.map(({ id, name, seat, teamName, tokenHash }) => ({ id, name, seat, teamName, tokenHash }));
    writeJson(join(this.checkpoints, `${code}-${id}.json`), { version, id, code, host, startedAt, endedAt, stages, teams, interrupted });
    this.codes.set(code, id);
    if (endedAt !== null) writeJson(join(this.directory, `${id}.json`), tournamentResult(room));
  }

  load(code) {
    const id = this.codes.get(code);
    if (!id) return null;
    const data = JSON.parse(readFileSync(join(this.checkpoints, `${code}-${id}.json`), 'utf8'));
    if (data.version !== version || data.code !== code || data.id !== id) throw new Error(`Invalid tournament checkpoint for ${code}`);
    const players = data.teams.map(team => ({ ...team, color: COLORS[team.seat], bot: false, connected: false, client: null }));
    const tournament = { id, startedAt: data.startedAt, endedAt: data.endedAt, stages: data.stages, retryAt: null };
    const room = { code, host: data.host, players, nextTarget: 0, tournament };
    prepareTournamentStage(room, data.interrupted);
    if (data.endedAt !== null) {
      room.phase = TOURNAMENT_RESULTS;
      // A restart may have interrupted the export after the final checkpoint.
      if (!existsSync(join(this.directory, `${id}.json`))) tournament.retryAt = 0;
    }
    return room;
  }
}
