// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { say, pass, setup } from './app.js';
import { systemPrompt, formatMessage } from '../lib/prompts.js';

test('a message for everybody wakes only the members the chooser picks', async (t) => {
  const asked = [];
  const c = await setup(t, (name) => say(`${name} danışır`), { speakers: (options) => { asked.push(options); return /paused/.test(options.prompt) ? [] : ['Tural', 'Aysel']; } });
  // In parallel with two rounds all three have news afterwards, so the follow-up round is chosen too.
  await c.api('PATCH', `/api/topics/${c.id}`, { turns: 'parallel', depth: 'normal' });
  asked.length = 0;
  delete c.store.get(c.id).topic.usage;
  await c.send('Büdcə necə olsun?');
  assert.deepEqual([...c.log].sort(), ['Aysel:open', 'Tural:open']);
  assert.equal(asked.length, 2, 'once for the message, once to see whether anybody adds something');
  assert.equal(asked[0].model, 'haiku');
  for (const name of ['Aysel', 'Tural', 'Nigar']) assert.match(asked[0].prompt, new RegExp(`^- ${name}: `, 'm'));
  assert.match(asked[0].prompt, /latest message is for the whole room/);
  assert.match(asked[1].prompt, /The discussion has paused/);
  assert.equal(c.store.get(c.id).topic.usage.by.council.calls, 2);
});

test('nobody is chosen for a follow-up round, and the room setting, @all, @name and small rooms skip the chooser', async (t) => {
  let calls = 0;
  const c = await setup(t, (name) => say(`${name} danışır`), { speakers: (options) => { calls++; return /paused/.test(options.prompt) ? [] : ['Aysel', 'Nigar']; } });
  await c.send('Fikirləriniz?');
  assert.deepEqual([...c.log].sort(), ['Aysel:open', 'Nigar:open']);
  assert.equal(calls, 2);

  c.log.length = 0;
  await c.send('@all hamı');
  await c.send('@Tural sən');
  assert.equal(calls, 2, 'addressed messages need no choice');

  await c.api('PATCH', `/api/topics/${c.id}`, { speakers: 'all' });
  c.log.length = 0;
  await c.send('Yenə fikir');
  assert.deepEqual(c.log.filter((l) => l.endsWith(':open')).length, 3);
  assert.equal(calls, 2, 'the setting "everybody" never asks the chooser');

  const two = await c.open({ title: 'İki', agentIds: [c.agentId('Aysel'), c.agentId('Tural')] });
  await c.send('Salam', {}, two);
  assert.equal(calls, 2, 'two members are not worth a choice');
});

test('when the chooser fails, everybody gets the floor as before', async (t) => {
  const c = await setup(t, () => pass, { speakers: () => { throw new Error('down'); } });
  await c.send('Nə deyirsiniz?');
  assert.deepEqual([...c.log].sort(), ['Aysel:open', 'Nigar:open', 'Tural:open']);
});

