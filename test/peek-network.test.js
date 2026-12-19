import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { connectArena } from '../server/game-server.js';
import { RULES } from '../shared/game.js';
import { PEEK, PEEK_ORIGIN, peekPositionAt, aimPeekTarget } from '../shared/peek.js';

test('real peek WebSockets keep targets and effects private while sharing penalty-aware scores and results', { timeout: 15000 }, async () => {
  let time = 1000;
  const server = createServer(), { arena, wss } = connectArena(server, { now: () => time });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const peers = [];
  function wait(peer, predicate) {
    const found = peer.messages.find(predicate); if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { peer.ws.off('message', listener); reject(new Error('Missing peek game message')); }, 4000);
      function listener(raw) { const m = JSON.parse(raw); if (predicate(m)) { clearTimeout(timer); peer.ws.off('message', listener); resolve(m); } }
      peer.ws.on('message', listener);
    });
  }
  const send = (i, message) => peers[i].ws.send(JSON.stringify(message));
  function shot(room, index, decoy) {
    const own = arena.snapshot(room, peers[index].id).targets;
    for (const t of own.filter(t => t.decoy === decoy)) {
      const p = peekPositionAt(t, time), x = p.x - PEEK_ORIGIN.x, y = p.y + .8 * t.radius - PEEK_ORIGIN.y, z = p.z - PEEK_ORIGIN.z, n = Math.hypot(x, y, z), direction = { x: x / n, y: y / n, z: z / n };
      if (aimPeekTarget(direction, own, time)?.id === t.id) return { type: 'shoot', targetId: t.id, direction };
    }
    throw new Error('No visible peek target');
  }
  try {
    for (let i = 0; i < 4; i++) {
      const peer = { ws: new WebSocket(`ws://127.0.0.1:${server.address().port}/play`), messages: [] };
      peer.ws.on('message', raw => peer.messages.push(JSON.parse(raw))); peers.push(peer); await once(peer.ws, 'open'); peer.id = (await wait(peer, m => m.type === 'hello')).id;
    }
    send(0, { type: 'create', mode: 'peek', name: 'Host' }); const { code } = await wait(peers[0], m => m.type === 'joined');
    for (let i = 1; i < 4; i++) { send(i, { type: 'join', code, name: `Player ${i}` }); await wait(peers[i], m => m.type === 'joined'); }
    send(0, { type: 'start' }); await wait(peers[0], m => m.type === 'state' && m.phase === 'briefing');
    const room = arena.rooms.get(code); time = room.startsAt; arena.tick(); time += 600;
    const initial = await Promise.all(peers.map(p => wait(p, m => m.type === 'state' && m.phase === 'playing')));
    for (let i = 0; i < 4; i++) { assert.equal(initial[i].mode, 'peek'); assert.equal(initial[i].targets.length, 3); assert.ok(initial[i].targets.every(t => t.owner === peers[i].id)); }
    const foreign = shot(room, 1, false);
    send(0, foreign); await wait(peers[0], m => m.type === 'miss'); assert.equal(room.players[0].score, 0);
    time += RULES.shotMs;
    send(0, shot(room, 0, false));
    await Promise.all(peers.map(p => wait(p, m => m.type === 'state' && m.players[0].score === 1)));
    assert.equal(arena.snapshot(room, peers[1].id).targets.length, 3);
    assert.ok(!peers[1].messages.some(m => m.type === 'hit'));
    assert.ok(!peers[1].messages.some(m => m.type === 'shot'), 'private aim traces never reach another Peek player');
    assert.ok(peers[0].messages.some(m => m.type === 'shot'));
    time += RULES.shotMs; send(0, shot(room, 0, false)); await wait(peers[0], m => m.type === 'empty');
    assert.equal(room.players[0].score, 1); assert.equal(room.players[0].shots, 2); assert.equal(room.players[0].ammo, 0);
    time = room.startsAt + PEEK.waveMs; arena.tick();
    for (const p of peers) { const next = await wait(p, m => m.type === 'state' && m.wave === 1); assert.equal(next.targets.length, 3); assert.equal(next.players[0].ammo, 2); assert.ok(next.targets.every(t => t.owner === p.id)); }
    time += 600; send(0, shot(room, 0, false)); await wait(peers[0], m => m.type === 'state' && m.players[0].score === 2);
    time += RULES.shotMs; send(0, shot(room, 0, true));
    const penalties = await Promise.all(peers.map(p => wait(p, m => m.type === 'state' && m.players[0].decoyHits === 1)));
    assert.ok(penalties.every(m => m.players[0].score === 0)); assert.equal(penalties[0].targets.length, 1); assert.equal(penalties[1].targets.length, 3);
    assert.equal(room.phase, 'playing');
    time = room.endsAt; arena.tick();
    for (const p of peers) { const end = await wait(p, m => m.type === 'state' && m.phase === 'results'); assert.equal(end.players[0].penalties, 2); }
    send(0, { type: 'rematch' });
    for (const p of peers) await wait(p, m => m.type === 'state' && m.phase === 'lobby' && m.startsAt > 0 && m.players.length === 4 && m.players.every(p => p.shots === 0));
    assert.equal(room.mode, 'peek'); assert.ok(room.players.every(p => p.score === 0 && p.decoyHits === 0));
  } finally {
    for (const p of peers) p.ws.terminate();
    await new Promise(resolve => wss.close(resolve)); await new Promise(resolve => server.close(resolve));
  }
});
