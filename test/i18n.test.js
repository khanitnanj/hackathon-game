import assert from 'node:assert/strict';
import { test } from 'node:test';
import { language, languagePicker, serverMessage, setLanguage, t } from '../src/i18n.js';
import { messages } from '../src/messages.js';
import { readyMarkup, tournamentRules } from '../src/tournament-ui.js';

test('both languages provide the same dynamic values', () => {
  const fields = text => (text.match(/\{\d+\}/g) || []).sort();
  for (const [key, [en, th]] of Object.entries(messages)) {
    assert.ok(en.trim() && th.trim(), key);
    assert.doesNotMatch(en, /[ก-๙]/u, key);
    assert.deepEqual(fields(en), fields(th), key);
  }
});

test('new browsers start in English and remember an explicit Thai selection', async ctx => {
  const storage = new Map();
  globalThis.window = { localStorage: {
    getItem: key => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
  } };
  ctx.after(() => { delete globalThis.window; setLanguage('en'); });
  assert.equal(language, 'en');
  assert.match(languagePicker(), /data-language="en" aria-pressed="true"/);
  setLanguage('th');
  setLanguage('unsupported');
  assert.equal(storage.get('aim-party-language'), 'th');
  const reload = await import('../src/i18n.js?reload');
  assert.equal(reload.language, 'th');
  assert.equal(reload.t('teamName'), 'ชื่อทีม');
  reload.setLanguage('en');
  assert.equal(storage.get('aim-party-language'), 'en');
});

test('blocked storage still allows switching within the current tab', async ctx => {
  globalThis.window = { get localStorage() { throw new Error('blocked'); } };
  ctx.after(() => { delete globalThis.window; });
  const tab = await import('../src/i18n.js?blocked');
  assert.equal(tab.language, 'en');
  tab.setLanguage('th');
  assert.equal(tab.t('ready'), 'พร้อม');
});

test('ready screen, rules and server errors follow the player language without changing names', ctx => {
  ctx.after(() => setLanguage('en'));
  const state = {
    players: [{ id: 'a', name: 'ทีม <A>' }],
    mode: 'peek', code: 'ABC23', tournament: { stageIndex: 1 },
  };
  const render = () => readyMarkup(state, 'a', { peek: { name: 'Peek & Decoy' } });
  const english = render();
  assert.match(english, /Stage 2 \/ 4/);
  assert.match(english, /value="ทีม &lt;A&gt;"/);
  assert.match(tournamentRules.peek, /Bandit/);
  assert.equal(serverMessage('ครบ 4 คนแล้ว ห้องนี้เต็ม'), 'All four seats are taken.');
  assert.equal(serverMessage('ทีม <A>'), 'ทีม <A>');
  setLanguage('th');
  const thai = render();
  assert.match(thai, /ด่าน 2 \/ 4/);
  assert.match(thai, /value="ทีม &lt;A&gt;"/);
  assert.match(thai, /data-language="th" aria-pressed="true"/);
  assert.match(tournamentRules.peek, /ยิงโจร/);
  assert.equal(serverMessage('ครบ 4 คนแล้ว ห้องนี้เต็ม'), 'ครบ 4 คนแล้ว ห้องนี้เต็ม');
});