test('a long conversation is read as a summary plus the latest messages', async (t) => {
  const prompts = {};
  const summaries = [];
  const c = await setup(t, (name, prompt) => { prompts[name] = prompt; return pass; }, {
    speakers: () => ['Aysel'],
    summary: (options) => { summaries.push(options.prompt); return `Xülasə ${summaries.length}`; },
  });
  const { messages, topic } = c.store.get(c.id);
  for (let i = 1; i <= 50; i++) c.store.addMessage(c.id, { author: i % 2 ? 'user' : c.agentId('Tural'), text: `Mesaj ${i}` });
  topic.members.find((m) => m.agentId === c.agentId('Nigar')).since = 40;
  await c.send('@Aysel @Nigar son vəziyyət?');
  assert.equal(summaries.length, 1);
  assert.match(summaries[0], /Messages to add:[^]*#1 [^]*Mesaj 1[^]*#21 [^]*Mesaj 21/);
  assert.doesNotMatch(summaries[0], /Mesaj 22\b/, 'the latest 30 messages are not summarised');
  assert.deepEqual(topic.digest, { upTo: 21, text: 'Xülasə 1' });
  assert.match(prompts.Aysel, /Minutes of the earlier conversation, up to message #21[^]*Xülasə 1/);
  assert.doesNotMatch(prompts.Aysel, /Mesaj 21\b/);
  assert.match(prompts.Aysel, /Mesaj 22\b/);
  assert.doesNotMatch(prompts.Nigar, /Minutes/, 'a member who cannot see the history gets no summary of it');

  // Older messages are read in full until there are enough of them for a new summary.
  for (let i = 51; i <= 60; i++) c.store.addMessage(c.id, { author: 'user', text: `Mesaj ${i}` });
  await c.send('@Aysel indi?');
  assert.equal(summaries.length, 1);
  assert.match(prompts.Aysel, /Mesaj 22\b/);
  for (let i = 61; i <= 70; i++) c.store.addMessage(c.id, { author: 'user', text: `Mesaj ${i}` });
  await c.send('@Aysel bəs indi?');
  assert.equal(summaries.length, 2);
  assert.match(summaries[1], /minutes so far, up to message #21:\nXülasə 1/);
  assert.equal(messages.length > 70, true);

  await c.api('POST', `/api/topics/${c.id}/reset`);
  assert.equal(c.store.get(c.id).topic.digest, undefined);
});

test('the boss chooses how many of the latest messages are read in full', async (t) => {
  const prompts = {};
  const summaries = [];
  const c = await setup(t, (name, prompt) => { prompts[name] = prompt; return pass; }, {
    speakers: () => ['Aysel'],
    summary: (options) => { summaries.push(options.prompt); return `Xülasə ${summaries.length}`; },
  });
  const { topic } = c.store.get(c.id);
  for (let i = 1; i <= 60; i++) c.store.addMessage(c.id, { author: 'user', text: `Mesaj ${i}` });

  await c.api('PATCH', `/api/topics/${c.id}`, { recent: 10 });
  assert.equal(topic.recent, 10);
  await c.send('@Aysel qısa oxu');
  assert.equal(summaries.length, 1);
  assert.match(summaries[0], /Mesaj 50\b/, 'everything before the latest ten goes into the minutes');
  assert.match(prompts.Aysel, /Minutes of the earlier conversation/);
  assert.doesNotMatch(prompts.Aysel, /Mesaj 50\b/);
  assert.match(prompts.Aysel, /Mesaj 55\b/);

  // A bigger window shows older messages again in full, next to the minutes.
  await c.api('PATCH', `/api/topics/${c.id}`, { recent: 80 });
  await c.send('@Aysel hamısını oxu');
  assert.match(prompts.Aysel, /Mesaj 1\b/);
  assert.match(prompts.Aysel, /Mesaj 30\b/);

  // A number of one's own, and the whole history without minutes.
  for (const bad of [0, 501, 2.5, '40', 'some']) {
    await c.api('PATCH', `/api/topics/${c.id}`, { recent: bad });
    assert.equal(topic.recent, 80, `${bad} is refused`);
  }
  await c.api('PATCH', `/api/topics/${c.id}`, { recent: 25 });
  assert.equal(topic.recent, 25);
  await c.send('@Aysel 25 oxu');
  assert.match(prompts.Aysel, /Minutes of the earlier conversation/);
  assert.doesNotMatch(prompts.Aysel, /Mesaj 30\b/);
  assert.match(prompts.Aysel, /Mesaj 45\b/);

  await c.api('PATCH', `/api/topics/${c.id}`, { recent: 'all' });
  assert.equal(topic.recent, 'all');
  const before = summaries.length;
  await c.send('@Aysel hamısı');
  assert.equal(summaries.length, before, 'nothing is summarised');
  assert.doesNotMatch(prompts.Aysel, /Minutes/);
  assert.match(prompts.Aysel, /Mesaj 1\b[^]*Mesaj 60\b/);
});

test('what every call spends is kept by topic, member and message', async (t) => {
  const c = await setup(t, (name) => (name === 'Aysel' ? say('Cavab') : pass));
  // The opening of the test room spent something already.
  delete c.store.get(c.id).topic.usage;
  await c.send('@Aysel @Tural salam');
  const { usage } = c.store.get(c.id).topic;
  assert.deepEqual(usage.by[c.agentId('Aysel')], { input: 100, cached: 40, output: 10, calls: 1 });
  assert.deepEqual(usage.by[c.agentId('Tural')], { input: 100, cached: 40, output: 10, calls: 1 }, 'a silent member costs too');
  assert.equal(usage.calls, Object.values(usage.by).reduce((n, v) => n + v.calls, 0));
  assert.deepEqual(c.messages().at(-1).usage, { input: 100, cached: 40, output: 10 });
  assert.equal(c.book.get(c.agentId('Aysel')).usage.calls >= 1, true);
  await c.api('POST', `/api/topics/${c.id}/reset`);
  assert.equal(c.store.get(c.id).topic.usage.calls, usage.calls, 'a reset does not hide what was spent');
});

test('long skills are described, short ones are given in full', (t) => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'council-skills-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [slug, body] of [['short', 'Qısa qayda.'], ['long', `${'Uzun mətn. '.repeat(500)}SON`]]) {
    fs.mkdirSync(path.join(dir, slug));
    fs.writeFileSync(path.join(dir, slug, 'SKILL.md'), `---\nname: ${slug}\ndescription: ${slug} skill üçün təsvir\n---\n${body}`);
  }
  const library = { has: () => true, path: (s) => path.join(dir, s), read: (s) => fs.readFileSync(path.join(dir, s, 'SKILL.md'), 'utf8'), info: (s) => ({ description: `${s} skill üçün təsvir` }) };
  const prompt = systemPrompt({ name: 'Aysel', label: 'X', skills: ['short', 'long'], mcp: [], temper: 'pragmatic', provider: 'claude' }, [], library);
  assert.match(prompt, /Qısa qayda\./);
  assert.match(prompt, /<skill name="long" file="[^"]+long\/SKILL\.md" size="\dk characters">\nlong skill üçün təsvir\n<\/skill>/);
  assert.doesNotMatch(prompt, /SON/);
  assert.match(prompt, /open its SKILL\.md with Read first/);
});

test('long lists of changed files and commands are shortened for reading, history.txt keeps them all', () => {
  const message = { id: 7, at: '2026-12-10T10:00:00Z', author: 'a', to: [], replyTo: null, text: 'Etdim', attachments: [], reactions: {},
    work: { changes: Array.from({ length: 40 }, (_, i) => ({ path: `src/f${i}.js`, kind: 'edited', added: 1, removed: 0 })), commands: Array.from({ length: 20 }, (_, i) => ({ command: `npm run step${i}`, code: 0 })), more: 3 } };
  const people = new Map([['a', 'Aysel']]);
  const full = formatMessage(message, people);
  assert.match(full, /src\/f39\.js/);
  assert.match(full, /and 3 more/);
  assert.match(full, /npm run step0 /);
  const short = formatMessage(message, people, 'files', { files: 5, commands: 3 });
  assert.match(short, /src\/f4\.js \(\+1 -0\) and 38 more/);
  assert.doesNotMatch(short, /src\/f5\.js/);
  assert.match(short, /commands run, the last 3 of 20: npm run step17 /);
  assert.doesNotMatch(short, /step16/);
});
