import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { connectArena } from '../server/game-server.js';
import { RULES } from '../shared/game.js';
import { DUCKS, DUCK_TYPES, duckPositionAt } from '../shared/ducks.js';
import { MEMORY, MEMORY_SLOTS } from '../shared/memory.js';

async function fixture(count = 4) {
  let now = 10000, seed = 123456789, nonce = 0;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; };
  const server = createServer(), { arena, wss } = connectArena(server, { now: () => now, random });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const peers = [];
  function wait(peer, predicate, after = 0) {
    const found = peer.messages.slice(after).find(predicate); if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { peer.ws.off('message', listener); reject(new Error(`Missing arcade WebSocket message; last=${JSON.stringify(peer.messages.at(-1))}`)); }, 3000);
      function listener(raw) { const message = JSON.parse(raw); if (predicate(message)) { clearTimeout(timer); peer.ws.off('message', listener); resolve(message); } }
      peer.ws.on('message', listener);
    });
  }
  try {
    for (let i = 0; i < count; i++) {
      const peer = { ws: new WebSocket(`ws://127.0.0.1:${server.address().port}/play`), messages: [] };
      peer.ws.on('message', raw => peer.messages.push(JSON.parse(raw))); peers.push(peer);
      await once(peer.ws, 'open'); peer.id = (await wait(peer, m => m.type === 'hello')).id;
    }
  } catch (error) { for (const peer of peers) peer.ws.terminate(); wss.close(); server.close(); throw error; }
  const send = (index, message) => peers[index].ws.send(JSON.stringify(message));
  async function barrier(index) {
    const sent = ++nonce, after = peers[index].messages.length;
    send(index, { type: 'ping', sent }); await wait(peers[index], m => m.type === 'pong' && m.sent === sent, after);
  }
  return {
    peers, arena, send, wait, barrier, get now() { return now; },
    async command(index, message) { send(index, message); await barrier(index); },
    advance(ms) { now += ms; arena.tick(); },
    at(time) { now = time; arena.tick(); },
    async allState(predicate, after = peers.map(() => 0)) { return Promise.all(peers.map((peer, i) => wait(peer, m => m.type === 'state' && predicate(m), after[i]))); },
    async room(mode) {
      await this.command(0, { type: 'create', mode, name: 'Host' });
      const code = peers[0].messages.find(m => m.type === 'joined').code;
      for (let i = 1; i < peers.length; i++) await this.command(i, { type: 'join', code, mode: 'brawl', name: `Player ${i}` });
      await this.allState(m => m.code === code && m.players.length === peers.length);
      const room = arena.rooms.get(code);
      assert.ok(peers.every(peer => peer.messages.filter(m => m.type === 'state').at(-1).mode === mode), 'joiners adopt the room mode regardless of their requested mode');
      return room;
    },
    async start(room) {
      await this.command(0, { type: 'start' }); await this.allState(m => m.phase === 'briefing');
      const before = room.players.map(p => p.shots);
      await this.command(0, { type: 'shoot', point: { x: .5, y: .5 } });
      assert.deepEqual(room.players.map(p => p.shots), before, 'briefing rejects shots');
      this.at(room.startsAt); await this.allState(m => m.phase === 'playing');
    },
    async close() { for (const peer of peers) peer.ws.terminate(); await new Promise(resolve => wss.close(resolve)); await new Promise(resolve => server.close(resolve)); },
  };
}

async function malformedShots(f) {
  const before = f.peers.map(peer => peer.messages.length), room = [...f.arena.rooms.values()][0], stats = room.players.map(p => ({ shots: p.shots, ammo: p.ammo }));
  for (const point of [null, { x: '0.5', y: .5 }, { x: -1, y: .5 }, { x: .5, y: 2 }, { x: null, y: .5 }]) f.send(0, { type: 'shoot', point });
  await f.barrier(0);
  assert.deepEqual(room.players.map(p => ({ shots: p.shots, ammo: p.ammo })), stats);
  assert.ok(f.peers.every((peer, i) => !peer.messages.slice(before[i]).some(m => ['hit', 'miss', 'empty', 'shot'].includes(m.type))), 'malformed shots produce no game events');
}

function assertSameScores(states) {
  const scores = states[0].players.map(p => [p.id, p.score, p.shots, p.ammo]);
  for (const state of states) assert.deepEqual(state.players.map(p => [p.id, p.score, p.shots, p.ammo]), scores);
}

