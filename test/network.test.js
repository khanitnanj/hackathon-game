import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { connectArena } from '../server/game-server.js';
import { restoreBrawlTargets } from '../shared/brawl-sync.js';
import { SEATS, aimTarget, positionAt, RULES, canSabotage, remainingBalls, brawlSpeed } from '../shared/game.js';

test('real WebSockets: four distinct sides share 40 moving balls, lock enemies, and synchronize scores', { timeout: 15000 }, async () => {
  let time = 1000;
  let seed = 91;
  const server = createServer(), { arena, wss } = connectArena(server, { now: () => time, random: () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const peers = [];
  function wait(peer, predicate) {
    const old = peer.messages.find(predicate); if (old) return Promise.resolve(old);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { peer.ws.off('message', listener); reject(new Error('No matching game message')); }, 4000);
      function listener() { const m = peer.messages.at(-1); if (predicate(m)) { clearTimeout(timer); peer.ws.off('message', listener); resolve(m); } }
      peer.ws.on('message', listener);
    });
  }
  const send = (i, message) => peers[i].ws.send(JSON.stringify(message));
  function shot(state, player, owner) {
    const origin = SEATS[player.seat];
    for (const target of state.targets.filter(t => t.owner === owner)) {
      const p = positionAt(target, time), length = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z);
      const direction = { x: (p.x - origin.x) / length, y: (p.y - origin.y) / length, z: (p.z - origin.z) / length };
      if (aimTarget(direction, state.targets, origin, time)?.id === target.id) return { type: 'shoot', direction, targetId: target.id };
    }
    return null;
  }
  try {
    for (let i = 0; i < 5; i++) {
      const peer = { ws: new WebSocket(`ws://127.0.0.1:${server.address().port}/play${i % 2 ? '?brawl=1' : ''}`), messages: [], patches: 0 };
      peer.ws.on('message', raw => {
        const m = JSON.parse(raw);
        if (m.type === 'state') {
          if (m.targetIds) peer.patches++;
          m.targets = restoreBrawlTargets(m, peer.latest);
          peer.latest = m;
        }
        peer.messages.push(m);
      });
      peers.push(peer); await once(peer.ws, 'open'); peer.id = (await wait(peer, m => m.type === 'hello')).id;
    }
    send(0, { type: 'create', name: 'Host' }); const { code } = await wait(peers[0], m => m.type === 'joined');
    for (let i = 1; i < 4; i++) { send(i, { type: 'join', code, name: `Player ${i + 1}` }); await wait(peers[i], m => m.type === 'joined'); }
    send(4, { type: 'join', code }); await wait(peers[4], m => m.type === 'error');
    send(0, { type: 'start' });
    const briefings = await Promise.all(peers.slice(0, 4).map(p => wait(p, m => m.type === 'state' && m.phase === 'briefing')));
    for (let i = 0; i < 4; i++) {
      const me = briefings[i].players.find(p => p.id === peers[i].id);
      assert.equal(me.seat, i); assert.ok(me.color); assert.equal(briefings[i].targets.length, 0);
    }
    const room = arena.rooms.get(code); time = room.startsAt - RULES.countdown; arena.tick();
    await Promise.all(peers.slice(0, 4).map(p => wait(p, m => m.type === 'state' && m.phase === 'countdown')));
    time = room.startsAt; arena.tick(); time += 1000;
    const states = await Promise.all(peers.slice(0, 4).map(p => wait(p, m => m.type === 'state' && m.phase === 'playing')));
    assert.equal(states[0].targets.length, 40); assert.equal(new Set(states[0].players.map(p => p.seat)).size, 4);
    for (const state of states) assert.deepEqual(state.targets, states[0].targets);
    send(0, shot(arena.snapshot(room), room.players[0], peers[1].id)); await wait(peers[0], m => m.type === 'blocked');
    time += RULES.shotMs;
    for (let i = 0; i < 4; i++) { send(i, shot(arena.snapshot(room), room.players[i], peers[i].id)); await wait(peers[i], m => m.type === 'hit' && m.player === peers[i].id); }
    const scores = await Promise.all(peers.slice(0, 4).map(p => wait(p, m => m.type === 'state' && m.players.every(player => player.score === 1))));
    for (const state of scores) assert.deepEqual(state.targets, scores[0].targets);
    assert.equal(peers[0].patches, 0);
    assert.ok(peers[1].patches > 0);
    for (const peer of peers.slice(0, 4)) {
      assert.ok(peer.messages.some(m => m.type === 'shot' && m.player !== peer.id && m.mode === 'brawl' && Object.values(m.end).every(Number.isFinite)), 'remote tracers cross the real socket');
    }
    assert.ok(room.players.every(p => p.spawned === 10 && p.denied === 0));
    const deadline = room.endsAt, paces = [];
    async function clear(index) {
      const player = room.players[index];
      for (let attempt = 0; attempt < 120 && !canSabotage(player); attempt++) {
        time += RULES.refillMs; arena.tick();
        if (!room.targets.some(t => t.owner === player.id)) continue;
        const before = player.score;
        const next = shot(arena.snapshot(room), player, player.id);
        if (!next) continue;
        send(index, next);
        const scored = m => m.type === 'state' && m.players.find(p => p.id === player.id)?.score > before;
        const received = await wait(peers[index], scored);
        const compact = await wait(peers[1], scored);
        const full = await wait(peers[0], scored);
        assert.deepEqual(compact.targets, full.targets);
        const pace = brawlSpeed(remainingBalls(received.players)); paces.push(pace);
        assert.equal(received.brawlSpeed, pace);
        for (const target of received.targets) {
          assert.equal(target.speed ?? 1, pace);
          const authoritative = room.targets.find(t => t.id === target.id);
          assert.deepEqual(positionAt(target, time), positionAt(authoritative, time));
        }
      }
      assert.ok(canSabotage(player));
    }
    await clear(0);
    time += RULES.shotMs;
    send(0, shot(arena.snapshot(room), room.players[0], peers[1].id));
    await wait(peers[1], m => m.type === 'state' && m.players.find(p => p.id === peers[1].id).denied === 1);
    assert.equal(room.players[0].score, 20);
    for (let i = 1; i < 4; i++) await clear(i);
    assert.equal(room.players[1].score, 19); assert.equal(room.phase, 'results'); assert.ok(time < deadline);
    assert.ok(paces.includes(1) && paces.some(p => p > 1 && p < 2.5) && paces.includes(2.5));
    for (const p of peers.slice(0, 4)) {
      const end = await wait(p, m => m.type === 'state' && m.phase === 'results');
      assert.ok(end.players.every(canSabotage)); assert.equal(end.targets.length, 0); assert.equal(end.endsAt, room.endsAt);
    }
  } finally {
    for (const p of peers) p.ws.terminate();
    await new Promise(resolve => wss.close(resolve)); await new Promise(resolve => server.close(resolve));
  }
});
