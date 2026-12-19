import test from 'node:test';
import assert from 'node:assert/strict';
import { DUCKS, DUCK_TYPES, aimDuck, duckParts, duckPositionAt, makeDucks } from '../shared/ducks.js';
import { duckMode } from '../server/ducks-mode.js';

function fixture({ bots = false, random = () => .2 } = {}) {
  let now = 10000;
  const room = { phase: 'playing', startsAt: now, endsAt: now + 60000, players: Array.from({ length: 4 }, (_, seat) => ({ id: `p${seat}`, seat, connected: true, bot: bots && seat > 0, ammo: 0, shots: 0, hits: 0, score: 0, penalties: 0, decoyHits: 0 })) };
  duckMode.init(room, now, random);
  return { room, get now() { return now; }, tick(ms) { now += ms; return duckMode.tick(room, now, random); }, shoot(seat, point) { return duckMode.shoot(room, room.players[seat], point, now); }, start() { this.tick(DUCKS.readyMs); }, hit(seat, index) { return this.shoot(seat, duckPositionAt(room.arcade.ducks[index], now)); } };
}

test('extended Game B structure: two ducks, three bullets per player and eight pairs', () => {
  const f = fixture();
  assert.equal(DUCKS.flights, 8);
  assert.equal(f.shoot(0, { x: .2, y: .73 }), null);
  assert.equal(f.room.players[0].shots, 0);
  f.start();
  assert.equal(f.room.arcade.ducks.length, 2);
  assert.equal(f.room.arcade.flight, 1);
  assert.equal(duckMode.snapshot(f.room).flights, 8);
  assert.equal(duckMode.snapshot(f.room).total, 16);
  assert.ok(f.room.players.every(p => p.ammo === 3));
  for (let i = 0; i < 3; i++) assert.equal(f.shoot(0, { x: .01, y: .01 }).type, 'miss');
  assert.equal(f.hit(0, 0).type, 'empty');
  assert.equal(f.room.players[0].shots, 3);
  assert.equal(f.room.players[0].score, 0);
  assert.equal(f.room.players[1].ammo, 3);
});

test('moving pixel silhouettes are hittable at the displayed position, not their old position', () => {
  const f = fixture(); f.start();
  const target = f.room.arcade.ducks[0], old = duckPositionAt(target, f.now);
  f.tick(1200);
  assert.equal(aimDuck(old, [target], f.now), null);
  const point = duckPositionAt(target, f.now);
  assert.equal(aimDuck(point, [target], f.now)?.id, target.id);
  assert.equal(f.shoot(0, point).delta, 500);
  assert.equal(f.room.players[0].hits, 1);
});

test('first server claim wins; a duplicate consumes a bullet and cannot score twice', () => {
  const f = fixture(); f.start();
  const point = duckPositionAt(f.room.arcade.ducks[0], f.now);
  const first = f.shoot(1, point), duplicate = f.shoot(0, point);
  assert.equal(first.type, 'hit'); assert.equal(first.owner, 'p1');
  assert.equal(duplicate.type, 'miss');
  assert.equal(f.room.players[1].score, 500);
  assert.equal(f.room.players[0].score, 0);
  assert.equal(f.room.players[0].ammo, 2);
});

test('invalid points, countdown and flight deadline cannot fire or consume ammo', () => {
  const f = fixture(); f.start();
  for (const point of [null, {}, { x: NaN, y: .5 }, { x: -1, y: .5 }, { x: .2, y: Infinity }, { x: 1.1, y: .2 }]) assert.equal(f.shoot(0, point), null);
  f.room.phase = 'countdown'; assert.equal(f.hit(0, 0), null); f.room.phase = 'playing';
  assert.equal(duckMode.shoot(f.room, f.room.players[0], { x: .2, y: .73 }, f.room.arcade.stageEndsAt), null);
  assert.equal(f.room.players[0].ammo, 3); assert.equal(f.room.players[0].shots, 0);
});

