import assert from 'node:assert/strict';
import test from 'node:test';
import { createObserverBatch, OBSERVER_INTERVAL_MS } from '../server/observer-batch.js';
import { restoreBrawlTargets } from '../shared/brawl-sync.js';
import { createPlayback } from '../src/observer-playback.js';

const state = (...ids) => ({
  type: 'state', mode: 'brawl', code: 'A1234', phase: 'playing', startsAt: 1, brawlSpeed: 1,
  targets: ids.map(id => ({ id })),
});

test('the screen batches shots, coalesces scores and preserves phase changes', () => {
  assert.equal(OBSERVER_INTERVAL_MS, 100);
  const queue = createObserverBatch(false);
  const shot = { type: 'shot', player: 'a' }, hit = { type: 'hit', player: 'a' };
  queue.add(shot);
  queue.add(state(1, 2));
  queue.add(hit);
  queue.add(state(1));
  const podium = { ...state(), phase: 'tournament-results' };
  queue.add(podium);
  const batch = queue.flush(100);
  assert.equal(batch.now, 100);
  assert.deepEqual(batch.messages, [shot, state(1), hit, podium]);
  assert.equal(queue.flush(200), undefined);
});

test('slow screens resume from their last delivered target set and still receive the podium', () => {
  const queue = createObserverBatch(true);
  queue.add(state(1, 2));
  const [first] = queue.flush(100).messages;
  queue.add(state(2, 3));
  assert.equal(queue.flush(200, true), undefined);
  queue.add(state(2, 3, 4));
  queue.add(state(3, 4));
  const [next] = queue.flush(300).messages;
  assert.deepEqual(restoreBrawlTargets(next, first), state(3, 4).targets);
  const podium = { ...state(), phase: 'tournament-results' };
  queue.add(podium);
  assert.equal(queue.flush(400, true), undefined);
  assert.deepEqual(queue.flush(500).messages, [podium]);
});

test('display clock delays every event five seconds and smooths uneven arrivals', () => {
  const playback = createPlayback(), shown = [];
  const draw = at => playback.frame(at, (message, now) => shown.push([message, now]));
  playback.push({ now: 80000, messages: ['start'] }, 1000);
  playback.push({ now: 80100, messages: ['shot', 'hit', 'score'] }, 1420);
  playback.push({ now: 80300, messages: ['results'] }, 1421);
  assert.equal(playback.remaining(3500), 2500);
  draw(5900);
  assert.deepEqual(shown, []);
  draw(6000);
  assert.deepEqual(shown, [['start', 80000]]);
  draw(6100);
  assert.deepEqual(shown.slice(1), [['shot', 80100], ['hit', 80100], ['score', 80100]]);
  draw(6300);
  assert.deepEqual(shown.at(-1), ['results', 80300]);
});

test('30 fps display pacing is independent of monitor refresh rate and queue size is bounded', () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    const playback = createPlayback();
    let frames = 0;
    for (let i = 0; i < hz * 10; i++) if (playback.frame(i * 1000 / hz)) frames++;
    assert.equal(frames, 300);
  }
  const playback = createPlayback();
  for (let i = 0; i < 80; i++) assert.ok(playback.push({ now: i * 100, messages: [] }, i * 100));
  assert.equal(playback.push({ now: 8000, messages: [] }, 8000), false);
});
