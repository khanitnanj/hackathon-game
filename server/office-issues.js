import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOURNAMENT_MODES } from '../shared/tournament.js';

const repository = 'khanitnanj/hackathon-game';
const date = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' });
const modes = 'Retro Duck Hunt | Peek & Decoy | Shuffle & Shoot | Balloon Brawl';
const points = n => n.toFixed(2);
// Team names are player input. Keep punctuation literal in Markdown tables,
// including pipes, mentions and references to other GitHub issues.
const literal = name => name.replace(/[^\p{L}\p{N}\p{M} ]/gu, ch => '&#' + ch.codePointAt(0) + ';');

export function scoreIssue(code, result) {
  if (result.status !== 'completed' || result.teams.length !== 4 || result.stages.length !== TOURNAMENT_MODES.length ||
      result.stages.some((stage, i) => stage.mode !== TOURNAMENT_MODES[i])) throw new Error('Incomplete tournament');
  const teams = result.teams.map(({ teamName, teamId, total, rank }) => {
    const stages = result.stages.map(s => s.teams.find(row => row.teamId === teamId));
    const net = stages.map(s => s.net);
    if (net.reduce((sum, n) => sum + Math.round(n * 100), 0) !== Math.round(total * 100)) throw new Error('Score mismatch');
    return { team: teamName, total, net, raw: stages.map(s => s.rawScore), deducted: stages.map(s => s.deducted), rank };
  });
  const data = {
    room: code, status: result.status, startedAt: new Date(result.startedAt).toISOString(),
    lastCompletedAt: new Date(result.endedAt).toISOString(), stageOrder: TOURNAMENT_MODES, excluded: [], teams,
  };
  const winners = teams.filter(t => t.rank === 1);
  const headline = winners.length === 1
    ? '**ทีม ' + literal(teams[0].team) + ' ชนะด้วย ' + points(teams[0].total) + ' คะแนน** นำอันดับ 2 อยู่ ' + points(teams[0].total - teams[1].total) + ' คะแนน'
    : '**ทีม ' + winners.map(t => literal(t.team)).join(' และ ') + ' ชนะร่วมกันด้วย ' + points(teams[0].total) + ' คะแนน**';
  const title = 'ผล AIM PARTY Tournament ห้อง ' + code + ' · ' + date.format(result.endedAt) + ' · จบครบ 4/4 ด่าน';
  const body = [
    headline, '', '## คะแนน Tournament สุทธิ', '',
    '| อันดับ | ทีม | ' + modes + ' | รวม |',
    '| ---: | :--- | ---: | ---: | ---: | ---: | ---: |',
    ...teams.map(t => '| ' + t.rank + ' | ' + literal(t.team) + ' | ' + t.net.map(points).join(' | ') + ' | **' + points(t.total) + '** |'),
    '', 'คะแนนรวมเป็นผลบวกของคะแนนสุทธิรายด่าน หลังหักบทลงโทษตาม[กติกา Tournament](https://github.com/' + repository + '/blob/main/artifacts/tournament-plan.md#คะแนน)',
    '', '<details>', '<summary>คะแนนดิบรายด่าน</summary>', '',
    '| ทีม | ' + modes + ' |', '| :--- | ---: | ---: | ---: | ---: |',
    ...teams.map(t => '| ' + literal(t.team) + ' | ' + t.raw.join(' | ') + ' |'),
    '', '</details>', '', '<details>', '<summary>ข้อมูลคะแนนสำหรับนำไปใช้ต่อ (JSON)</summary>', '',
    'ข้อมูลเรียงตาม stageOrder โดย net คือคะแนนสุทธิ raw คือคะแนนดิบ และ deducted คือคะแนน Tournament ที่หักจริงในแต่ละด่าน',
    '', '~~~json', JSON.stringify(data, null, 2), '~~~', '', '</details>',
  ].join('\n');
  return { title, body };
}

// No shell or credentials in the browser. Only the score summary goes to gh.
function gh(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, { windowsHide: true, timeout: 30_000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
      (err, stdout) => err ? reject(err) : resolve(stdout.trim()));
    child.stdin.on('error', reject);
    child.stdin.end(input);
  });
}

export async function publishScore(issue, run = gh) {
  // Recheck before retrying a POST whose response may have been lost.
  const endpoint = 'repos/' + repository + '/issues';
  const recent = await run(['api', endpoint + '?state=all&per_page=100', '--jq', '.[] | [.title,.html_url] | @tsv']);
  const match = recent.split(/\r?\n/).find(line => line.startsWith(issue.title + '\t'));
  if (match) return match.split('\t')[1];
  return run(['api', endpoint, '--method', 'POST', '--input', '-', '--jq', '.html_url'], JSON.stringify(issue));
}

// Only explicitly queued completions are eligible, never historical checkpoints.
export function createScorePublisher(results, publish = publishScore) {
  const dir = join(results, '.github');
  mkdirSync(dir, { recursive: true });
  const inFlight = new Set();
  async function processResult(code, id) {
    if (inFlight.has(id)) return;
    inFlight.add(id);
    const pending = join(dir, code + '-' + id + '.pending');
    try {
      writeFileSync(pending, '');
      const result = JSON.parse(readFileSync(join(results, id + '.json'), 'utf8'));
      if (result.tournamentId !== id) throw new Error('Unexpected tournament');
      const url = await publish(scoreIssue(code, result));
      if (!url.startsWith('https://github.com/' + repository + '/issues/')) throw new Error('Missing issue URL');
      writeFileSync(pending, url + '\n');
      renameSync(pending, join(dir, code + '-' + id + '.url'));
      console.log('บันทึกคะแนนห้อง', code, url);
    } catch (err) {
      console.error('ลงผลห้อง', code, 'ไม่ได้ จะลองใหม่ใน 1 นาที', err.message);
      setTimeout(() => processResult(code, id), 60_000).unref();
    } finally {
      inFlight.delete(id);
    }
  }
  for (const file of readdirSync(dir)) {
    const match = /^([A-Z2-9]{5})-([a-f0-9-]{36})\.pending$/.exec(file);
    if (match) processResult(match[1], match[2]);
  }
  return processResult;
}
