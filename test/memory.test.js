import test from 'node:test';
import assert from 'node:assert/strict';
import { MEMORY, MEMORY_SLOTS, memoryShuffleMs, makeMemoryRound, memoryPositionAt, hitMemoryBalloon } from '../shared/memory.js';
import { memoryMode } from '../server/memory-mode.js';

function rng(seed = 91) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

function fixture({ bots = 0 } = {}) {
  let now = 1000;
  const random = rng();
  const room = { phase: 'playing', startsAt: now, endsAt: 0, players: Array.from({ length: 4 }, (_, seat) => ({
    id: `p${seat}`, seat, bot: seat >= 4 - bots, connected: true,
    score: 0, shots: 0, hits: 0, decoyHits: 0, penalties: 0, ammo: 0,
  })) };
  memoryMode.init(room, now, random);
  return {
    room, get now() { return now; },
    at(value) { now = value; return memoryMode.tick(room, now, random); },
    advance(value) { return this.at(now + value); },
    state() { return memoryMode.snapshot(room, 'p0', now); },
    fire() { this.at(room.arcade.stageStartedAt + MEMORY.memorizeMs + memoryShuffleMs(room.arcade.round)); },
    point(id) {
      const data = room.arcade.data, index = data.balloons.findIndex(b => b.id === id);
      return MEMORY_SLOTS[data.finalSlots[index]];
    },
    shoot(seat, id) { return memoryMode.shoot(room, room.players[seat], id ? this.point(id) : { x: .01, y: .01 }, now); },
  };
}

test('memory has thirteen stable identities arranged in rows of six and seven', () => {
  const data = makeMemoryRound(1, rng());
  assert.equal(data.balloons.length, 13);
  assert.equal(new Set(data.balloons.map(b => b.id)).size, 13);
  assert.equal(MEMORY_SLOTS.filter(s => s.y === .35).length, 6);
  assert.equal(MEMORY_SLOTS.filter(s => s.y === .69).length, 7);
  assert.notEqual(data.starId, data.forbiddenId);
  assert.ok(data.balloons.some(b => b.id === data.starId));
  assert.ok(data.balloons.some(b => b.id === data.forbiddenId));
  assert.deepEqual(makeMemoryRound(1, rng()), data);
  assert.notDeepEqual(makeMemoryRound(1, rng(3)), data);
});

test('all thirteen balloons have the same black body in the preview and every round', () => {
  for (let round = 0; round <= MEMORY.rounds; round++) {
    const data = makeMemoryRound(round, rng(round));
    assert.equal(data.balloons.length, 13);
    assert.deepEqual([...new Set(data.balloons.map(b => b.color))], ['#151515']);
  }
});

test('shuffle time strictly decreases by 130ms each round from 2000ms to 1090ms', () => {
  const times = Array.from({ length: MEMORY.rounds }, (_, index) => memoryShuffleMs(index + 1));
  assert.equal(MEMORY.shuffleMs, 2000);
  assert.deepEqual(times, [2000, 1870, 1740, 1610, 1480, 1350, 1220, 1090]);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] < times[i - 1]);
});

test('every shuffle pass swaps three disjoint pairs and preserves the complete permutation', () => {
  const data = makeMemoryRound(1, rng()), originalIds = data.balloons.map(b => b.id);
  assert.equal(data.passes.length, 4);
  for (let i = 0; i < data.passes.length; i++) {
    const pass = data.passes[i];
    assert.equal(pass.pairs.length, 3);
    assert.equal(new Set(pass.pairs.flat()).size, 6);
    assert.equal(pass.moves.length, 6);
    assert.deepEqual([...pass.after].sort((a, b) => a - b), Array.from({ length: 13 }, (_, n) => n));
    assert.equal(pass.after.filter((slot, index) => slot !== pass.before[index]).length, 6);
    if (i) assert.deepEqual(pass.before, data.passes[i - 1].after);
  }
  assert.deepEqual(data.finalSlots, data.passes.at(-1).after);
  assert.deepEqual(data.balloons.map(b => b.id), originalIds);
});

test('paired balloons visibly move along continuous opposite arcs without meeting at midpoint', () => {
  const data = makeMemoryRound(1, rng()), pass = data.passes[0];
  const state = { stage: 'shuffle', moves: pass.moves, passStartedAt: 0, passEndsAt: 500 };
  const pair = pass.pairs[0].map(id => data.balloons.find(b => b.id === id));
  const mids = pair.map(balloon => {
    const move = pass.moves.find(m => m.id === balloon.id);
    const before = memoryPositionAt(balloon, state, 0), after = memoryPositionAt(balloon, state, 500);
    assert.deepEqual(before, MEMORY_SLOTS[move.from]);
    assert.ok(Math.abs(after.x - MEMORY_SLOTS[move.to].x) < 1e-10);
    assert.ok(Math.abs(after.y - MEMORY_SLOTS[move.to].y) < 1e-10);
    const middle = memoryPositionAt(balloon, state, 250);
    assert.notDeepEqual(middle, before); assert.notDeepEqual(middle, after);
    const justBefore = memoryPositionAt(balloon, state, 249.9), justAfter = memoryPositionAt(balloon, state, 250.1);
    assert.ok(Math.hypot((justAfter.x - justBefore.x) * 1000, (justAfter.y - justBefore.y) * 600) < 2);
    return middle;
  });
  assert.ok(Math.hypot((mids[0].x - mids[1].x) * 1000, (mids[0].y - mids[1].y) * 600) > 100);
});

