import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { Arena } from '../server/game-server.js';
import { startOfficeRoom } from '../server/office-room.js';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aim-office-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<head><script src="/assets/game-1.js"></script><link href="/assets/game-2.css"></head>');
  await writeFile(join(dir, 'assets/game-1.js'), 'game');
  await writeFile(join(dir, 'assets/game-2.css'), 'body{}');
  await writeFile(join(dir, 'submission-answers.html'), 'unrelated');
  const room = await startOfficeRoom(dir, join(dir, 'results'));
  t.after(async () => {
    room.close();
    await rm(dir, { recursive: true, force: true });
  });
  const invite = new URL(room.invitation, room.origin);
  const response = await fetch(invite);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  assert.equal(new URL(response.url).searchParams.get('room'), room.code);
  return { ...room, cookie, wsUrl: room.origin.replace('http:', 'ws:') + '/play' };
}

test('only the office invitation grants access to built game assets and WebSockets', async t => {
  const { origin, wsUrl, cookie } = await fixture(t);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const headers = { cookie };
  for (const path of ['/', '/invite/wrong', '/submission-answers.html', '/results/']) {
    assert.equal((await fetch(origin + path, { headers })).status, 404);
  }
  assert.equal((await fetch(origin + '/assets/game-1.js')).status, 404);
  assert.equal(await (await fetch(origin + '/assets/game-1.js', { headers })).text(), 'game');
  assert.equal(await (await fetch(origin + '/assets/game-2.css', { headers })).text(), 'body{}');
  await assert.rejects(once(new WebSocket(wsUrl, { origin }), 'open'), /401/);
});

test('the display has a separate invitation and cannot join, replace a team or control the match', { timeout: 10000 }, async t => {
  const { origin, observer, invitation, wsUrl, code, cookie } = await fixture(t);
  const screen = await fetch(origin + observer);
  const screenCookie = screen.headers.get('set-cookie').split(';')[0];
  assert.match(await screen.text(), /aim-observer/);
  assert.notEqual(screenCookie, cookie);
  assert.ok(!(await (await fetch(origin + invitation)).text()).includes(observer));
  assert.equal((await fetch(origin + '/assets/game-1.js', { headers: { cookie: screenCookie } })).status, 200);
  const watchUrl = wsUrl + '?observer=1&brawl=1';
  const open = (url, cookie) => new WebSocket(url, { origin, headers: { cookie } });
  await assert.rejects(once(open(wsUrl, screenCookie), 'open'), /401/);
  await assert.rejects(once(open(watchUrl, cookie), 'open'), /401/);

  const peer = (url, key) => {
    const ws = open(url, key);
    const messages = on(ws, 'message', { signal: t.signal });
    return {
      send(data) { ws.send(JSON.stringify(data)); },
      async next(type) {
        const data = JSON.parse((await messages.next()).value[0]);
        if (url === watchUrl && type === 'state') {
          assert.equal(data.type, 'observer-batch');
          assert.equal(data.messages.length, 1);
          assert.equal(data.messages[0].type, type);
          return data.messages[0];
        }
        assert.equal(data.type, type);
        return data;
      },
      close() { ws.close(); return once(ws, 'close'); },
    };
  };
  const watcher = peer(watchUrl, screenCookie);
  await watcher.next('hello');
  assert.deepEqual((await watcher.next('state')).players, []);
  watcher.send({ type: 'join', code, name: 'Observer' });
  watcher.send({ type: 'ping', sent: 1 });
  await watcher.next('pong');
  const players = [];
  for (let i = 1; i <= 4; i++) {
    const team = peer(wsUrl, cookie);
    await team.next('hello');
    team.send({ type: 'join', code, name: 'Team ' + i });
    const joined = await team.next('joined');
    const { tournament: { attempt } } = await team.next('state');
    const snapshot = await watcher.next('state');
    assert.equal(snapshot.players.length, i);
    assert.equal(snapshot.players[i - 1].seat, i - 1);
    assert.ok(!JSON.stringify(snapshot).includes(joined.resume.token));
    assert.ok(!('tokenHash' in snapshot.players[i - 1]));
    assert.ok(!('attempt' in snapshot.tournament));
    players.push({ team, attempt, joined });
  }
  watcher.send({ type: 'resume-tournament', code, ...players[0].joined.resume });
  watcher.send({ type: 'tournament-ready', attempt: players[0].attempt, ready: true, name: 'Impostor' });
  watcher.send({ type: 'leave' });
  watcher.send({ type: 'ping', sent: 2 });
  await watcher.next('pong');
  for (const [i, { team, attempt }] of players.entries()) {
    team.send({ type: 'tournament-ready', attempt, name: 'Private player', ready: true });
    const snapshot = await watcher.next('state');
    assert.equal(snapshot.phase, i === 3 ? 'briefing' : 'tournament-ready');
    assert.ok(!JSON.stringify(snapshot).includes('Private player'));
    assert.equal(snapshot.host, players[0].joined.id);
  }
  await watcher.close();
  const reconnect = peer(watchUrl, screenCookie);
  await reconnect.next('hello');
  const resumed = await reconnect.next('state');
  assert.equal(resumed.phase, 'briefing');
  assert.ok(resumed.players.every(p => p.connected));
});

