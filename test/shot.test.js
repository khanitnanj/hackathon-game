import test from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../server/game-server.js';
import { shotEnd } from '../shared/shot.js';
import { PEEK_ORIGIN, PEEK_COVERS, rayCover } from '../shared/peek.js';
import { RULES, SEATS, aimTarget, positionAt } from '../shared/game.js';
import { MEMORY, memoryShuffleMs } from '../shared/memory.js';
import { peekSightAt } from '../src/peek-actors.js';

test('arcade warning follows the wave clock, stays behind the cover animation, and supports reduced motion', () => {
  const target = { spawnAt: 1000, expiresAt: 2500 };
  assert.equal(peekSightAt(target, 999).visible, false);
  assert.equal(peekSightAt(target, 1209).visible, false);
  assert.equal(peekSightAt(target, 1210).visible, true);
  assert.equal(peekSightAt(target, 1350).phase, 0);
  assert.equal(peekSightAt(target, 1800).phase, 1);
  assert.equal(peekSightAt(target, 2180).phase, 2);
  assert.ok(peekSightAt(target, 1350).scale > peekSightAt(target, 2180).scale);
  assert.equal(peekSightAt(target, 2290).visible, false);
  assert.equal(peekSightAt(target, 2500).visible, false);
  for (const now of [1210, 1800, 2180]) assert.equal(peekSightAt(target, now, true).scale, 1);
});

test('arcade warnings distinguish visible civilians without exposing the disguised princess or changing hitboxes', () => {
  const target = { spawnAt: 0, expiresAt: 1500 };
  const bandit = peekSightAt(target, 800);
  assert.equal(bandit.visible, true);
  assert.deepEqual(peekSightAt({ ...target, decoy: true, disguised: true }, 800), bandit);
  assert.equal(peekSightAt({ ...target, decoy: true }, 800).visible, false);
  assert.equal(peekSightAt({ ...target, decoy: true, hostage: 'captive' }, 800).visible, false);
  assert.deepEqual(peekSightAt({ ...target, hostage: 'captor' }, 800), bandit);
});

test('tracers stop at the first wall or floor and at the surface of a hit ball', () => {
  const cover = PEEK_COVERS[0], delta = { x: cover.x, y: cover.y - PEEK_ORIGIN.y, z: cover.z - PEEK_ORIGIN.z };
  const n = Math.hypot(...Object.values(delta)), direction = Object.fromEntries(Object.entries(delta).map(([key, value]) => [key, value / n]));
  const end = shotEnd('peek', PEEK_ORIGIN, direction, null, 0), distance = rayCover(PEEK_ORIGIN, direction, cover);
  assert.ok(Math.abs(end.z - (PEEK_ORIGIN.z + direction.z * distance)) < 1e-9);
  assert.equal(shotEnd('peek', PEEK_ORIGIN, { x: 0, y: -1, z: 0 }, null, 0).y, 0);
  const ball = { x: 0, y: 2, z: 0, vx: 0, vy: 0, vz: 0, radius: .3, spawnAt: 0 };
  const hit = shotEnd('brawl', { x: 0, y: 2, z: 12 }, { x: 0, y: 0, z: -1 }, ball, 0);
  assert.ok(Math.abs(hit.z - .3) < 1e-9);
});

function fixture(mode) {
  let now = 1000;
  const arena = new Arena({ now: () => now });
  const clients = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, events: [], send(e) { this.events.push(structuredClone(e)); } }));
  arena.create(clients[0], 'Host', mode); const room = arena.rooms.get(clients[0].room);
  for (const c of clients.slice(1)) arena.join(c, room.code, c.id);
  arena.start(clients[0]); now = room.startsAt; arena.tick();
  return { arena, room, clients, get now() { return now; }, advance(ms) { now += ms; arena.tick(); } };
}

test('accepted Brawl hits and misses send one colored tracer to every peer; invalid and repeated shots send none', () => {
  const f = fixture('brawl'), player = f.room.players[0], origin = SEATS[player.seat];
  const target = f.room.targets.find(t => {
    if (t.owner !== player.id) return false;
    const p = positionAt(t, f.now), n = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z);
    return aimTarget({ x: (p.x - origin.x) / n, y: (p.y - origin.y) / n, z: (p.z - origin.z) / n }, f.room.targets, origin, f.now)?.id === t.id;
  });
  const p = positionAt(target, f.now), n = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z);
  f.arena.shoot(f.clients[0], { targetId: target.id, direction: { x: (p.x - origin.x) / n, y: (p.y - origin.y) / n, z: (p.z - origin.z) / n } });
  const miss = { targetId: null, direction: { x: 0, y: 1, z: 0 } };
  f.arena.shoot(f.clients[0], miss); f.advance(RULES.shotMs); f.arena.shoot(f.clients[0], miss);
  f.advance(RULES.shotMs); f.arena.shoot(f.clients[0], { ...miss, direction: { x: 0, y: 0, z: 0 } });
  for (const c of f.clients) {
    const events = c.events.filter(e => e.type === 'shot'); assert.equal(events.length, 2);
    assert.ok(events.every(e => e.mode === 'brawl' && e.player === player.id && Object.values(e.end).every(Number.isFinite)));
  }
});

test('Peek misses are private tracers and empty ammo creates no tracer', () => {
  const f = fixture('peek'), miss = { targetId: null, direction: { x: 0, y: 1, z: 0 } };
  for (let i = 0; i < 3; i++) { f.arena.shoot(f.clients[0], miss); f.advance(RULES.shotMs); }
  assert.equal(f.clients[0].events.filter(e => e.type === 'shot').length, 2);
  for (const c of f.clients.slice(1)) assert.equal(c.events.filter(e => e.type === 'shot').length, 0);
});

test('Memory miss tracers are shared without revealing roles; early and second shots emit nothing', () => {
  const f = fixture('memory'), shot = { point: { x: .01, y: .01 } };
  f.arena.shoot(f.clients[0], shot);
  f.advance(MEMORY.memorizeMs + memoryShuffleMs(1)); f.arena.shoot(f.clients[0], shot);
  f.advance(RULES.shotMs); f.arena.shoot(f.clients[0], shot);
  for (const c of f.clients) {
    const events = c.events.filter(e => e.type === 'shot'); assert.equal(events.length, 1);
    assert.deepEqual(events[0], { type: 'shot', mode: 'memory', player: 'p0', point: shot.point });
  }
  assert.ok(f.clients.slice(1).every(c => !c.events.some(e => e.type === 'miss')));
});
