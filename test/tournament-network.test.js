import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { DUCKS, duckPositionAt } from '../shared/ducks.js';
import { RULES } from '../shared/game.js';
import { MEMORY, MEMORY_SLOTS, memoryShuffleMs } from '../shared/memory.js';
import { connectArena } from '../server/game-server.js';
import { TournamentStore } from '../server/tournament.js';

async function fixture(directory, startAt = 100_000) {
  let now = startAt;
  const server = createServer();
  const { arena, wss } = connectArena(server, { now: () => now, tournamentStore: new TournamentStore(directory) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    arena,
    get now() { return now; },
    at(time) { now = time; arena.tick(); },
    async peer() {
      const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/play`);
      const messages = [];
      ws.on('message', data => { messages.push(JSON.parse(data)); });
      await once(ws, 'open');
      return {
        messages,
        get joined() { return messages.findLast(message => message.type === 'joined'); },
        get state() { return messages.findLast(message => message.type === 'state'); },
        async waitState(predicate) {
          if (this.state && predicate(this.state)) return;
          await new Promise(resolve => {
            function check(data) {
              const message = JSON.parse(data);
              if (message.type === 'state' && predicate(message)) { ws.off('message', check); resolve(); }
            }
            ws.on('message', check);
          });
        },
        async send(message) {
          const sent = messages.length;
          const pong = new Promise(resolve => {
            function check(data) {
              const response = JSON.parse(data);
              if (response.type === 'pong' && response.sent === sent) { ws.off('message', check); resolve(); }
            }
            ws.on('message', check);
          });
          ws.send(JSON.stringify(message));
          ws.send(JSON.stringify({ type: 'ping', sent }));
          await pong;
        },
        async close() { ws.close(); await once(ws, 'close'); },
      };
    },
    async close() {
      for (const ws of wss.clients) ws.terminate();
      await new Promise(resolve => wss.close(resolve));
      await new Promise(resolve => server.close(resolve));
    },
  };
}

test('four Tournament clients keep their teams through Ready, a cancelled stage, server restart and export', { timeout: 15_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'aim-party-tournament-'));
  let f = await fixture(directory);
  try {
    let peers = await Promise.all(Array.from({ length: 4 }, () => f.peer()));
    await peers[0].send({ type: 'create', mode: 'tournament', name: 'North' });
    const { code, resume: { id: tournamentId } } = peers[0].joined;
    for (let i = 1; i < peers.length; i++) await peers[i].send({ type: 'join', code, name: `Team ${i + 1}` });
    const ids = peers.map(peer => peer.joined.id);
    const resumes = peers.map(peer => ({ type: 'resume-tournament', code, ...peer.joined.resume }));
    let room = f.arena.rooms.get(code);
    const ready = (index, name, attempt = room.tournament.attempt, value = true) => peers[index].send({ type: 'tournament-ready', attempt, ready: value, name });
    const play = () => { assert.equal(room.phase, 'briefing'); f.at(room.startsAt); assert.equal(room.phase, 'playing'); };
    const readyAll = async prefix => { for (let i = 0; i < 4; i++) await ready(i, `${prefix} ${i + 1}`); play(); };

    const intruder = await f.peer();
    await intruder.send({ type: 'join', code, name: 'Extra' });
    assert.equal(intruder.joined, undefined);
    await intruder.send({ ...resumes[0], token: randomUUID() });
    assert.equal(intruder.joined, undefined);
    await intruder.close();
    await peers[0].send({ type: 'start' });
    assert.equal(room.phase, 'tournament-ready');
    const duckAttempt = room.tournament.attempt;
    await ready(0, 'Duck 1');
    await ready(0, 'Changed by duplicate');
    assert.equal(room.players[0].name, 'Duck 1');
    await ready(1, 'Duck 2');
    await ready(2, 'Duck 3');
    await ready(2, '', duckAttempt, false);
    await ready(3, 'Duck 4');
    assert.equal(room.phase, 'tournament-ready');
    await peers[3].close();
    await peers[0].waitState(state => state.players[3].connected === false);
    assert.deepEqual(room.players.map(p => p.ready), [true, true, false, false]);
    peers[3] = await f.peer();
    await peers[3].send(resumes[3]);
    assert.equal(peers[3].joined.id, ids[3]);
    await ready(2, 'Duck 3'); await ready(3, 'Duck 4');
    assert.equal(room.players.some(p => p.bot), false);
    play();
    const rawCeiling = room.arcade.tournamentCeiling;
    f.at(room.arcade.stageEndsAt);
    await peers[0].send({ type: 'ping' });
    const snapshot = peers[0].state;
    assert.ok(!('tournamentTypes' in snapshot.arcade) && !('tournamentCeiling' in snapshot.arcade));
    assert.ok(!JSON.stringify(snapshot).includes(resumes[0].token) && !('tokenHash' in snapshot.players[0]));
    for (let pair = 1; pair <= DUCKS.flights; pair++) {
      for (const duck of room.arcade.ducks) {
        await peers[0].send({ type: 'shoot', attempt: duckAttempt, point: duckPositionAt(duck, f.now) });
        const liveTotal = peers[0].state.tournament.totals[ids[0]];
        assert.equal(liveTotal, Math.round(room.players[0].score * 10000 / rawCeiling));
        f.at(f.now + RULES.shotMs);
      }
      f.at(room.arcade.stageEndsAt);
    }
    const duck = room.tournament.stages[0];
    assert.equal(duck.teams[0].rawScore, rawCeiling);
    assert.equal(duck.teams[0].net, 10000);
    assert.equal(room.mode, 'peek');
    assert.ok(room.players.every(p => !p.ready));
    await ready(0, 'Stale', duckAttempt);
    assert.equal(room.players[0].ready, false);

    await readyAll('Interrupted Peek');
    const hitDecoy = () => {
      const target = room.targets.find(t => t.owner === ids[0] && t.decoy);
      f.at(target.spawnAt + 1);
      assert.ok(f.arena.claim(room, room.players[0], target));
      assert.equal(room.players[0].score, 0);
      assert.equal(room.tournament.scores[ids[0]].total, 9750);
    };
    hitDecoy();
    const cancelledAttempt = room.tournament.attempt;
    await peers[0].close();
    await peers[1].waitState(state => state.tournament.interrupted === true);
    assert.equal(room.phase, 'tournament-ready');
    assert.equal(room.tournament.interrupted, true);
    await peers[1].send({ type: 'ping' });
    assert.equal(peers[1].state.tournament.totals[ids[0]], 10000);
    peers[0] = await f.peer();
    await peers[0].send(resumes[0]);
    const restart = { type: 'restart-tournament-stage', attempt: room.tournament.attempt };
    await peers[1].send(restart);
    assert.equal(room.tournament.interrupted, true);
    await peers[0].send(restart);
    await ready(0, 'Stale', cancelledAttempt);
    assert.equal(room.players[0].ready, false);
    await readyAll('Replay Peek');
    hitDecoy();
    const real = room.targets.find(t => t.owner === ids[1] && !t.decoy);
    if (real.spawnAt > f.now) f.at(real.spawnAt);
    assert.ok(f.arena.claim(room, room.players[1], real));
    f.at(room.endsAt);
    assert.equal(room.tournament.stages[1].teams[0].playerName, 'Replay Peek 1');
    assert.equal(room.mode, 'memory');

    const restartTime = f.now;
    await f.close();
    f = await fixture(directory, restartTime);
    peers = await Promise.all(Array.from({ length: 4 }, () => f.peer()));
    for (let i = 0; i < 4; i++) await peers[i].send(resumes[i]);
    room = f.arena.rooms.get(code);
    assert.deepEqual(room.players.map(p => p.id), ids);
    assert.equal(room.players[0].teamName, 'North');
    assert.equal(room.tournament.stages.length, 2);
    assert.equal(room.mode, 'memory');
    assert.equal(room.phase, 'tournament-ready');
    assert.ok(room.players.every(p => !p.ready));

    await readyAll('Memory');
    f.at(f.now + MEMORY.memorizeMs + memoryShuffleMs(1));
    const data = room.arcade.data;
    const pointFor = id => MEMORY_SLOTS[data.finalSlots[data.balloons.findIndex(balloon => balloon.id === id)]];
    const star = pointFor(data.starId), forbidden = pointFor(data.forbiddenId);
    await peers[0].send({ type: 'shoot', attempt: duckAttempt, point: star });
    assert.equal(room.players[0].ammo, 1);
    await peers[0].send({ type: 'shoot', attempt: room.tournament.attempt, point: star });
    await peers[1].send({ type: 'shoot', attempt: room.tournament.attempt, point: forbidden });
    assert.equal(room.tournament.scores[ids[0]].total, 11000);
    assert.deepEqual(room.tournament.scores[ids[1]], { earned: 0, penalty: 1250, deducted: 125, total: 0 });
    assert.equal(peers[1].messages.findLast(m => m.type === 'hit').tourDelta, -125);
    f.at(f.now + 60_000);

    await readyAll('Brawl');
    const claimBrawl = (seat, owner) => {
      const target = room.targets.find(ball => ball.owner === ids[owner]);
      assert.ok(target && f.arena.claim(room, room.players[seat], target));
    };
    claimBrawl(0, 0);
    for (let i = 0; i < RULES.quota; i++) {
      claimBrawl(1, 1);
      f.at(f.now + RULES.refillMs);
    }
    for (let i = 0; i < 7; i++) claimBrawl(1, 0);
    assert.equal(room.players[0].score, 1);
    assert.equal(room.players[0].denied, 7);
    assert.equal(room.tournament.scores[ids[0]].total, 0);
    claimBrawl(0, 0);
    assert.equal(room.tournament.scores[ids[0]].total, 500, 'a new hit earns points immediately after reaching zero');
    f.at(room.endsAt);
    await peers[0].send({ type: 'ping' });
    assert.equal(peers[0].state.phase, 'tournament-results');

    const exported = JSON.parse(await readFile(join(directory, `${tournamentId}.json`), 'utf8'));
    assert.deepEqual(exported, peers[0].state.tournament.result);
    assert.deepEqual(exported.order, ['ducks', 'peek', 'memory', 'brawl']);
    assert.deepEqual(exported.winners, [ids[1]]);
    assert.deepEqual(exported.teams.map(team => team.rank), [1, 2, 3, 3]);
    const brawl = exported.stages[3].teams[0];
    assert.deepEqual(brawl, { teamId: ids[0], playerName: 'Brawl 1', rawScore: 2, earned: 10, penalty: 140, deducted: 115, net: -105, total: 5 });
    assert.ok(exported.teams.every(team => exported.stages.reduce((sum, stage) => sum + stage.teams.find(p => p.teamId === team.teamId).net, 0) === team.total));
    assert.ok(!JSON.stringify(exported).includes('token'));
    await ready(0, 'Finished');
    await peers[0].send({ type: 'rematch' });
    assert.equal(room.tournament.stages.length, 4);

    // The last checkpoint survives a restart between writing it and exporting JSON.
    await f.close();
    await unlink(join(directory, `${tournamentId}.json`));
    f = await fixture(directory, room.endsAt);
    const returning = await f.peer();
    await returning.send(resumes[0]);
    f.at(f.now + 50);
    await returning.waitState(state => state.phase === 'tournament-results' && !state.tournament.savePending);
    assert.deepEqual(returning.state.tournament.result, exported);
    assert.deepEqual(JSON.parse(await readFile(join(directory, `${tournamentId}.json`), 'utf8')), exported);
  } finally {
    await f.close();
    await rm(directory, { recursive: true, force: true });
  }
});
