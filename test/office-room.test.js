import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { startOfficeRoom } from '../server/office-room.js';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aim-office-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<script src="/assets/game-1.js"></script><link href="/assets/game-2.css">');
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