test('the first of four invited teams hosts the sole tournament and all four must ready up', { timeout: 10_000 }, async t => {
  const { origin, wsUrl, cookie, code } = await fixture(t);
  const teams = [];
  for (let i = 0; i < 4; i++) {
    const ws = new WebSocket(wsUrl, { origin, headers: { cookie } });
    const messages = on(ws, 'message', { signal: t.signal });
    const receive = async type => {
      const { value } = await messages.next();
      const response = JSON.parse(value[0]);
      assert.equal(response.type, type);
      return response;
    };
    const send = message => ws.send(JSON.stringify(message));
    await receive('hello');
    send({ type: 'create', mode: 'tournament', name: 'extra' });
    await receive('error');
    send({ type: 'join', code, name: 'Team ' + i });
    const joined = await receive('joined');
    assert.equal(joined.code, code);
    teams.push({ send, receive, id: joined.id });
    for (const team of teams) {
      const state = await team.receive('state');
      assert.equal(state.host, teams[0].id);
      assert.equal(state.phase, 'tournament-ready');
      assert.equal(state.players.length, i + 1);
      team.attempt = state.tournament.attempt;
    }
  }
  for (const [i, team] of teams.entries()) {
    team.send({ type: 'tournament-ready', attempt: team.attempt, ready: true, name: 'Player ' + i });
    for (const peer of teams) {
      const state = await peer.receive('state');
      assert.equal(state.phase, i === 3 ? 'briefing' : 'tournament-ready');
    }
  }
});

test('one camera shows a single Peek lane, follows the score and retains the podium until the next team arrives', () => {
  let now = 100_000;
  const arena = new Arena({ singleTournament: true, now: () => now });
  const tick = at => { now = at; arena.tick(); };
  const messages = [];
  const display = { send: message => messages.push(message) };
  const current = () => messages.findLast(m => m.type === 'state');
  arena.observe(display);
  const room = arena.rooms.get(arena.inviteCode);
  const teams = Array.from({ length: 4 }, (_, i) => ({ id: 'team-' + i, send() {} }));
  teams.forEach((team, i) => arena.join(team, room.code, 'Team ' + i));
  for (const mode of ['ducks', 'peek', 'memory', 'brawl']) {
    for (const team of teams) arena.tournamentReady(team, { attempt: room.tournament.attempt, ready: true, name: 'Private player' });
    tick(room.startsAt);
    assert.equal(current().phase, 'playing');
    assert.equal(current().mode, mode);
    if (mode === 'ducks') {
      for (let i = 0; i < 30 && room.phase === 'playing'; i++) tick(room.arcade.stageEndsAt);
      continue;
    }
    if (mode === 'peek') {
      assert.ok(current().targets.length > 0);
      assert.ok(current().targets.every(t => t.owner === teams[0].id));
      for (const player of room.players) arena.shot(room, player, { x: 0, y: 0, z: -1 }, null, now);
      assert.deepEqual(messages.filter(m => m.type === 'shot').map(m => m.player), [teams[0].id]);
    }
    if (mode === 'memory') {
      tick(room.arcade.stageEndsAt);
      assert.equal(current().arcade.stage, 'shuffle');
      assert.ok(current().arcade.balloons.every(b => !('role' in b)));
    }
    if (mode === 'brawl') {
      assert.equal(current().targets.length, 40);
      arena.claim(room, room.players[0], room.targets[0]);
      assert.equal(current().tournament.totals[teams[0].id], 500);
    }
    tick(now + 90_000);
  }
  assert.equal(current().phase, 'tournament-results');
  assert.doesNotMatch(JSON.stringify(messages), /Private player|playerName|tokenHash/);
  for (const team of teams) arena.leave(team);
  const reconnect = [];
  arena.observe({ send: message => reconnect.push(message) });
  assert.equal(reconnect[0].phase, 'tournament-results');
  assert.notEqual(arena.inviteCode, room.code);
  arena.join({ id: 'new', send() {} }, arena.inviteCode, 'Next');
  assert.equal(current().code, arena.inviteCode);
  assert.equal(current().phase, 'tournament-ready');
  assert.equal(current().players.length, 1);
});
