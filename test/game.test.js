import test from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../server/game-server.js';
import { CHAMBER, RULES, SEATS, aimTarget, canSabotage, positionAt, validDirection, remainingBalls, brawlSpeed, setBallSpeed } from '../shared/game.js';

function setup() {
  let time = 1000, seed = 91;
  const arena = new Arena({ now: () => time, random: () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) });
  const clients = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, messages: [], send(m) { this.messages.push(structuredClone(m)); } }));
  arena.handle(clients[0], { type: 'create', name: 'Host' });
  const room = arena.rooms.get(clients[0].room);
  clients.slice(1).forEach(c => arena.handle(c, { type: 'join', code: room.code, name: c.id }));
  arena.start(clients[0]); time = room.startsAt; arena.tick();
  function advance(ms) { time += ms; arena.tick(); }
  function shoot(index, owner = clients[index].id) {
    const player = room.players[index], origin = SEATS[player.seat];
    for (const target of room.targets.filter(t => t.owner === owner)) {
      const p = positionAt(target, time), length = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z);
      const direction = { x: (p.x - origin.x) / length, y: (p.y - origin.y) / length, z: (p.z - origin.z) / length };
      if (aimTarget(direction, room.targets, origin, time)?.id !== target.id) continue;
      arena.handle(clients[index], { type: 'shoot', targetId: target.id, direction }); return target;
    }
    return null;
  }
  advance(1000);
  return { arena, room, clients, advance, shoot };
}

test('four simultaneous misses carry counters without resending the 40 balls', () => {
  const { arena, room, clients } = setup();
  const miss = { type: 'shoot', direction: { x: 0, y: 1, z: 0 }, targetId: null };
  for (const peer of clients) peer.messages.length = 0;
  for (const peer of clients) arena.handle(peer, miss);
  for (const peer of clients) {
    assert.deepEqual(peer.messages.filter(m => m.type === 'shot').map(m => m.shots), [1, 1, 1, 1]);
    assert.equal(peer.messages.some(m => m.type === 'state'), false);
  }
  assert.equal(room.targets.length, 40);
});

test('Brawl checks the frame shown to the shooter within a bounded lag window', () => {
  for (const [delay, expected] of [[110, 1], [500, 0]]) {
    const { arena, room, clients, advance } = setup();
    const shotAt = arena.now(), origin = SEATS[0];
    const ball = { id: 99, owner: clients[0].id, x: 0, y: origin.y, z: 0, radius: .3, vx: 2, vy: 0, vz: 0, spawnAt: shotAt };
    room.targets = [ball];
    advance(delay);
    const length = Math.hypot(.18, origin.z);
    arena.shoot(clients[0], { shotAt, targetId: ball.id, direction: { x: -.18 / length, y: 0, z: -origin.z / length } });
    assert.equal(room.players[0].score, expected);
  }
});

