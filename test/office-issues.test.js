import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Arena } from '../server/game-server.js';
import { TournamentStore } from '../server/tournament.js';
import { createScorePublisher, publishScore, scoreIssue } from '../server/office-issues.js';

const issueUrl = 'https://github.com/khanitnanj/hackathon-game/issues/42';

test('two successive office tournaments export once each without publishing player details', async t => {
  const results = await mkdtemp(join(tmpdir(), 'aim-office-scores-'));
  t.after(() => rm(results, { recursive: true, force: true }));
  const issues = [], jobs = [];
  const send = createScorePublisher(results, async issue => { issues.push(issue); return issueUrl; });
  let now = Date.UTC(2026, 11, 19, 23);
  const arena = new Arena({
    singleTournament: true, now: () => now, tournamentStore: new TournamentStore(results),
    onTournamentComplete: (code, id) => jobs.push(send(code, id)),
  });
  const step = at => { now = at; arena.tick(); };
  for (let game = 0; game < 2; game++) {
    const code = arena.inviteCode, room = arena.rooms.get(code);
    assert.equal(room.players.length, 0);
    const peers = Array.from({ length: 4 }, (_, i) => ({ id: 'secret-' + game + '-' + i, send() {} }));
    peers.forEach((p, i) => arena.join(p, code, i ? 'Team ' + i : 'ทีมหมี | @user'));
    for (const mode of ['ducks', 'peek', 'memory', 'brawl']) {
      assert.equal(room.mode, mode);
      assert.equal(jobs.length, game);
      for (const p of peers) arena.tournamentReady(p, { attempt: room.tournament.attempt, ready: true, name: 'Private Player' });
      step(room.startsAt);
      if (mode === 'ducks') {
        for (let i = 0; i < 30 && room.phase === 'playing'; i++) step(room.arcade.stageEndsAt);
      } else {
        if (mode === 'brawl' && !game) arena.claim(room, room.players[0], room.targets[0]);
        step(now + 90_000);
      }
    }
    await jobs[game];
    assert.equal(room.phase, 'tournament-results');
    assert.notEqual(arena.inviteCode, code);
    assert.equal(arena.findRoom(code), null);
    arena.broadcast(room);
    peers.forEach(p => arena.leave(p));
    assert.equal(jobs.length, game + 1);
    assert.equal(issues.length, jobs.length);
    assert.equal((await readFile(join(results, '.github', code + '-' + room.tournament.id + '.url'), 'utf8')).trim(), issueUrl);
    const { title, body } = issues[game];
    assert.ok(title.includes(code) && title.includes('20 ธ.ค. 2026'));
    assert.match(body, game ? /ชนะร่วมกัน/ : /ชนะด้วย 5\.00/);
    assert.match(body, /ทีมหมี &#124; &#64;user/);
    assert.doesNotMatch(body, /Private Player|secret-|token|teamId|playerName/);
    const data = JSON.parse(body.split('~~~json\n')[1].split('\n~~~')[0]);
    assert.equal(data.teams[0].team, 'ทีมหมี | @user');
    assert.deepEqual(data.teams[0].net, [0, 0, 0, game ? 0 : 5]);
    assert.equal(data.status, 'completed');
    assert.throws(() => scoreIssue(code, { status: 'in-progress' }));
  }
});

test('GitHub publication uses JSON stdin and reuses a previously created issue on retry', async () => {
  const issue = { title: 'ผล Tournament', body: 'score data' };
  let posts = 0;
  const run = async (args, input) => {
    if (!input) return posts ? issue.title + '\t' + issueUrl : '';
    assert.ok(args.includes('POST') && args.includes('--input'));
    assert.deepEqual(JSON.parse(input), issue);
    posts++;
    return issueUrl;
  };
  assert.equal(await publishScore(issue, run), issueUrl);
  assert.equal(await publishScore(issue, run), issueUrl);
  assert.equal(posts, 1);
});