test('900ms memorize, four passes in 2000ms, and the 2000ms shot window have exact boundaries', () => {
  const f = fixture();
  assert.equal(f.state().stage, 'memorize');
  f.advance(899); assert.equal(f.state().stage, 'memorize');
  f.advance(1); assert.equal(f.state().stage, 'shuffle'); assert.equal(f.state().pass, 1);
  f.advance(499); assert.equal(f.state().pass, 1);
  f.advance(1); assert.equal(f.state().pass, 2);
  f.advance(500); assert.equal(f.state().pass, 3);
  f.advance(500); assert.equal(f.state().pass, 4);
  f.advance(499); assert.equal(f.state().stage, 'shuffle');
  f.advance(1); assert.equal(f.state().stage, 'fire');
  assert.equal(f.state().stageEndsAt - f.state().stageStartedAt, 2000);
  assert.deepEqual(f.room.players.map(p => p.ammo), [1, 1, 1, 1]);
  f.advance(1999); assert.equal(f.state().stage, 'fire');
  f.advance(1); assert.equal(f.state().stage, 'reveal');
  assert.deepEqual(f.room.players.map(p => p.ammo), [0, 0, 0, 0]);
});

test('snapshot hides special roles during shuffle and fire while preserving ids and slots', () => {
  const f = fixture(), initial = f.state();
  assert.equal(initial.balloons.filter(b => b.role === 'star').length, 1);
  assert.equal(initial.balloons.filter(b => b.role === 'forbidden').length, 1);
  const initialStar = initial.balloons.find(b => b.role === 'star').id;
  f.advance(1200);
  for (const b of f.state().balloons) assert.equal('role' in b, false);
  assert.equal('starId' in f.state(), false);
  assert.equal('data' in f.state(), false);
  assert.deepEqual(f.state().balloons.map(b => b.id), initial.balloons.map(b => b.id));
  f.at(f.room.startsAt + 2900);
  for (const b of f.state().balloons) assert.equal('role' in b, false);
  f.advance(2000);
  assert.equal(f.state().balloons.find(b => b.role === 'star').id, initialStar);
  assert.equal(f.state().balloons.length, 13);
});

test('every faster round keeps all four pass boundaries and continuous animation endpoints', () => {
  const f = fixture();
  for (let round = 1; round <= MEMORY.rounds; round++) {
    assert.equal(f.state().round, round);
    f.advance(MEMORY.memorizeMs);
    assert.equal(f.state().stageEndsAt - f.state().stageStartedAt, memoryShuffleMs(round));
    for (let pass = 1; pass <= MEMORY.passes; pass++) {
      const state = f.state(), endpoint = state.passEndsAt;
      assert.equal(state.stage, 'shuffle'); assert.equal(state.pass, pass);
      assert.equal(f.room.arcade.pass, pass - 1);
      assert.equal(state.passEndsAt - state.passStartedAt, memoryShuffleMs(round) / MEMORY.passes);
      assert.equal(state.moves.length, 6);
      assert.equal(new Set(state.moves.map(m => m.id)).size, 6);
      const moving = state.balloons.find(b => b.id === state.moves[0].id);
      const start = memoryPositionAt(moving, state, state.passStartedAt);
      const middle = memoryPositionAt(moving, state, (state.passStartedAt + endpoint) / 2);
      const end = memoryPositionAt(moving, state, endpoint);
      assert.notDeepEqual(middle, start); assert.notDeepEqual(middle, end);
      const endPositions = state.balloons.map(b => memoryPositionAt(b, state, endpoint));
      f.at(endpoint - .01);
      assert.equal(f.state().stage, 'shuffle'); assert.equal(f.state().pass, pass);
      assert.equal(f.room.players[0].ammo, 0);
      f.at(endpoint);
      const next = f.state();
      for (let i = 0; i < next.balloons.length; i++) {
        const point = memoryPositionAt(next.balloons[i], next, endpoint);
        assert.ok(Math.abs(point.x - endPositions[i].x) < 1e-10);
        assert.ok(Math.abs(point.y - endPositions[i].y) < 1e-10);
      }
    }
    assert.equal(f.state().stage, 'fire');
    assert.deepEqual(f.room.players.map(p => p.ammo), [1, 1, 1, 1]);
    f.advance(MEMORY.fireMs + MEMORY.revealMs);
  }
  assert.equal(f.room.phase, 'results');
  assert.equal(f.now - f.room.startsAt, 48360);
});