test('color briefing precedes the countdown, cannot score, and does not consume round time', () => {
  let now = 1000;
  const arena = new Arena({ now: () => now }), messages = [];
  const client = { id: 'host', send: m => messages.push(structuredClone(m)) };
  arena.create(client, 'Host'); arena.start(client);
  const room = arena.rooms.get(client.room), started = now;
  assert.equal(room.phase, 'briefing'); assert.equal(room.targets.length, 0);
  assert.equal(room.startsAt - started, RULES.briefing + RULES.countdown);
  assert.equal(room.endsAt - room.startsAt, 60000);
  const shoot = () => arena.shoot(client, { targetId: null, direction: { x: 0, y: 0, z: -1 } });
  shoot(); assert.equal(room.players[0].shots, 0);
  now = started + RULES.briefing - 1; arena.tick(); assert.equal(room.phase, 'briefing');
  now++; arena.tick(); assert.equal(room.phase, 'countdown'); assert.equal(room.targets.length, 0);
  shoot(); assert.equal(room.players[0].shots, 0);
  now = room.startsAt - 1; arena.tick(); assert.equal(room.phase, 'countdown');
  now++; arena.tick(); assert.equal(room.phase, 'playing'); assert.equal(room.targets.length, 40);
  assert.deepEqual(messages.filter(m => m.type === 'state').slice(-3).map(m => m.phase), ['briefing', 'countdown', 'playing']);
});
test('four unique sides, 10 balls each, every client sees all 40', () => {
  const { room, clients } = setup();
  assert.equal(room.targets.length, 40);
  assert.equal(new Set(room.players.map(p => p.seat)).size, 4);
  for (const p of room.players) { assert.equal(room.targets.filter(t => t.owner === p.id).length, 10); assert.equal(p.spawned, 10); }
  for (const c of clients) assert.deepEqual(c.messages.filter(m => m.type === 'state').at(-1).targets, room.targets);
  for (const t of room.targets) assert.ok(Math.abs(t.x) <= CHAMBER.x - t.radius && Math.abs(t.z) <= CHAMBER.z - t.radius && t.y >= CHAMBER.floor + t.radius && t.y <= CHAMBER.ceiling - t.radius);
});
test('refill starts at seven, adds one at a time, stops at ten, total quota is twenty', () => {
  const f = setup(), me = f.room.players[0];
  for (let i = 0; i < 2; i++) { assert.ok(f.shoot(0)); f.advance(RULES.shotMs); }
  f.advance(1000); assert.equal(me.spawned, 10);
  assert.ok(f.shoot(0));
  assert.equal(f.room.targets.filter(t => t.owner === me.id).length, 7);
  f.advance(RULES.refillMs - 1); assert.equal(me.spawned, 10);
  f.advance(1); assert.equal(me.spawned, 11);
  f.advance(RULES.refillMs); f.advance(RULES.refillMs);
  assert.equal(f.room.targets.filter(t => t.owner === me.id).length, 10);
  f.advance(1000); assert.equal(me.spawned, 13);
  for (let i = 0; i < 200 && me.score < 20; i++) { f.shoot(0); f.advance(700); }
  assert.equal(me.score, 20); assert.equal(me.spawned, 20);
  assert.equal(f.room.targets.filter(t => t.owner === me.id).length, 0);
  f.advance(1000); assert.equal(me.spawned, 20);
});
test('enemy balls are locked before completing your own quota', () => {
  const f = setup(), target = f.shoot(0, 'p1');
  assert.ok(target); assert.ok(f.room.targets.some(t => t.id === target.id));
  assert.equal(f.room.players[0].score, 0); assert.equal(f.room.players[1].denied, 0);
  assert.equal(f.clients[0].messages.filter(m => m.type === 'blocked').length, 1);
  assert.ok(!canSabotage(f.room.players[0]));
});
test('clearing your twenty unlocks sabotage, denying a ball never adds a point', () => {
  const f = setup(), me = f.room.players[0], other = f.room.players[1];
  for (let i = 0; i < 200 && me.score < 20; i++) { f.shoot(0); f.advance(700); }
  assert.equal(me.score, 20); assert.ok(canSabotage(me));
  const target = f.shoot(0, other.id); assert.ok(target);
  assert.equal(me.score, 20); assert.equal(me.sabotaged, 1); assert.equal(other.denied, 1);
  assert.ok(!f.room.targets.some(t => t.id === target.id));
  const hits = f.clients[0].messages.filter(m => m.type === 'hit');
  assert.equal(hits.at(-1).sabotage, true);
  for (let i = 0; i < 200 && other.score + other.denied < 20; i++) { f.shoot(1); f.advance(700); }
  assert.equal(other.score, 19); assert.equal(other.spawned, 20);
  assert.ok(canSabotage(other));
  assert.ok(f.shoot(1, 'p2')); assert.equal(other.sabotaged, 1); assert.equal(other.score, 19);
});
test('shot cadence, valid direction, deadline and rematch are authoritative', () => {
  const f = setup(); assert.ok(f.shoot(0)); const score = f.room.players[0].score;
  f.shoot(0); assert.equal(f.room.players[0].score, score);
  f.arena.handle(f.clients[0], { type: 'shoot', direction: { x: 0, y: NaN, z: 1 }, targetId: 0 });
  assert.ok(!validDirection({ x: 0, y: 0, z: 2 }));
  f.advance(60000); assert.equal(f.room.phase, 'results');
  f.shoot(0); assert.equal(f.room.players[0].score, score);
  f.arena.rematch(f.clients[0]); assert.equal(f.room.phase, 'lobby');
  assert.ok(f.room.players.every(p => p.score === 0 && p.spawned === 0 && p.denied === 0 && p.sabotaged === 0));
  assert.equal(f.room.targets.length, 0);
});
test('same ball cannot be claimed twice, shots use each player own server-side seat', () => {
  const f = setup(), target = f.room.targets[0];
  assert.ok(f.arena.claim(f.room, f.room.players[0], target));
  assert.ok(!f.arena.claim(f.room, f.room.players[0], target));
  assert.equal(f.room.players[0].score, 1);
  assert.ok(f.shoot(1)); assert.equal(f.room.players[1].score, 1);
});
test('balls move on all three axes and reflect at upper and lower walls', () => {
  const target = { x: 0, y: 3, z: 0, radius: .3, spawnAt: 1000, vx: 1, vy: 1, vz: -1 };
  const p = positionAt(target, 2000);
  for (const [axis, expected] of Object.entries({ x: 1, y: 4, z: -1 })) assert.ok(Math.abs(p[axis] - expected) < 1e-9);
  const bounds = { x: [-CHAMBER.x + .3, CHAMBER.x - .3], y: [CHAMBER.floor + .3, CHAMBER.ceiling - .3], z: [-CHAMBER.z + .3, CHAMBER.z - .3] };
  for (const upper of [false, true]) {
    const t = { ...target };
    for (const [axis, [low, high]] of Object.entries(bounds)) { t[axis] = upper ? high - .1 : low + .1; t[`v${axis}`] = upper ? 2 : -2; }
    const atWall = positionAt(t, 1050), reflected = positionAt(t, 1100);
    for (const [axis, [low, high]] of Object.entries(bounds)) {
      assert.ok(Math.abs(atWall[axis] - (upper ? high : low)) < 1e-9);
      assert.ok(Math.abs(reflected[axis] - t[axis]) < 1e-9);
    }
  }
  for (let now = 0; now <= 3600000; now += 7919) for (const [axis, [low, high]] of Object.entries(bounds)) {
    const p = positionAt(target, now); assert.ok(p[axis] >= low && p[axis] <= high);
  }
});
test('last twenty pace counts unspawned quota and rises to 2.5 times for the last ball', () => {
  const players = [{ score: 19, denied: 1 }, { score: 0, denied: 0 }, { score: 10, denied: 0 }];
  assert.equal(remainingBalls(players), 30);
  assert.equal(brawlSpeed(80), 1); assert.equal(brawlSpeed(21), 1); assert.equal(brawlSpeed(20), 1);
  for (let remaining = 19; remaining >= 1; remaining--) assert.ok(brawlSpeed(remaining) > brawlSpeed(remaining + 1));
  assert.equal(brawlSpeed(1), 2.5); assert.equal(brawlSpeed(0), 2.5);
});
test('speed changes preserve XYZ positions and reflected directions without changing spawn time', () => {
  const bounds = { x: [-5, 5], y: [.75, 7.3], z: [-5, 5] };
  for (const epoch of [1000, 1800000000000]) for (const sign of [-1, 1]) {
    const ball = { x: sign * 4.9, y: sign > 0 ? 7.2 : .85, z: -sign * 4.9, radius: .3, spawnAt: epoch, vx: sign * 2, vy: sign * 2, vz: -sign * 2 };
    let time = epoch;
    for (const elapsed of [0, 50, 50, 5417, 20000, 3600000]) {
      time += elapsed;
      const old = structuredClone(ball), before = positionAt(old, time), speed = Math.min(2.5, (ball.speed ?? 1) + .25);
      setBallSpeed(ball, speed, time);
      const after = positionAt(ball, time), future = positionAt(ball, time + 10);
      const expected = positionAt(old, time + 10 * speed / (old.speed ?? 1));
      assert.equal(ball.spawnAt, epoch);
      for (const [axis, [low, high]] of Object.entries(bounds)) {
        assert.ok(Math.abs(after[axis] - before[axis]) < .00001, `${axis} teleported`);
        assert.ok(Math.abs(future[axis] - expected[axis]) < .00001, `${axis} changed reflected direction`);
        assert.ok(future[axis] >= low && future[axis] <= high);
      }
    }
  }
});
test('hit detection uses the current 3D ball position, including after a long frame gap', () => {
  const t = { id: 1, x: 0, y: 3, z: 0, radius: .3, spawnAt: 1000, vx: 1, vy: 1, vz: -1 }, origin = SEATS[0];
  function aim(p) { const n = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z); return { x: (p.x - origin.x) / n, y: (p.y - origin.y) / n, z: (p.z - origin.z) / n }; }
  assert.equal(aimTarget(aim(t), [t], origin, 2000), null);
  for (const now of [1000, 2000, 15000, 3600000]) assert.equal(aimTarget(aim(positionAt(t, now)), [t], origin, now)?.id, 1);
});
test('an empty stage with unspawned quota keeps playing and does not unlock sabotage', () => {
  const f = setup();
  for (const player of f.room.players) for (const target of [...f.room.targets].filter(t => t.owner === player.id)) assert.ok(f.arena.claim(f.room, player, target));
  assert.equal(f.room.targets.length, 0); assert.equal(f.room.phase, 'playing');
  assert.equal(remainingBalls(f.room.players), 40); assert.equal(f.arena.snapshot(f.room).brawlSpeed, 1);
  assert.ok(f.room.players.every(p => p.spawned === 10 && !canSabotage(p)));
  f.advance(RULES.refillMs); assert.equal(f.room.targets.length, 4);
  assert.ok(f.room.targets.every(t => (t.speed ?? 1) === 1));
});
test('own hits and sabotage accelerate remaining balls continuously, including subsequent refills', () => {
  const f = setup();
  for (let i = 0; i < 3; i++) {
    for (let attempt = 0; attempt < 150 && !canSabotage(f.room.players[i]); attempt++) { f.shoot(i); f.advance(RULES.refillMs); }
    assert.ok(canSabotage(f.room.players[i]));
  }
  assert.equal(remainingBalls(f.room.players), 20);
  assert.equal(f.arena.snapshot(f.room).brawlSpeed, 1);
  const survivor = f.room.targets.find(t => t.owner === 'p3'), before = positionAt(survivor, f.arena.now());
  const victim = f.room.targets.find(t => t.id !== survivor.id && t.owner === 'p3');
  assert.ok(f.arena.claim(f.room, f.room.players[0], victim));
  assert.equal(remainingBalls(f.room.players), 19); assert.equal(f.room.players[3].denied, 1);
  const after = positionAt(survivor, f.arena.now());
  for (const axis of ['x', 'y', 'z']) assert.ok(Math.abs(before[axis] - after[axis]) < 1e-8);
  assert.equal(f.arena.snapshot(f.room).brawlSpeed, brawlSpeed(19));
  assert.ok(f.room.targets.every(t => t.speed === brawlSpeed(19)));
  for (const target of [...f.room.targets]) assert.ok(f.arena.claim(f.room, f.room.players[3], target));
  assert.ok(remainingBalls(f.room.players) > 0); assert.equal(f.room.phase, 'playing');
  const count = remainingBalls(f.room.players), pace = brawlSpeed(count);
  f.advance(RULES.refillMs);
  assert.equal(remainingBalls(f.room.players), count);
  assert.equal(f.room.targets.length, 1); assert.equal(f.room.targets[0].speed, pace);
  const target = f.room.targets[0], now = f.arena.now() + 200, p = positionAt(target, now), origin = SEATS[3];
  const length = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z);
  const direction = { x: (p.x - origin.x) / length, y: (p.y - origin.y) / length, z: (p.z - origin.z) / length };
  assert.equal(aimTarget(direction, f.arena.snapshot(f.room).targets, origin, now)?.id, target.id);
  const score = f.room.players[3].score;
  f.advance(200); f.arena.shoot(f.clients[3], { targetId: target.id, direction });
  assert.equal(f.room.players[3].score, score + 1);
});
test('the final ball finishes immediately for all four players, including a final sabotage', () => {
  const f = setup(), deadline = f.room.endsAt;
  for (let i = 0; i < 3; i++) {
    for (let attempt = 0; attempt < 150 && !canSabotage(f.room.players[i]); attempt++) { f.shoot(i); f.advance(RULES.refillMs); }
    assert.ok(canSabotage(f.room.players[i]));
  }
  const last = f.room.players[3];
  for (let attempt = 0; attempt < 150 && last.score < 19; attempt++) { f.shoot(3); f.advance(RULES.refillMs); }
  assert.equal(last.score, 19); assert.ok(!canSabotage(last)); assert.equal(f.room.phase, 'playing');
  assert.equal(remainingBalls(f.room.players), 1); assert.equal(f.arena.snapshot(f.room).brawlSpeed, 2.5);
  assert.ok(f.shoot(0, last.id));
  assert.equal(last.denied, 1); assert.ok(canSabotage(last));
  assert.equal(f.room.phase, 'results'); assert.equal(f.room.targets.length, 0); assert.ok(f.room.endsAt < deadline);
  assert.equal(f.room.players[0].score, 20); assert.equal(f.room.players[0].sabotaged, 1);
  for (const c of f.clients) assert.equal(c.messages.filter(m => m.type === 'state').at(-1).phase, 'results');
  const shots = f.room.players[0].shots;
  f.arena.shoot(f.clients[0], { targetId: null, direction: { x: 0, y: 0, z: -1 } }); assert.equal(f.room.players[0].shots, shots);
  f.arena.rematch(f.clients[0]); assert.equal(f.room.phase, 'lobby'); assert.ok(f.room.players.every(p => !canSabotage(p) && p.denied === 0));
  assert.equal(f.arena.snapshot(f.room).brawlSpeed, 1);
  f.arena.start(f.clients[0]); f.advance(RULES.briefing + RULES.countdown);
  assert.equal(f.room.phase, 'playing'); assert.equal(remainingBalls(f.room.players), 80);
  assert.ok(f.room.targets.every(t => (t.speed ?? 1) === 1 && t.motionAt === undefined));
});
test('players can unlock on a denied last ball without firing another shot', () => {
  assert.ok(!canSabotage({ score: 18, denied: 1 }));
  assert.ok(canSabotage({ score: 18, denied: 2 }));
  assert.ok(canSabotage({ score: 0, denied: 20 }));
});
