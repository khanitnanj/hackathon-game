export const MEMORY = Object.freeze({
  rounds: 8, count: 13, memorizeMs: 900, shuffleMs: 2000, passes: 4,
  pairs: 3, fireMs: 2000, revealMs: 1600, width: 1000, height: 600,
  radiusX: .043, radiusY: .085,
});

export const memoryShuffleMs = round => MEMORY.shuffleMs - (round - 1) * 130;

export const MEMORY_SLOTS = Object.freeze([
  ...Array.from({ length: 6 }, (_, i) => Object.freeze({ x: .18 + i * .128, y: .35 })),
  ...Array.from({ length: 7 }, (_, i) => Object.freeze({ x: .116 + i * .128, y: .69 })),
]);

function shuffled(values, random) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function makeMemoryRound(round, random = Math.random) {
  const balloons = Array.from({ length: MEMORY.count }, (_, i) => ({ id: `m${round}-${i}`, slot: i, color: '#151515' }));
  const specials = shuffled(balloons, random);
  let slots = balloons.map(b => b.slot);
  const passes = Array.from({ length: MEMORY.passes }, () => {
    const picks = shuffled(balloons.map((_, i) => i), random).slice(0, MEMORY.pairs * 2);
    const before = [...slots], pairs = [], moves = [];
    for (let i = 0; i < picks.length; i += 2) {
      const a = picks[i], b = picks[i + 1];
      pairs.push([balloons[a].id, balloons[b].id]);
      moves.push({ id: balloons[a].id, from: before[a], to: before[b] }, { id: balloons[b].id, from: before[b], to: before[a] });
      [slots[a], slots[b]] = [slots[b], slots[a]];
    }
    return { before, after: [...slots], pairs, moves };
  });
  return { balloons, starId: specials[0].id, forbiddenId: specials[1].id, passes, finalSlots: slots, claims: {} };
}

// Coordinates stay in the fixed 1000 × 600 playfield, including on a letterboxed screen.
export function memoryPositionAt(balloon, state, now) {
  const start = MEMORY_SLOTS[balloon.slot];
  const move = state.stage === 'shuffle' && state.moves?.find(m => m.id === balloon.id);
  if (!move) return { ...start };
  const from = MEMORY_SLOTS[move.from], to = MEMORY_SLOTS[move.to];
  const t = Math.max(0, Math.min(1, (now - state.passStartedAt) / (state.passEndsAt - state.passStartedAt)));
  const eased = t * t * (3 - 2 * t), arc = Math.sin(Math.PI * t) * 60;
  const dx = (to.x - from.x) * MEMORY.width, dy = (to.y - from.y) * MEMORY.height;
  const distance = Math.hypot(dx, dy);
  return {
    x: from.x + (to.x - from.x) * eased - dy / distance * arc / MEMORY.width,
    y: from.y + (to.y - from.y) * eased + dx / distance * arc / MEMORY.height,
  };
}

export function hitMemoryBalloon(point, balloons, state, now) {
  return balloons.find(balloon => {
    const p = memoryPositionAt(balloon, state, now);
    return ((point.x - p.x) / MEMORY.radiusX) ** 2 + ((point.y - p.y) / MEMORY.radiusY) ** 2 <= 1;
  }) || null;
}