test('early shots, malformed points, and late shots cannot spend ammo or score', () => {
  const f = fixture(), star = f.room.arcade.data.starId;
  assert.equal(f.shoot(0, star), null);
  f.advance(900); assert.equal(f.shoot(0, star), null);
  f.at(f.room.startsAt + 2899); assert.equal(f.shoot(0, star), null);
  assert.equal(f.room.players[0].shots, 0);
  f.advance(1);
  for (const point of [null, {}, { x: NaN, y: .2 }, { x: Infinity, y: .2 }, { x: -1, y: 0 }, { x: 1, y: 2 }]) {
    assert.equal(memoryMode.shoot(f.room, f.room.players[0], point, f.now), null);
  }
  assert.equal(f.room.players[0].ammo, 1);
  assert.equal(memoryMode.shoot(f.room, f.room.players[0], f.point(star), f.state().stageEndsAt), null);
  assert.equal(f.room.players[0].shots, 0);
});

test('one bullet per player, first arrival claims a balloon, and +3 is awarded only once', () => {
  const f = fixture(); f.fire();
  const star = f.room.arcade.data.starId;
  const first = f.shoot(0, star);
  assert.equal(first.delta, 3); assert.equal(first.private, false);
  assert.equal(f.room.players[0].score, 3);
  const again = f.shoot(0, star);
  assert.equal(again.type, 'empty'); assert.equal(again.private, true); assert.equal(again.player, 'p0');
  assert.equal(f.room.players[0].shots, 1);
  const stolen = f.shoot(1, star);
  assert.equal(stolen.type, 'miss'); assert.equal(stolen.stolen, true);
  assert.equal(stolen.private, true); assert.equal(stolen.player, 'p1');
  assert.equal(f.room.players[1].ammo, 0); assert.equal(f.room.players[1].shots, 1); assert.equal(f.room.players[1].score, 0);
  assert.equal(f.state().balloons.find(b => b.id === star).claimedBy, 'p0');
  assert.equal(f.state().balloons.length, 13);
});

test('forbidden balloons cost three even below zero and normal balloons give zero', () => {
  const f = fixture(); f.fire();
  const data = f.room.arcade.data, normal = data.balloons.find(b => b.id !== data.starId && b.id !== data.forbiddenId).id;
  const penalty = f.shoot(0, data.forbiddenId);
  assert.equal(penalty.type, 'hit'); assert.equal(penalty.delta, -3); assert.equal(penalty.penalty, true);
  assert.equal(f.room.players[0].score, -3); assert.equal(f.room.players[0].decoyHits, 1); assert.equal(f.room.players[0].penalties, 3);
  const neutral = f.shoot(1, normal);
  assert.equal(neutral.type, 'hit'); assert.equal(neutral.delta, 0); assert.equal(f.room.players[1].score, 0);
  assert.equal(f.room.players[1].hits, 1);
  const miss = f.shoot(2);
  assert.equal(miss.type, 'miss'); assert.equal(miss.private, true); assert.equal(miss.player, 'p2');
  assert.equal(f.room.players[2].shots, 1); assert.equal(f.room.players[2].score, 0);
});

test('ellipse edges count and strings or empty space are misses', () => {
  const data = makeMemoryRound(1, rng()), balloon = data.balloons[0], center = MEMORY_SLOTS[0];
  const state = { stage: 'memorize' };
  assert.equal(hitMemoryBalloon(center, [balloon], state, 0)?.id, balloon.id);
  assert.equal(hitMemoryBalloon({ x: center.x + MEMORY.radiusX * .99, y: center.y }, [balloon], state, 0)?.id, balloon.id);
  assert.equal(hitMemoryBalloon({ x: center.x + MEMORY.radiusX * 1.01, y: center.y }, [balloon], state, 0), null);
  assert.equal(hitMemoryBalloon({ x: center.x, y: center.y + MEMORY.radiusY * 1.2 }, [balloon], state, 0), null);
});

