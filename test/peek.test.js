import test from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../server/game-server.js';
import { RULES } from '../shared/game.js';
import { PEEK, PEEK_COVERS, PEEK_ORIGIN, makePeekWave, peekPositionAt, peekAppearance, aimPeekTarget, rayCover } from '../shared/peek.js';
import { figureBounds, hitsFigure } from '../shared/peek-figures.js';

function directionTo(target, now, dx = 0, dy = .8) {
  const p = peekPositionAt(target, now), x = p.x + dx * target.radius - PEEK_ORIGIN.x, y = p.y + dy * target.radius - PEEK_ORIGIN.y, z = p.z - PEEK_ORIGIN.z, n = Math.hypot(x, y, z);
  return { x: x / n, y: y / n, z: z / n };
}
function setup() {
  let now = 1000;
  const arena = new Arena({ now: () => now });
  const clients = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, messages: [], send(m) { this.messages.push(structuredClone(m)); } }));
  arena.handle(clients[0], { type: 'create', name: 'Host', mode: 'peek' });
  const room = arena.rooms.get(clients[0].room);
  clients.slice(1).forEach(c => arena.join(c, room.code, c.id));
  arena.start(clients[0]); now = room.startsAt; arena.tick(); now += 600;
  function advance(ms, tick = true) { now += ms; if (tick) arena.tick(); }
  function fire(index, decoy, overrideId) {
    const target = room.targets.find(t => t.owner === clients[index].id && t.decoy === decoy && aimPeekTarget(directionTo(t, now), room.targets.filter(t => t.owner === clients[index].id), now)?.id === t.id);
    assert.ok(target, 'an exposed target of the requested kind exists');
    const message = { type: 'shoot', targetId: overrideId ?? target.id, direction: directionTo(target, now) };
    arena.handle(clients[index], message); return { target, message };
  }
  return { arena, room, clients, fire, advance, now: () => now };
}
test('1.5-second peek waves keep feet grounded, crate cover at the waist and half/full side peeks', () => {
  assert.equal(PEEK.waveMs, 1500);
  for (const c of PEEK_COVERS) assert.equal(c.y - c.h / 2, 0, 'cover rests on the ground');
  for (let wave = 0; wave < RULES.seconds * 1000 / PEEK.waveMs; wave++) {
    const a = makePeekWave('a', wave, 1000), b = makePeekWave('b', wave, 1000), now = 1000 + wave * PEEK.waveMs;
    assert.equal(a.filter(t => t.decoy).length, wave % 3 === 2 ? 2 : 1); assert.deepEqual(a.slice(0, 3).map(t => t.edge), ['left', 'right', 'top']);
    assert.deepEqual(a.map(({ id, owner, ...t }) => t), b.map(({ id, owner, ...t }) => t));
    for (const t of a) {
      const start = peekPositionAt(t, now), exposed = peekPositionAt(t, now + 600);
      const c = PEEK_COVERS[t.cover];
      assert.equal(c.type, t.edge === 'top' ? 'crate' : 'wall');
      assert.equal(start.z, exposed.z); assert.ok(exposed.z < c.z - c.d / 2, 'target remains behind the cover');
      assert.ok(Math.abs(exposed.y + figureBounds(peekAppearance(t)).bottom * t.radius) < 1e-9, 'feet rest on the floor at full reveal');
      if (t.edge === 'top') {
        assert.ok(exposed.y < c.h, 'crate occludes the lower half'); assert.equal(start.x, exposed.x);
        assert.equal(aimPeekTarget(directionTo(t, now + 600, 0, -.8), [t], now + 600), null, 'cannot shoot legs through a crate');
        assert.ok(start.y < exposed.y, 'the target stands from a crouch');
      }
      else { assert.ok(t.edge === 'left' ? exposed.x < start.x : exposed.x > start.x); assert.equal(start.y, exposed.y); }
      assert.equal(aimPeekTarget(directionTo(t, now), a, now), null, 'wall blocks a hidden target');
      const headX = t.hostage === 'captor' ? (t.edge === 'left' ? 1 : -1) * .18 : 0;
      assert.equal(aimPeekTarget(directionTo(t, now + 600, headX), a, now + 600)?.id, t.id, `wave ${wave}, edge ${t.edge} has an exposed head`);
      if (t.edge !== 'top' && t.exposure < 1) {
        const side = t.edge === 'left' ? -1 : 1;
        assert.equal(aimPeekTarget(directionTo(t, now + 600, -side * .5, .2), [t], now + 600), null, 'inside half remains behind the wall');
        assert.equal(aimPeekTarget(directionTo(t, now + 600, side * .5, .2), [t], now + 600)?.id, t.id, 'outside half can be shot');
      }
      assert.equal(aimPeekTarget(directionTo(t, t.expiresAt), a, t.expiresAt), null);
    }
  }
});
test('figure hits include heads, limbs and the crown but exclude empty silhouette space', () => {
  for (const decoy of [false, true]) {
    for (const [x, y] of [[0, .8], [0, .2], [-.55, .1], [.55, .1], [-.22, -.8], [.22, -.8]]) assert.ok(hitsFigure(decoy, x, y));
    assert.equal(hitsFigure(decoy, .8, 0), false);
    assert.equal(hitsFigure(decoy, .6, .9), false);
    assert.equal(hitsFigure(decoy, 0, -1.3), false);
  }
  assert.equal(hitsFigure(false, 0, -.8), false, 'a shot between the bandit legs misses');
  assert.equal(hitsFigure(true, 0, -.8), true, 'the princess skirt is visible here');
  assert.equal(hitsFigure(true, 0, 1.3), true, 'the crown can be hit');
});
test('hostage princesses block the bandit body while leaving an exposed, grounded head', () => {
  for (let wave = 2; wave < 40; wave += 3) {
    const targets = makePeekWave('a', wave, 1000), captor = targets.find(t => t.hostage === 'captor'), captive = targets.find(t => t.hostage === 'captive');
    const now = captor.spawnAt + 600, side = captor.edge === 'left' ? -1 : 1;
    const back = peekPositionAt(captor, now), front = peekPositionAt(captive, now);
    assert.ok(front.z > back.z, 'the princess is closer to the camera');
    assert.ok(Math.abs(front.y + figureBounds('captive').bottom * captive.radius) < 1e-9);
    assert.equal(aimPeekTarget(directionTo(captor, now, -side * .18), targets, now)?.id, captor.id);
    assert.equal(aimPeekTarget(directionTo(captor, now, side * .3, .2), targets, now)?.id, captive.id, 'overlapping chest shot hits the hostage first');
    assert.equal(aimPeekTarget(directionTo(captive, now), targets, now)?.id, captive.id);
  }
});
test('a disguised princess uses the visible bandit silhouette and reveals privately with a penalty', () => {
  const f = setup(); f.fire(0, false); f.advance(RULES.shotMs); f.fire(0, false);
  f.advance(f.room.startsAt + 3 * PEEK.waveMs + 600 - f.now());
  const target = f.room.targets.find(t => t.owner === 'p0' && t.disguised);
  assert.equal(target.decoy, true); assert.equal(peekAppearance(target), 'disguised');
  assert.equal(hitsFigure(peekAppearance(target), 0, 1.3), false, 'a hidden crown cannot be shot');
  assert.equal(hitsFigure(peekAppearance(target), 0, -.8), false, 'the visible bandit leg gap misses');
  f.fire(0, true);
  assert.equal(f.room.players[0].score, 0); assert.equal(f.room.players[0].penalties, 2);
  const reveal = f.clients[0].messages.filter(m => m.type === 'hit').at(-1);
  assert.equal(reveal.target.disguised, true); assert.equal(reveal.penalty, true); assert.equal(reveal.delta, -2);
  assert.ok(!f.clients[1].messages.some(m => m.type === 'hit' || m.type === 'shot'));
});
test('the floor blocks the hidden legs while a target crouches behind a crate', () => {
  const target = makePeekWave('a', 1, 1000).find(t => t.edge === 'top');
  const now = target.spawnAt;
  assert.ok(peekPositionAt(target, now).y - .8 * target.radius < 0);
  assert.equal(aimPeekTarget(directionTo(target, now, -.22, -.8), [target], now), null);
});
test('wall intersections reject covered shots and handle parallel rays', () => {
  const c = { x: 0, y: 0, z: 0, w: 2, h: 2, d: 2 };
  assert.equal(rayCover({ x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: -1 }, c), 4);
  assert.equal(rayCover({ x: 3, y: 0, z: 5 }, { x: 0, y: 0, z: -1 }, c), null);
  assert.equal(rayCover({ x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: 1 }, c), null);
});
test('peek scores +1, decoys subtract two with a zero floor, and accuracy counts real hits', () => {
  const f = setup(), p = f.room.players[0];
  f.fire(0, false); f.advance(RULES.shotMs); f.fire(0, false); f.advance(RULES.shotMs);
  assert.equal(p.score, 2); assert.equal(p.hits, 2);
  f.fire(0, true); assert.equal(p.score, 2); assert.equal(p.shots, 2); assert.equal(p.ammo, 0);
  f.advance(PEEK.waveMs); f.fire(0, true);
  assert.equal(p.score, 0); assert.equal(p.decoyHits, 1); assert.equal(p.penalties, 2); assert.equal(p.shots, 3);
  assert.equal(f.room.phase, 'playing'); assert.equal(f.arena.snapshot(f.room, p.id).targets.length, 2);
  f.advance(PEEK.waveMs); f.fire(0, true);
  assert.equal(p.score, 0); assert.equal(p.decoyHits, 2); assert.equal(p.penalties, 2);
  f.advance(RULES.shotMs); const { target, message } = f.fire(0, false); assert.equal(p.score, 1);
  f.advance(RULES.shotMs); f.arena.handle(f.clients[0], message); assert.equal(p.score, 1);
  assert.ok(!f.room.targets.includes(target));
});
test('two shots per wave consume ammo on misses, reject a third shot, and refill once at the next wave', () => {
  const f = setup(), p = f.room.players[0];
  const miss = { type: 'shoot', targetId: null, direction: { x: 0, y: 1, z: 0 }, ammo: 100 };
  assert.equal(p.ammo, 2);
  f.arena.handle(f.clients[0], { ...miss, direction: { x: 0, y: 0, z: 0 } });
  assert.equal(p.ammo, 2, 'invalid directions do not consume ammo');
  f.arena.handle(f.clients[0], miss); assert.equal(p.ammo, 1);
  f.arena.handle(f.clients[0], miss); assert.equal(p.ammo, 1, 'cadence rejects immediate repeats');
  f.advance(RULES.shotMs); f.arena.handle(f.clients[0], miss);
  assert.equal(p.ammo, 0); assert.equal(p.shots, 2); assert.equal(p.score, 0);
  assert.equal(f.room.players[1].ammo, 2, 'ammo is private to each player');
  f.advance(RULES.shotMs); f.fire(0, false);
  assert.equal(p.shots, 2); assert.equal(p.score, 0); assert.equal(p.ammo, 0);
  assert.ok(f.clients[0].messages.some(m => m.type === 'empty'));
  f.advance(f.room.startsAt + PEEK.waveMs - f.now(), false);
  f.arena.handle(f.clients[0], miss);
  assert.equal(f.room.wave, 1, 'a shot at the boundary advances the wave before the next tick');
  assert.equal(p.ammo, 1); assert.equal(p.shots, 3);
  f.arena.tick(); assert.equal(p.ammo, 1, 'the tick cannot refill twice');
  f.advance(PEEK.waveMs); assert.equal(p.ammo, 2);
});
test('practice bots also have two shots per wave', () => {
  let now = 1000;
  const arena = new Arena({ now: () => now, random: () => .5 });
  const host = { id: 'host', send() {} };
  arena.create(host, 'Host', 'peek'); const room = arena.rooms.get(host.room); arena.start(host);
  now = room.startsAt; arena.tick();
  for (const age of [600, 1200, 1250]) { now = room.startsAt + age; arena.tick(); }
  for (const bot of room.players.filter(p => p.bot)) { assert.equal(bot.shots, 2); assert.equal(bot.ammo, 0); }
  now = room.startsAt + PEEK.waveMs; arena.tick();
  assert.ok(room.players.every(p => p.ammo === 2));
});
test('peek targets and hit effects are private while the scoreboard is shared', () => {
  const f = setup(), foreign = f.arena.snapshot(f.room, 'p1').targets.find(t => !t.decoy);
  for (const p of f.room.players) {
    const snapshot = f.arena.snapshot(f.room, p.id);
    assert.equal(snapshot.mode, 'peek'); assert.equal(snapshot.targets.length, 3); assert.ok(snapshot.targets.every(t => t.owner === p.id));
  }
  f.fire(0, false, foreign.id); assert.equal(f.room.players[0].score, 0); assert.equal(f.room.players[1].score, 0);
  f.advance(RULES.shotMs); f.fire(0, false);
  assert.equal(f.arena.snapshot(f.room, 'p0').targets.length, 2); assert.equal(f.arena.snapshot(f.room, 'p1').targets.length, 3);
  for (const c of f.clients) assert.equal(c.messages.filter(m => m.type === 'state').at(-1).players[0].score, 1);
  assert.ok(!f.clients[1].messages.some(m => m.type === 'hit')); assert.ok(f.clients[0].messages.some(m => m.type === 'hit'));
});
test('wave expiry, cadence, deadline and rematch are authoritative for peek', () => {
  const f = setup(); const old = f.room.targets.find(t => t.owner === 'p0' && !t.decoy);
  f.advance(old.expiresAt - f.now(), false);
  f.arena.shoot(f.clients[0], { targetId: old.id, direction: directionTo(old, f.now()) }); assert.equal(f.room.players[0].score, 0);
  f.arena.tick(); assert.equal(f.room.wave, 1); assert.ok(!f.room.targets.includes(old));
  f.advance(1000); f.fire(0, false); const score = f.room.players[0].score;
  f.fire(0, false); assert.equal(f.room.players[0].score, score);
  f.advance(f.room.endsAt - f.now()); assert.equal(f.room.phase, 'results');
  const shots = f.room.players[0].shots;
  f.arena.shoot(f.clients[0], { targetId: null, direction: { x: 0, y: 0, z: -1 } }); assert.equal(f.room.players[0].shots, shots);
  f.arena.rematch(f.clients[0]); assert.equal(f.room.phase, 'lobby'); assert.equal(f.room.mode, 'peek');
  assert.ok(f.room.players.every(p => p.score === 0 && p.hits === 0 && p.decoyHits === 0 && p.penalties === 0 && p.ammo === 0));
  f.arena.handle(f.clients[0], { type: 'create', mode: 'bad' }); assert.equal(f.clients[0].room, f.room.code);
});

test('separate Brawl and Peek rooms coexist without sharing targets or scores', () => {
  let now = 1000;
  const arena = new Arena({ now: () => now });
  const brawl = { id: 'brawl-host', send() {} }, peek = { id: 'peek-host', send() {} };
  arena.create(brawl, 'Brawl', 'brawl'); arena.create(peek, 'Peek', 'peek');
  const a = arena.rooms.get(brawl.room), b = arena.rooms.get(peek.room);
  arena.start(brawl); arena.start(peek); now = a.startsAt; arena.tick(); now += 1000;
  assert.equal(a.targets.length, 40); assert.equal(b.targets.length, 12);
  const own = arena.snapshot(b, peek.id).targets, target = own.find(t => !t.decoy);
  arena.shoot(peek, { targetId: target.id, direction: directionTo(target, now) });
  assert.equal(b.players[0].score, 1); assert.equal(a.players[0].score, 0);
  assert.equal(a.targets.length, 40); assert.equal(arena.snapshot(b, peek.id).targets.length, 2);
  assert.equal(arena.snapshot(a, brawl.id).targets.length, 40);
});