test('four real Duck WebSockets share first claims, retain personal ammo and keep misses private', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const room = await f.room('ducks'); await f.start(room);
    assert.equal(room.arcade.stage, 'ready');
    await f.command(0, { type: 'shoot', point: { x: .5, y: .5 } }); assert.equal(room.players[0].shots, 0);
    f.advance(DUCKS.readyMs); await f.allState(m => m.arcade?.stage === 'flying');
    await malformedShots(f);
    const target = room.arcade.ducks[0], point = duckPositionAt(target, f.now), score = DUCK_TYPES[target.type].points, from = f.peers.map(p => p.messages.length);
    f.send(0, { type: 'shoot', point }); f.send(1, { type: 'shoot', point });
    await Promise.all([f.barrier(0), f.barrier(1)]);
    const claimed = await f.allState(m => m.players[0].shots === 1 && m.players[1].shots === 1, from); assertSameScores(claimed);
    const winner = room.players.find(p => p.score === score), loser = room.players.find(p => p.shots === 1 && p.score === 0);
    assert.ok(winner && loser); assert.equal(target.owner, winner.id);
    assert.equal(room.players.reduce((sum, p) => sum + p.hits, 0), 1);
    for (let i = 0; i < 4; i++) {
      const events = f.peers[i].messages.slice(from[i]);
      assert.equal(events.filter(m => m.type === 'hit').length, 1);
      assert.equal(events.filter(m => m.type === 'miss').length, f.peers[i].id === loser.id ? 1 : 0, 'duplicate miss is private');
      assert.equal(events.filter(m => m.type === 'shot').length, 0, 'Duck Hunt has no tracers');
    }
    const missFrom = f.peers.map(p => p.messages.length);
    for (let i = 0; i < 2; i++) { f.advance(RULES.shotMs); await f.command(0, { type: 'shoot', point: { x: .01, y: .01 } }); }
    assert.equal(room.players[0].ammo, 0); assert.equal(room.players[0].shots, 3);
    assert.equal(room.players[1].ammo, 2); assert.equal(room.players[2].ammo, 3);
    for (let i = 1; i < 4; i++) assert.ok(!f.peers[i].messages.slice(missFrom[i]).some(m => m.type === 'miss'), 'another human miss stays private');
    f.advance(RULES.shotMs);
    await f.command(0, { type: 'shoot', point: duckPositionAt(room.arcade.ducks[1], f.now), ammo: 999 });
    assert.equal(room.players[0].shots, 3); assert.equal(room.players[0].ammo, 0);
    assert.equal(f.peers[0].messages.at(-2).type, 'state');
    assert.ok(f.peers[0].messages.some(m => m.type === 'empty'));
    while (room.phase === 'playing') f.at(room.arcade.stageEndsAt);
    const ended = await f.allState(m => m.phase === 'results'); assertSameScores(ended);
    assert.ok(ended.every(m => m.arcade.results.length === DUCKS.flights * 2));
    assert.equal(ended[0].players.reduce((sum, p) => sum + p.score, 0), score);
    assert.ok(room.endsAt < room.startsAt + 60000);
    const beforeRematch = f.peers.map(p => p.messages.length);
    await f.command(0, { type: 'rematch' });
    const lobby = await f.allState(m => m.phase === 'lobby', beforeRematch);
    assert.ok(lobby.every(m => m.mode === 'ducks' && m.arcade === null && m.players.every(p => p.score === 0 && p.shots === 0 && p.ammo === 0)));
  } finally { await f.close(); }
});