test('all players empty makes remaining ducks escape; next pair refills exactly three', () => {
  const f = fixture(); f.start();
  for (let seat = 0; seat < 4; seat++) for (let i = 0; i < 3; i++) f.shoot(seat, { x: .01, y: .01 });
  f.tick(1); assert.equal(f.room.arcade.stage, 'escaping');
  assert.equal(f.hit(0, 0), null);
  f.tick(DUCKS.escapeMs); assert.equal(f.room.arcade.results.length, 2);
  assert.ok(f.room.arcade.results.every(d => d.owner === null));
  f.tick(DUCKS.betweenMs); assert.equal(f.room.arcade.flight, 2);
  assert.ok(f.room.players.every(p => p.ammo === 3));
});

test('missed ducks time out and exactly sixteen outcomes end the eighth pair', () => {
  const f = fixture(); f.start();
  for (let flight = 1; flight <= DUCKS.flights; flight++) {
    assert.equal(f.room.arcade.flight, flight);
    f.tick(DUCKS.flightMs); assert.equal(f.room.arcade.stage, 'escaping');
    f.tick(DUCKS.escapeMs); f.tick(DUCKS.betweenMs);
  }
  assert.equal(f.room.phase, 'results');
  assert.equal(f.room.arcade.stage, 'done');
  assert.equal(f.room.arcade.results.length, 16);
  assert.equal(f.room.arcade.flight, 8);
  assert.equal(new Set(f.room.arcade.results.map(d => d.id)).size, 16);
  assert.equal(f.room.endsAt, f.now);
  assert.ok(f.room.players.every(p => p.score === 0));
});

test('black, blue, red ducks preserve familiar opening-round point values', () => {
  for (const [roll, points] of [[.2, 500], [.6, 1000], [.95, 1500]]) {
    const f = fixture({ random: () => roll }); f.start();
    assert.equal(f.hit(0, 0).delta, points);
    assert.equal(f.room.players[0].score, points);
  }
});

test('sixteen personal hits earn the perfect bonus once, with no bonus after the old ten-duck finish', () => {
  const f = fixture(); f.start();
  for (let i = 0; i < DUCKS.flights; i++) {
    assert.equal(f.hit(0, 0).type, 'hit'); assert.equal(f.hit(0, 1).type, 'hit');
    f.tick(1); assert.equal(f.room.arcade.stage, 'between'); f.tick(DUCKS.betweenMs);
    if (i === 4) { assert.equal(f.room.phase, 'playing'); assert.equal(f.room.players[0].hits, 10); assert.equal(f.room.players[0].score, 5000); }
  }
  assert.equal(f.room.phase, 'results');
  assert.equal(f.room.players[0].hits, 16);
  assert.equal(f.room.players[0].score, 16 * 500 + DUCKS.perfect);
  f.tick(1000); assert.equal(f.room.players[0].score, 18000);
  duckMode.init(f.room, f.now);
  assert.deepEqual(f.room.arcade.results, []); assert.equal(f.room.arcade.flight, 0);
  assert.ok(f.room.players.every(p => p.ammo === 0));
});

test('fifteen personal hits do not earn a perfect bonus when another player claims the last duck', () => {
  const f = fixture(); f.start();
  for (let flight = 1; flight <= DUCKS.flights; flight++) {
    f.hit(0, 0); f.hit(flight === DUCKS.flights ? 1 : 0, 1);
    f.tick(1); f.tick(DUCKS.betweenMs);
  }
  assert.equal(f.room.phase, 'results');
  assert.equal(f.room.players[0].hits, 15); assert.equal(f.room.players[0].score, 7500);
  assert.equal(f.room.players[1].hits, 1); assert.equal(f.room.players[1].score, 500);
});

