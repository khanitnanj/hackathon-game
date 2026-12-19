import { MEMORY, MEMORY_SLOTS, memoryShuffleMs, makeMemoryRound, hitMemoryBalloon } from '../shared/memory.js';

function startRound(room, round, now, random) {
  room.arcade = {
    round, stage: 'memorize', stageStartedAt: now, stageEndsAt: now + MEMORY.memorizeMs,
    data: makeMemoryRound(round, random), pass: -1, botShots: [],
  };
  for (const player of room.players) player.ammo = 0;
}

function reveal(room, now) {
  Object.assign(room.arcade, { stage: 'reveal', stageStartedAt: now, stageEndsAt: now + MEMORY.revealMs });
  for (const player of room.players) player.ammo = 0;
}

function shot(room, player, point, now) {
  const state = room.arcade;
  if (room.phase !== 'playing' || state.stage !== 'fire' || now < state.stageStartedAt || now >= state.stageEndsAt) return null;
  if (![point?.x, point?.y].every(Number.isFinite) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return null;
  if (player.ammo <= 0) return { type: 'empty', private: true, mode: 'memory', player: player.id, owner: player.id };
  player.ammo = 0; player.shots++;
  const balloons = state.data.balloons.map((b, i) => ({ ...b, slot: state.data.finalSlots[i] }));
  const target = hitMemoryBalloon(point, balloons, state, now);
  let event = { type: 'miss', private: true, mode: 'memory', player: player.id, owner: player.id, delta: 0, point };
  if (target && !state.data.claims[target.id]) {
    state.data.claims[target.id] = player.id;
    const delta = target.id === state.data.starId ? 3 : target.id === state.data.forbiddenId ? -3 : 0;
    player.score += delta;
    if (delta < 0) { player.decoyHits++; player.penalties += -delta; }
    else player.hits++;
    event = { ...event, type: 'hit', private: false, delta, penalty: delta < 0, target: { id: target.id, ...MEMORY_SLOTS[target.slot] } };
  } else if (target) event = { ...event, stolen: true, target: { id: target.id, ...MEMORY_SLOTS[target.slot] } };
  if (room.players.filter(p => p.connected !== false).every(p => p.ammo === 0)) reveal(room, now);
  return event;
}

export const memoryMode = {
  init(room, now, random = Math.random) { startRound(room, 1, now, random); },

  tick(room, now, random = Math.random) {
    let changed = false;
    const events = [];
    while (room.phase === 'playing' && now >= room.arcade.stageEndsAt) {
      const state = room.arcade, boundary = state.stageEndsAt;
      changed = true;
      if (state.stage === 'memorize') {
        Object.assign(state, { stage: 'shuffle', stageStartedAt: boundary, stageEndsAt: boundary + memoryShuffleMs(state.round), pass: -1 });
      } else if (state.stage === 'shuffle') {
        Object.assign(state, { stage: 'fire', stageStartedAt: boundary, stageEndsAt: boundary + MEMORY.fireMs });
        for (const player of room.players) player.ammo = 1;
        state.botShots = room.players.filter(p => p.bot).map(player => {
          const remembers = random() < .65;
          const index = remembers ? state.data.balloons.findIndex(b => b.id === state.data.starId) : Math.floor(random() * MEMORY.count);
          return { player: player.id, at: boundary + 320 + random() * 1250, point: MEMORY_SLOTS[state.data.finalSlots[index]] };
        }).sort((a, b) => a.at - b.at);
      } else if (state.stage === 'fire') reveal(room, boundary);
      else if (state.round < MEMORY.rounds) startRound(room, state.round + 1, boundary, random);
      else { room.phase = 'results'; room.endsAt = now; }
    }
    const state = room.arcade;
    if (room.phase === 'playing' && state.stage === 'shuffle') {
      const pass = Math.min(MEMORY.passes - 1, Math.floor((now - state.stageStartedAt) / (memoryShuffleMs(state.round) / MEMORY.passes)));
      if (pass !== state.pass) { state.pass = pass; changed = true; }
    }
    if (room.phase === 'playing' && state.stage === 'fire') {
      for (const planned of state.botShots) {
        if (planned.at > now) continue;
        const player = room.players.find(p => p.id === planned.player);
        if (!player || player.ammo <= 0) continue;
        const event = shot(room, player, planned.point, now);
        if (event) { events.push(event); changed = true; }
        if (state.stage !== 'fire') break;
      }
      if (state.stage === 'fire' && room.players.filter(p => p.connected !== false).every(p => p.ammo === 0)) {
        reveal(room, now); changed = true;
      }
    }
    return { changed, events };
  },

  shoot: shot,

  snapshot(room, viewerId, now) {
    const state = room.arcade;
    if (!state) return null;
    const data = state.data;
    const passMs = memoryShuffleMs(state.round) / MEMORY.passes;
    const pass = Math.min(MEMORY.passes - 1, Math.max(0, Math.floor((now - state.stageStartedAt) / passMs)));
    const slots = state.stage === 'memorize' ? data.balloons.map(b => b.slot) : state.stage === 'shuffle' ? data.passes[pass].before : data.finalSlots;
    const exposed = state.stage === 'memorize' || state.stage === 'reveal' || room.phase === 'results';
    return {
      round: state.round, totalRounds: MEMORY.rounds, stage: state.stage,
      stageStartedAt: state.stageStartedAt, stageEndsAt: state.stageEndsAt,
      pass: state.stage === 'shuffle' ? pass + 1 : 0,
      passStartedAt: state.stageStartedAt + pass * passMs,
      passEndsAt: state.stageStartedAt + (pass + 1) * passMs,
      moves: state.stage === 'shuffle' ? data.passes[pass].moves : [],
      balloons: data.balloons.map((balloon, i) => ({
        ...balloon, slot: slots[i], claimedBy: data.claims[balloon.id] || null,
        ...(exposed ? { role: balloon.id === data.starId ? 'star' : balloon.id === data.forbiddenId ? 'forbidden' : 'normal' } : {}),
      })),
    };
  },
};
