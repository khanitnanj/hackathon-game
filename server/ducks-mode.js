import { DUCKS, DUCK_TYPES, aimDuck, duckPositionAt, makeDucks, randomDuckType, validDuckPoint } from '../shared/ducks.js';

function startFlight(room, now, random) {
  const a = room.arcade;
  a.flight++; a.stage = 'flying'; a.stageEndsAt = now + DUCKS.flightMs;
  a.ducks = makeDucks(a.flight, now, random, a.tournamentTypes?.slice((a.flight - 1) * 2, a.flight * 2));
  for (const player of room.players) {
    player.ammo = DUCKS.ammo;
    if (player.bot) a.nextBots[player.id] = now + 700 + random() * 700;
  }
}

function resolveFlight(room, now) {
  const a = room.arcade;
  for (const duck of a.ducks) a.results.push({ id: duck.id, type: duck.type, owner: duck.owner || null });
  a.stage = 'between'; a.stageEndsAt = now + DUCKS.betweenMs;
}

function finish(room, now) {
  for (const player of room.players) if (player.hits === DUCKS.flights * 2) player.score += DUCKS.perfect;
  room.arcade.stage = 'done'; room.arcade.stageEndsAt = now; room.phase = 'results'; room.endsAt = now;
}

function shoot(room, player, point, now) {
  const a = room.arcade;
  if (room.phase !== 'playing' || !a || a.stage !== 'flying' || now < room.startsAt || now >= a.stageEndsAt || !validDuckPoint(point) || !player.connected) return null;
  if (player.ammo <= 0) return { type: 'empty', mode: 'ducks', private: true, player: player.id };
  player.ammo--; player.shots++;
  const target = aimDuck(point, a.ducks, now);
  if (!target) return { type: 'miss', mode: 'ducks', private: true, player: player.id };
  target.status = 'hit'; target.owner = player.id; target.hitAt = now; target.hitPosition = duckPositionAt(target, now);
  const delta = DUCK_TYPES[target.type].points;
  player.hits++; player.score += delta;
  return { type: 'hit', mode: 'ducks', player: player.id, owner: player.id, delta, target: { id: target.id, type: target.type, ...target.hitPosition } };
}

export const duckMode = {
  init(room, now, random = Math.random) {
    room.arcade = { stage: 'ready', stageEndsAt: now + DUCKS.readyMs, flight: 0, ducks: [], results: [], nextBots: {} };
    if (room.tournament) {
      const types = Array.from({ length: DUCKS.flights * 2 }, () => randomDuckType(random));
      room.arcade.tournamentTypes = types;
      room.arcade.tournamentCeiling = types.reduce((sum, type) => sum + DUCK_TYPES[type].points, DUCKS.perfect);
    }
    for (const player of room.players) player.ammo = 0;
  },
  shoot,
  tick(room, now, random = Math.random) {
    const a = room.arcade, events = [];
    if (room.phase !== 'playing' || !a) return { changed: false, events };
    let changed = false;
    if (a.stage === 'ready' && now >= a.stageEndsAt) { startFlight(room, now, random); changed = true; }
    if (a.stage === 'between' && now >= a.stageEndsAt) {
      if (a.flight === DUCKS.flights) finish(room, now);
      else startFlight(room, now, random);
      changed = true;
    }
    if (a.stage === 'flying') {
      const available = () => a.ducks.filter(d => d.status === 'flying');
      if (now < a.stageEndsAt) for (const bot of room.players.filter(p => p.bot && p.connected && p.ammo > 0 && now >= a.nextBots[p.id])) {
        const ducks = available(); if (!ducks.length) break;
        a.nextBots[bot.id] = now + 650 + random() * 800;
        const duck = ducks[Math.floor(random() * ducks.length)], p = duckPositionAt(duck, now);
        const event = shoot(room, bot, random() < .68 ? p : { x: .02, y: .03 }, now);
        if (event) { events.push(event); changed = true; }
      }
      if (!available().length) { resolveFlight(room, now); changed = true; }
      else if (now >= a.stageEndsAt || room.players.filter(p => p.connected).every(p => p.ammo <= 0)) {
        for (const duck of available()) { duck.status = 'escaped'; duck.escapePosition = duckPositionAt(duck, now); }
        a.stage = 'escaping'; a.stageEndsAt = now + DUCKS.escapeMs; changed = true;
      }
    }
    if (a.stage === 'escaping' && now >= a.stageEndsAt) { resolveFlight(room, now); changed = true; }
    return { changed, events };
  },
  snapshot(room) {
    const a = room.arcade;
    return a ? { stage: a.stage, stageEndsAt: a.stageEndsAt, flight: a.flight, flights: DUCKS.flights, total: DUCKS.flights * 2, ducks: a.ducks, results: a.results } : null;
  },
};