test('four real Memory WebSockets hide roles, arbitrate the shared balloon and enforce one shot', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const room = await f.room('memory'); await f.start(room);
    const initial = await f.allState(m => m.arcade?.stage === 'memorize');
    assert.ok(initial.every(m => m.arcade.balloons.length === 13));
    const starId = initial[0].arcade.balloons.find(b => b.role === 'star').id, forbiddenId = initial[0].arcade.balloons.find(b => b.role === 'forbidden').id;
    await f.command(0, { type: 'shoot', point: { x: .5, y: .5 } }); assert.equal(room.players[0].shots, 0);
    f.advance(MEMORY.memorizeMs);
    const shuffling = await f.allState(m => m.arcade?.stage === 'shuffle');
    assert.ok(shuffling.every(m => m.arcade.balloons.every(b => !('role' in b)) && !('starId' in m.arcade) && !('data' in m.arcade)));
    await f.command(0, { type: 'shoot', point: { x: .5, y: .5 } }); assert.equal(room.players[0].shots, 0);
    f.advance(MEMORY.shuffleMs);
    const firing = await f.allState(m => m.arcade?.stage === 'fire');
    assert.ok(firing.every(m => m.arcade.balloons.every(b => !('role' in b)) && m.players.every(p => p.ammo === 1)));
    await malformedShots(f);
    const balloons = firing[0].arcade.balloons, star = MEMORY_SLOTS[balloons.find(b => b.id === starId).slot], forbidden = MEMORY_SLOTS[balloons.find(b => b.id === forbiddenId).slot];
    const from = f.peers.map(p => p.messages.length);
    f.send(0, { type: 'shoot', point: star }); f.send(1, { type: 'shoot', point: star });
    await Promise.all([f.barrier(0), f.barrier(1)]);
    const raced = await f.allState(m => m.players[0].shots === 1 && m.players[1].shots === 1, from); assertSameScores(raced);
    assert.equal(raced[0].players.reduce((sum, p) => sum + p.score, 0), 3);
    assert.equal(raced[0].arcade.balloons.filter(b => b.claimedBy).length, 1);
    const loserId = room.players.find(p => p.shots === 1 && p.score === 0).id;
    for (let i = 0; i < 4; i++) {
      const events = f.peers[i].messages.slice(from[i]);
      assert.equal(events.filter(m => m.type === 'hit').length, 1);
      assert.equal(events.filter(m => m.type === 'miss').length, f.peers[i].id === loserId ? 1 : 0, 'stolen balloon miss must stay private');
      assert.equal(events.filter(m => m.type === 'shot').length, 2, 'both accepted shots are visible to every Memory player');
      for (const shot of events.filter(m => m.type === 'shot')) assert.deepEqual(Object.keys(shot).sort(), ['mode', 'player', 'point', 'type']);
    }
    f.advance(RULES.shotMs);
    const extraFrom = f.peers[0].messages.length;
    await f.command(0, { type: 'shoot', point: forbidden, ammo: 99 });
    assert.equal(room.players[0].shots, 1); assert.equal(room.players[0].ammo, 0);
    assert.ok(f.peers[0].messages.slice(extraFrom).some(m => m.type === 'empty'));
    await f.command(2, { type: 'shoot', point: forbidden });
    const penalty = await f.allState(m => m.players[2]?.score === -3); assertSameScores(penalty);
    const missedFrom = f.peers.map(p => p.messages.length);
    await f.command(3, { type: 'shoot', point: { x: .01, y: .01 } });
    const reveal = await f.allState(m => m.arcade?.stage === 'reveal'); assertSameScores(reveal);
    assert.ok(reveal.every(m => m.arcade.balloons.find(b => b.id === starId).role === 'star' && m.arcade.balloons.find(b => b.id === forbiddenId).role === 'forbidden'));
    assert.equal(room.players[2].penalties, 3); assert.equal(room.players[2].decoyHits, 1);
    for (let i = 0; i < 3; i++) assert.ok(!f.peers[i].messages.slice(missedFrom[i]).some(m => m.type === 'miss'), 'ordinary human miss must stay private');
    assert.equal(room.arcade.stage, 'reveal', 'last player shot ends firing early');
    while (room.phase === 'playing') f.at(room.arcade.stageEndsAt);
    const ended = await f.allState(m => m.phase === 'results'); assertSameScores(ended);
    assert.ok(ended.every(m => m.arcade.round === MEMORY.rounds));
    assert.equal(ended[0].players.reduce((sum, p) => sum + p.score, 0), 0);
    const beforeRematch = f.peers.map(p => p.messages.length);
    await f.command(0, { type: 'rematch' });
    const lobby = await f.allState(m => m.phase === 'lobby', beforeRematch);
    assert.ok(lobby.every(m => m.mode === 'memory' && m.arcade === null && m.players.every(p => p.score === 0 && p.penalties === 0 && p.shots === 0)));
  } finally { await f.close(); }
});

for (const mode of ['ducks', 'memory']) test(`${mode} solo network practice adds three bots and rematch removes them`, { timeout: 10000 }, async () => {
  const f = await fixture(1);
  try {
    const room = await f.room(mode); await f.start(room);
    assert.equal(room.players.filter(p => p.bot).length, 3);
    for (let ticks = 0; ticks < 2500 && room.phase === 'playing'; ticks++) f.advance(50);
    assert.equal(room.phase, 'results');
    await f.allState(m => m.phase === 'results');
    const from = f.peers.map(p => p.messages.length);
    await f.command(0, { type: 'rematch' });
    const [lobby] = await f.allState(m => m.phase === 'lobby', from);
    assert.equal(lobby.mode, mode); assert.equal(lobby.arcade, null); assert.equal(lobby.players.length, 1); assert.equal(lobby.players[0].bot, false);
    assert.equal(lobby.players[0].score, 0); assert.equal(lobby.players[0].shots, 0);
  } finally { await f.close(); }
});

test('all four room modes coexist over real WebSockets without leaking rooms or arcade state', { timeout: 10000 }, async () => {
  const f = await fixture(), modes = ['brawl', 'peek', 'ducks', 'memory'];
  try {
    const rooms = [];
    for (let i = 0; i < modes.length; i++) {
      await f.command(i, { type: 'create', mode: modes[i], name: modes[i] });
      const joined = f.peers[i].messages.find(m => m.type === 'joined'), room = f.arena.rooms.get(joined.code); rooms.push(room);
      await f.command(i, { type: 'start' });
    }
    assert.equal(f.arena.rooms.size, 4);
    f.at(Math.max(...rooms.map(room => room.startsAt)));
    for (let i = 0; i < modes.length; i++) {
      const state = await f.wait(f.peers[i], m => m.type === 'state' && m.phase === 'playing');
      assert.equal(state.mode, modes[i]); assert.equal(state.code, rooms[i].code);
      assert.ok(f.peers[i].messages.filter(m => m.type === 'state').every(m => m.code === rooms[i].code));
      if (i < 2) assert.equal(state.arcade, null);
      else assert.ok(state.arcade);
      if (i === 0) assert.equal(state.targets.length, 40);
      if (i === 1) assert.equal(state.targets.length, 3);
      if (i >= 2) assert.equal(state.targets.length, 0);
    }
  } finally { await f.close(); }
});