test('all four bullets spent reveal immediately; the next round refills only when shooting opens', () => {
  const f = fixture(); f.fire();
  for (let seat = 0; seat < 3; seat++) { f.shoot(seat); assert.equal(f.state().stage, 'fire'); }
  f.shoot(3); assert.equal(f.state().stage, 'reveal');
  assert.equal(f.state().stageStartedAt, f.room.startsAt + 2900);
  f.advance(1599); assert.equal(f.state().round, 1);
  f.advance(1); assert.equal(f.state().round, 2); assert.equal(f.state().stage, 'memorize');
  assert.deepEqual(f.room.players.map(p => p.ammo), [0, 0, 0, 0]);
  f.advance(MEMORY.memorizeMs + memoryShuffleMs(2)); assert.equal(f.state().stage, 'fire');
  assert.deepEqual(f.room.players.map(p => p.ammo), [1, 1, 1, 1]);
  assert.deepEqual(f.room.players.map(p => p.shots), [1, 1, 1, 1]);
});

test('disconnecting the last unspent player does not block the early reveal', () => {
  const f = fixture(); f.fire();
  f.shoot(0); f.shoot(1); f.shoot(2);
  assert.equal(f.state().stage, 'fire');
  f.room.players[3].connected = false;
  assert.equal(f.advance(50).changed, true);
  assert.equal(f.state().stage, 'reveal');
  assert.deepEqual(f.room.players.map(p => p.shots), [1, 1, 1, 0]);
});

test('eight rounds accumulate scores and finish after the final reveal', () => {
  const f = fixture();
  for (let round = 1; round <= 8; round++) {
    assert.equal(f.state().round, round);
    f.advance(MEMORY.memorizeMs + memoryShuffleMs(round));
    f.shoot(0, f.room.arcade.data.starId);
    f.shoot(1, f.room.arcade.data.forbiddenId);
    f.shoot(2); f.shoot(3);
    assert.equal(f.state().stage, 'reveal');
    f.advance(1600);
  }
  assert.equal(f.room.phase, 'results'); assert.equal(f.room.endsAt, f.now);
  assert.equal(f.room.players[0].score, 24); assert.equal(f.room.players[1].score, -24);
  assert.equal(f.room.players[0].shots, 8); assert.equal(f.room.players[1].penalties, 24);
  assert.equal(f.now - f.room.startsAt, 32360);
  assert.equal(f.state().round, 8);
  assert.equal(f.state().balloons.filter(b => b.role === 'star').length, 1);
  assert.equal(f.shoot(0, f.room.arcade.data.starId), null);
});

test('a large clock jump crosses stages without opening expired shot windows', () => {
  const f = fixture();
  const duration = Array.from({ length: MEMORY.rounds }, (_, index) => MEMORY.memorizeMs + memoryShuffleMs(index + 1) + MEMORY.fireMs + MEMORY.revealMs).reduce((sum, value) => sum + value, 0);
  assert.equal(duration, 48360);
  f.advance(duration - 1);
  assert.equal(f.room.phase, 'playing'); assert.equal(f.state().round, 8); assert.equal(f.state().stage, 'reveal');
  const result = f.advance(1);
  assert.equal(result.changed, true); assert.equal(f.room.phase, 'results');
  assert.deepEqual(f.room.players.map(p => p.shots), [0, 0, 0, 0]);
});

test('practice bots use the same one-shot and claim rules with imperfect memory', () => {
  const f = fixture({ bots: 3 }); f.advance(900);
  const fireAt = f.now + MEMORY.shuffleMs;
  const decisions = [.99, 0, .5, .99, .45, .6, .99, .9, .7];
  memoryMode.tick(f.room, fireAt, () => decisions.shift());
  assert.equal(f.room.players.filter(p => p.bot).length, 3);
  const botPlans = f.room.arcade.botShots;
  const events = f.at(fireAt + 1700).events;
  assert.equal(events.length, 3);
  assert.deepEqual(f.room.players.map(p => p.shots), [0, 1, 1, 1]);
  assert.deepEqual(f.room.players.map(p => p.ammo), [1, 0, 0, 0]);
  assert.equal(new Set(Object.values(f.room.arcade.data.claims)).size, events.filter(e => e.type === 'hit').length);
  assert.ok(events.every(e => e.mode === 'memory'));
  assert.equal(f.advance(100).events.length, 0);
  assert.ok(new Set(botPlans.map(p => `${p.point.x},${p.point.y}`)).size > 1);
});

test('four simulated players finish an eight-round match with the same authoritative shots', () => {
  const f = fixture({ bots: 4 });
  for (let i = 0; i < 1200 && f.room.phase === 'playing'; i++) f.advance(50);
  assert.equal(f.room.phase, 'results');
  assert.ok(f.room.players.every(p => p.shots === 8));
  assert.ok(f.room.players.some(p => p.score > 0));
  assert.ok(f.room.players.every(p => p.hits + p.decoyHits <= p.shots));
});

test('empty lobby, briefing, and rematch state has no arcade snapshot', () => {
  assert.equal(memoryMode.snapshot({ phase: 'lobby', arcade: null }, 'p0', 0), null);
  assert.equal(memoryMode.snapshot({ phase: 'briefing' }, 'p0', 0), null);
});