test('bots shoot through the same constraints; snapshots omit internal bot schedules', () => {
  const f = fixture({ bots: true }); f.start();
  const events = [];
  for (let i = 0; i < 1000 && f.room.phase === 'playing'; i++) events.push(...f.tick(50).events);
  assert.equal(f.room.phase, 'results');
  assert.equal(f.room.arcade.results.length, 16);
  assert.equal(new Set(f.room.arcade.results.filter(d => d.owner).map(d => d.id)).size, f.room.players.reduce((n, p) => n + p.hits, 0));
  assert.ok(f.room.players.every(p => p.shots <= DUCKS.ammo * DUCKS.flights && p.ammo >= 0));
  assert.ok(events.some(e => e.type === 'hit'));
  const snapshot = duckMode.snapshot(f.room, 'p0', f.now);
  assert.equal(snapshot.nextBots, undefined);
});

test('flight generation and reflective flight remain deterministic within the playfield', () => {
  const ducks = makeDucks(1, 0, () => .95);
  for (let now = 0; now <= DUCKS.flightMs; now += 50) for (const duck of ducks) {
    const p = duckPositionAt(duck, now);
    assert.ok(p.x >= .06 && p.x <= .94 && p.y >= .1 && p.y <= .76);
    assert.equal(aimDuck(p, [duck], now)?.id, duck.id);
  }
  assert.equal(DUCK_TYPES[ducks[0].type].points, 1500);
});

test('seeded launches cover all three edges, stay visible, face inward and never overlap at spawn', () => {
  function seeded(seed) {
    let value = Math.imul(seed + 1, 2654435761) >>> 0;
    return () => { value = (Math.imul(1664525, value) + 1013904223) >>> 0; return value / 2 ** 32; };
  }
  const edges = [new Set(), new Set()], pairs = new Set(), positions = new Set();
  function bounds(duck, now) {
    const p = duckPositionAt(duck, now), parts = duckParts(duck.type, p.flap);
    const xs = parts.flatMap(([x, , w]) => [p.x * DUCKS.width + x * 3 * p.facing, p.x * DUCKS.width + (x + w) * 3 * p.facing]);
    const ys = parts.flatMap(([, y, , h]) => [p.y * DUCKS.height + y * 3, p.y * DUCKS.height + (y + h) * 3]);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }
  for (let seed = 0; seed < 200; seed++) {
    const ducks = makeDucks(3, 1000, seeded(seed));
    assert.deepEqual(ducks, makeDucks(3, 1000, seeded(seed)), `seed ${seed} reproduces the launch`);
    const launchEdges = ducks.map((duck, index) => {
      const edge = duck.x < .1 ? 'left' : duck.x > .9 ? 'right' : 'bottom';
      edges[index].add(edge); positions.add(`${duck.x.toFixed(3)},${duck.y.toFixed(3)}`);
      assert.ok((.5 - duck.x) * duck.vx > 0 && (.43 - duck.y) * duck.vy > 0, 'initial velocity points into the arena');
      const box = bounds(duck, 1000);
      assert.ok(box.left > 0 && box.right < 1000 && box.top > 100 && box.bottom < 462, 'whole sprite starts below the HUD and above the ground');
      const speed = DUCK_TYPES[duck.type].speed;
      assert.ok(Math.abs(duck.vx) >= .12 * speed && Math.abs(duck.vx) <= .145 * speed);
      assert.ok(Math.abs(duck.vy) >= .14 * speed && Math.abs(duck.vy) <= .17 * speed);
      for (let now = 1000; now <= 1000 + DUCKS.flightMs; now += 100) {
        const p = duckPositionAt(duck, now);
        assert.ok(p.x >= .06 && p.x <= .94 && p.y >= .1 && p.y <= .76);
        assert.equal(aimDuck(p, [duck], now)?.id, duck.id, 'moving visible position remains hittable');
      }
      return edge;
    });
    assert.notEqual(launchEdges[0], launchEdges[1], 'the pair launches from distinct edges');
    pairs.add(launchEdges.join('/'));
    const [a, b] = ducks.map(duck => bounds(duck, 1000));
    assert.ok(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top, 'spawn silhouettes do not overlap');
  }
  assert.deepEqual([...edges[0]].sort(), ['bottom', 'left', 'right']);
  assert.deepEqual([...edges[1]].sort(), ['bottom', 'left', 'right']);
  assert.equal(pairs.size, 6); assert.ok(positions.size > 300, 'launches vary along the edges');
});
