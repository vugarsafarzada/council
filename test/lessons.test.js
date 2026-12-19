// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { say, pass, setup } from './app.js';

/** Calls the council tool the way a CLI does. */
const learn = async (options, args) => {
  const res = await fetch(options.mcpUrl, { method: 'POST', headers: { accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'remember_lesson', arguments: args } }) });
  const { result } = await res.json();
  return { error: Boolean(result.isError), text: result.content[0].text };
};
const logOf = (c, name) => fs.readFileSync(path.join(c.dir, 'data', 'agents', c.agentId(name), 'LEARNING_LOGS.md'), 'utf8');

test('feedback of the boss is written to the log of the agent and reaches it in another topic', async (t) => {
  const results = [];
  const systems = [];
  const c = await setup(t, async (name, prompt, options) => {
    if (name !== 'Aysel') return pass;
    systems.push(options.system);
    if (/çox uzundur/.test(prompt)) {
      const boss = [...prompt.matchAll(/#(\d+) \[[^\]]+\] Vugar/g)].at(-1)[1];
      results.push(await learn(options, { lesson: 'Cavabı \u2014 qısa yaz, əvvəl nəticəni de.', kind: 'dislike', scope: 'self', message: Number(boss) }));
      results.push(await learn(options, { lesson: 'Cavabı - qısa yaz, əvvəl nəticəni de!', kind: 'dislike', scope: 'self', message: Number(boss) }));
    }
    return say('Başa düşdüm');
  });
  await c.send('@Aysel plan yaz');
  await c.send('@Aysel bu çox uzundur, bəyənmədim');
  assert.deepEqual(results.map((r) => r.error), [false, false]);
  assert.match(results[0].text, /Saved in your learning log/);
  assert.match(results[1].text, /already in the log/, 'the same lesson is not written twice');
  const log = logOf(c, 'Aysel');
  assert.match(log, /^# Learning log of Aysel/);
  const lines = log.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^- \d{4}-\d\d-\d\d \d\d:\d\d \| Test \| dislike \| Vugar #3 in [0-9a-f]{8} \| Cavabı, qısa yaz, əvvəl nəticəni de\.$/);
  assert.deepEqual(c.messages().filter((m) => m.note?.key === 'learned').map((m) => m.note.params.name), ['Aysel']);

  // Another topic: the lesson is part of the instructions, and other members do not get it.
  const other = await c.open({ title: 'Başqa', agentIds: [c.agentId('Aysel'), c.agentId('Tural')] });
  await c.send('@Aysel @Tural salam', {}, other);
  assert.match(systems.at(-1), /Your own lessons:\n- \[[^\]]*dislike, in "Test"\] Cavabı, qısa yaz, əvvəl nəticəni de\./);
  assert.ok(!fs.existsSync(path.join(c.dir, 'data', 'agents', c.agentId('Tural'), 'LEARNING_LOGS.md')));
});

test('praise counts, a reaction of the boss counts, and lessons for everyone go to the general log', async (t) => {
  const results = [];
  const prompts = {};
  const c = await setup(t, async (name, prompt, options) => {
    prompts[name] = options.system;
    // The whole conversation is in the prompt, so only the newest message of the boss decides.
    const latest = [...prompt.matchAll(/\] Vugar[^\n]*\n\s+([^\n]*)/g)].at(-1)?.[1] ?? '';
    if (name === 'Aysel' && /əla/.test(latest)) results.push(await learn(options, { lesson: 'Cədvəllə müqayisə etməyi davam etdir.', kind: 'like', scope: 'self', message: 2 }));
    if (name === 'Aysel' && /hamınız/.test(latest)) results.push(await learn(options, { lesson: 'Hər təklifin qiymətini de.', kind: 'preference', scope: 'everyone', message: 6 }));
    return say('Cədvəl');
  });
  await c.send('@Aysel müqayisə et');
  await c.api('POST', `/api/topics/${c.id}/reactions`, { messageId: 2, reaction: 'agree' });
  await c.send('@Aysel əla oldu');
  await c.send('@Aysel hamınız qiyməti deyin');
  assert.deepEqual(results.map((r) => r.error), [false, false]);
  const general = fs.readFileSync(path.join(c.dir, 'data', 'GENERAL_LEARNING_LOGS.md'), 'utf8');
  assert.match(general, /\| preference \| Vugar #6 in [0-9a-f]{8} \| Hər təklifin qiymətini de\./);
  assert.match(logOf(c, 'Aysel'), /\| like \| Vugar #2 in /);
  await c.send('@Tural salam');
  assert.match(prompts.Tural, /Lessons for all members:\n- .*Hər təklifin qiymətini de\./);
  assert.doesNotMatch(prompts.Tural, /Cədvəllə müqayisə/);
  assert.equal(c.messages().filter((m) => m.note?.key === 'learned_all').length, 1);
});

test('a mistake the agent noticed itself waits for the boss', async (t) => {
  const results = [];
  const c = await setup(t, async (name, prompt, options) => {
    if (name !== 'Aysel') return pass;
    results.push(await learn(options, { lesson: 'Rəqəmləri göndərməzdən əvvəl yenidən topla.', kind: 'mistake', scope: 'self', message: 0 }));
    results.push(await learn(options, { lesson: 'Tural-ın mesajından dərs.', kind: 'mistake', scope: 'self', message: 99 }));
    return say('Düzəltdim');
  });
  await c.send('@Aysel hesabla');
  assert.match(results[0].text, /decides whether this lesson is kept/);
  assert.equal(results[1].error, true, 'a message that is not from the boss is no source');
  const [request] = c.store.get(c.id).topic.lessonRequests;
  assert.equal(request.text, 'Rəqəmləri göndərməzdən əvvəl yenidən topla.');
  assert.ok(!fs.existsSync(path.join(c.dir, 'data', 'agents', c.agentId('Aysel'), 'LEARNING_LOGS.md')), 'nothing is written before the boss agrees');

  await c.api('POST', `/api/topics/${c.id}/lessons/${request.id}`, { save: true, text: 'Rəqəmləri göndərməzdən əvvəl iki dəfə yoxla.' });
  assert.match(logOf(c, 'Aysel'), /\| mistake \| self, agreed by Vugar, #1 in [0-9a-f]{8} \| Rəqəmləri göndərməzdən əvvəl iki dəfə yoxla\./);
  assert.deepEqual(c.store.get(c.id).topic.lessonRequests, []);
  assert.equal((await c.api('POST', `/api/topics/${c.id}/lessons/${request.id}`, { save: true })).error.code, 'lesson_missing');

  await c.send('@Aysel yenə');
  const next = c.store.get(c.id).topic.lessonRequests[0];
  await c.api('POST', `/api/topics/${c.id}/lessons/${next.id}`, { save: false });
  assert.equal(logOf(c, 'Aysel').split('\n').filter((l) => l.startsWith('- ')).length, 1, 'a dropped proposal is not written');
});

test('the boss reads, adds and deletes lessons, and a rewind forgets what it taught', async (t) => {
  const c = await setup(t, async (name, prompt, options) => {
    if (name === 'Aysel' && /pis/.test(prompt)) await learn(options, { lesson: 'Rəngləri az işlət.', kind: 'dislike', scope: 'self', message: Number([...prompt.matchAll(/#(\d+) \[[^\]]+\] Vugar/g)].at(-1)[1]) });
    return name === 'Aysel' ? say('Oldu') : pass;
  });
  const id = c.agentId('Aysel');
  const added = await c.api('POST', '/api/lessons', { agentId: id, text: 'Hər cavabda bir sual ver.', kind: 'preference' });
  assert.equal(added.lesson.source, 'Vugar, by hand');
  assert.equal((await c.api('POST', '/api/lessons', { agentId: id, text: 'Hər cavabda bir sual ver.' })).error.code, 'lesson_exists');
  await c.api('POST', '/api/lessons', { text: 'Siz deyə müraciət edin.' });
  assert.equal((await c.api('GET', '/api/lessons')).lessons.length, 1);

  const bad = await c.send('@Aysel bu dizayn pis oldu');
  assert.equal((await c.api('GET', `/api/lessons?agent=${id}`)).lessons.length, 2);
  await c.api('POST', `/api/topics/${c.id}/rewind`, { messageId: bad.message.id });
  const left = (await c.api('GET', `/api/lessons?agent=${id}`)).lessons;
  assert.deepEqual(left.map((l) => l.text), ['Hər cavabda bir sual ver.'], 'the lesson of the rewound message goes, the one written by hand stays');

  assert.equal((await c.api('DELETE', `/api/lessons/${left[0].id}?agent=${id}`)).status, 200);
  assert.deepEqual((await c.api('GET', `/api/lessons?agent=${id}`)).lessons, []);
  assert.equal((await c.api('DELETE', `/api/lessons/${left[0].id}?agent=${id}`)).error.code, 'lesson_missing');
  // The file stays readable for people.
  assert.match(fs.readFileSync(path.join(c.dir, 'data', 'GENERAL_LEARNING_LOGS.md'), 'utf8'), /^# General learning log/);
});

test('one turn can keep at most three lessons', async (t) => {
  const results = [];
  const c = await setup(t, async (name, prompt, options) => {
    if (name !== 'Aysel') return pass;
    for (let i = 1; i <= 4; i++) results.push(await learn(options, { lesson: `Dərs nömrəsi ${i} burada.`, kind: 'preference', scope: 'self', message: 1 }));
    return say('ok');
  });
  await c.send('@Aysel dörd şey');
  assert.deepEqual(results.map((r) => r.error), [false, false, false, true]);
});

test('a lesson is changed only when the boss says so, the old one goes, and lessons show their id', async (t) => {
  const results = [];
  let system = '';
  const c = await setup(t, async (name, prompt, options) => {
    if (name !== 'Aysel') return pass;
    system = options.system;
    const latest = [...prompt.matchAll(/#(\d+) \[[^\]]+\] Vugar[^\n]*\n\s+([^\n]*)/g)].at(-1);
    const old = system.match(/- \[id ([0-9a-f]{10}),[^\]]*\] Hər cavabda bir sual ver\./)?.[1];
    if (/dəyiş/.test(latest[2])) {
      results.push(await learn(options, { lesson: 'Sualları sonda bir yerdə ver.', kind: 'preference', scope: 'self', message: 0, replaces: old }));
      results.push(await learn(options, { lesson: 'Sualları sonda bir yerdə ver.', kind: 'preference', scope: 'self', message: Number(latest[1]), replaces: 'abcdef0123' }));
      results.push(await learn(options, { lesson: 'Sualları sonda bir yerdə ver.', kind: 'preference', scope: 'self', message: Number(latest[1]), replaces: old }));
    }
    return say('Oldu');
  });
  const id = c.agentId('Aysel');
  await c.api('POST', '/api/lessons', { agentId: id, text: 'Hər cavabda bir sual ver.', kind: 'preference' });
  await c.send('@Aysel salam');
  assert.match(system, /Your own lessons:\n- \[id [0-9a-f]{10}, [^\]]*\] Hər cavabda bir sual ver\./);
  assert.match(system, /contradicts one of them, do not record it/);
  assert.match(system, /These are binding rules/);

  await c.send('@Aysel o qaydanı dəyiş');
  assert.deepEqual(results.map((r) => r.error), [true, true, false]);
  assert.match(results[0].text, /only when Vugar told you/, 'the agent cannot change a lesson on its own');
  assert.match(results[1].text, /no lesson with id/);
  assert.match(results[2].text, /The old lesson "Hər cavabda bir sual ver\." is gone/);
  assert.deepEqual((await c.api('GET', `/api/lessons?agent=${id}`)).lessons.map((l) => l.text), ['Sualları sonda bir yerdə ver.']);
});
