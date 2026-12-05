// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import { wait, say, pass, setup } from './app.js';
import { CodedError } from '../lib/config.js';
import { createApp } from '../server.js';
import { GOAL_STEPS } from '../lib/goal.js';

const step = (member, task) => ({ member, task });
const goalOf = (c) => c.store.get(c.id).topic.goal;
const setGoal = async (c, text = 'Plan hazır olsun') => { const r = await c.api('POST', `/api/topics/${c.id}/messages`, { text, goal: true }); await c.idle(); return r; };

/** Answers of the facilitator in order. The last one repeats. */
const script = (...answers) => { const asked = []; const judge = async (options) => { asked.push(options); return answers[Math.min(asked.length, answers.length) - 1]; }; return { judge, asked }; };

test('members are kept going until the goal is reached, without the boss', async (t) => {
  const { judge, asked } = script({ action: 'continue', steps: [step('Aysel', 'Adları yaz'), step('Yoxdur', 'x')], note: 'Aysel adları yazır' }, { action: 'continue', steps: [step('Tural', 'Birini seç \u2014 indi')] }, { action: 'done', note: 'Ad seçildi \u2014 hazırdır' });
  const prompts = [];
  const c = await setup(t, (name, prompt) => { prompts.push([name, prompt]); return /Your step/.test(prompt) ? say(`${name} etdi`) : pass; }, { judge });
  const { message } = await setGoal(c, 'Ad tapılsın');
  assert.equal(message.goal, true);
  const work = prompts.filter(([, p]) => /Your step/.test(p));
  assert.deepEqual(work.map(([n]) => n), ['Aysel', 'Tural']);
  assert.match(work[0][1], /The goal of this topic, set by Vugar:\n\s+Ad tapılsın/);
  assert.match(work[1][1], /Your step: Birini seç, indi/);
  assert.equal(asked.length, 3);
  assert.match(asked[0].system, /facilitator/);
  assert.match(asked[0].prompt, /setting the goal of this topic/);
  assert.match(asked[1].prompt, /Aysel: Adları yaz/);
  const goal = goalOf(c);
  assert.deepEqual([goal.status, goal.note, goal.steps], ['done', 'Ad seçildi, hazırdır', 2]);
  assert.deepEqual(c.messages().at(-1).note, { key: 'goal_done', params: { text: 'Ad seçildi, hazırdır' } });
  // A reached goal does not start anything again.
  await c.send('@Aysel sağ ol');
  assert.equal(asked.length, 3);
});

test('a member asks the boss, the work waits, and the answer wakes it', async (t) => {
  const { judge, asked } = script({ action: 'ask', steps: [step('Nigar', 'Büdcə nə qədərdir?'), step('Aysel', 'x')], note: 'Büdcə lazımdır' }, { action: 'done', note: 'Oldu' });
  const prompts = [];
  const c = await setup(t, (name, prompt) => { prompts.push([name, prompt]); return /The question/.test(prompt) ? say('@Vugar büdcə nə qədərdir?') : pass; }, { judge });
  await setGoal(c);
  assert.deepEqual([goalOf(c).status, goalOf(c).note], ['waiting', 'Büdcə lazımdır']);
  assert.deepEqual(prompts.filter(([, p]) => /The question: Büdcə/.test(p)).map(([n]) => n), ['Nigar']);
  assert.equal(c.store.summary(c.id).goal, 'waiting');
  assert.equal(asked.length, 1, 'nothing runs while the answer is awaited');
  await c.send('20 min');
  assert.equal(asked.length, 2);
  assert.equal(goalOf(c).status, 'done');
});

test('the boss can let the group go on without an answer', async (t) => {
  const { judge, asked } = script({ action: 'wait', note: 'Cavab gözlənilir' }, { action: 'done', note: 'Oldu' });
  const c = await setup(t, () => pass, { judge });
  await setGoal(c);
  assert.equal(goalOf(c).status, 'waiting');
  await c.api('POST', `/api/topics/${c.id}/goal/resume`);
  await c.idle();
  assert.match(asked[1].prompt, /go on without answering/);
  assert.equal(goalOf(c).status, 'done');
});

test('a goal can be paused, continued, changed and deleted', async (t) => {
  let release;
  let blocked = true;
  const { judge, asked } = script({ action: 'continue', steps: [step('Aysel', 'işlə')] });
  const c = await setup(t, (name, prompt, { signal }) => (/Your step/.test(prompt) && blocked
    ? new Promise((resolve, reject) => { release = true; signal.addEventListener('abort', () => reject(signal.reason)); }) : pass), { judge });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Birinci', goal: true });
  await wait(() => release, 'working');
  assert.equal((await c.api('POST', `/api/topics/${c.id}/goal/pause`)).status, 200);
  await c.idle();
  assert.deepEqual([goalOf(c).status, goalOf(c).reason], ['paused', 'stopped']);
  const before = asked.length;
  // A paused goal does not disturb an ordinary conversation.
  await c.send('@Tural salam');
  assert.equal(asked.length, before);
  assert.equal(goalOf(c).status, 'paused');

  release = false;
  await c.api('POST', `/api/topics/${c.id}/goal/resume`);
  await wait(() => release, 'working again');
  assert.equal(goalOf(c).status, 'active');
  // The stop button of the chat pauses the goal too, otherwise the group would simply start again.
  await c.api('POST', `/api/topics/${c.id}/stop`);
  await c.idle();
  assert.equal(goalOf(c).status, 'paused');

  release = false;
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'İkinci', goal: true });
  await wait(() => goalOf(c).text === 'İkinci' && goalOf(c).status === 'active', 'changed');
  assert.equal((await c.api('DELETE', `/api/topics/${c.id}/goal`)).status, 200);
  await c.idle();
  assert.equal(goalOf(c), null);
  for (const [method, url] of [['POST', 'goal/pause'], ['POST', 'goal/resume'], ['DELETE', 'goal']]) assert.equal((await c.api(method, `/api/topics/${c.id}/${url}`)).error.code, 'goal_missing');
});

test('a message of the boss during the decision makes that decision void', async (t) => {
  let thinking = 0;
  const judge = ({ signal }) => { thinking++; return thinking > 1 ? { action: 'done', note: 'Oldu' } : new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); }); };
  const c = await setup(t, (name, prompt) => (/YENİ/.test(prompt) && name === 'Tural' ? say('Gördüm') : pass), { judge });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Goal', goal: true });
  await wait(() => thinking === 1 && c.council.live(c.id).steering, 'thinking');
  await c.send('@Tural YENİ məlumat');
  assert.ok(c.authors().includes('Tural'));
  assert.equal(goalOf(c).status, 'done');
  assert.equal(c.council.live(c.id).steering, false);
});

test('a goal that leads nowhere stops by itself', async (t) => {
  const silent = script({ action: 'continue', steps: [step('Aysel', 'işlə')] });
  const c = await setup(t, () => pass, { judge: silent.judge });
  await setGoal(c);
  assert.deepEqual([goalOf(c).status, goalOf(c).reason], ['paused', 'stuck']);
  assert.equal(silent.asked.length, 3);
  assert.match(silent.asked[1].prompt, /Nobody wrote anything/);
  assert.equal(c.messages().at(-1).note.key, 'goal_stuck');

  const busy = script({ action: 'continue', steps: [step('Aysel', 'işlə')] });
  const d = await setup(t, (name, prompt) => (/Your step/.test(prompt) ? say('Yenə') : pass), { judge: busy.judge });
  await setGoal(d);
  assert.deepEqual([goalOf(d).status, goalOf(d).reason, busy.asked.length], ['paused', 'limit', GOAL_STEPS]);
});

test('a broken engine pauses the goal, unless members with the other one can go on', async (t) => {
  let down = true;
  const { judge, asked } = script({ action: 'continue', steps: [step('Tural', 'işlə')] }, { action: 'done', note: 'Oldu' });
  const fail = () => { throw new CodedError('engine_limit', { fatal: true, params: { product: 'X', detail: '' } }); };
  const c = await setup(t, (name, prompt, options) => (down && options.provider === 'claude' ? fail() : pass), { judge: (o, log) => (down && o.provider === 'claude' ? fail() : judge(o, log)) });
  await setGoal(c);
  assert.deepEqual([goalOf(c).status, goalOf(c).reason, asked.length], ['paused', 'error', 0]);
  // "Try again" under the error also wakes the goal.
  await c.api('PATCH', `/api/agents/${c.agentId('Tural')}`, { provider: 'codex', model: 'gpt-6-sol' });
  await c.api('POST', `/api/topics/${c.id}/continue`);
  await c.idle();
  assert.equal(goalOf(c).status, 'done');
  assert.deepEqual(asked.map((o) => o.provider), ['codex', 'codex']);
  assert.doesNotMatch(asked[0].prompt, /- Aysel:/, 'members who cannot answer get no steps');
  down = false;
});

test('when the next step cannot be chosen the goal pauses with the reason', async (t) => {
  let calls = 0;
  const c = await setup(t, () => pass, { judge: () => { calls++; throw new CodedError('engine_timeout', { params: { product: 'Claude Code' } }); } });
  await setGoal(c);
  assert.equal(calls, 2, 'it is tried twice');
  assert.deepEqual([goalOf(c).status, goalOf(c).reason], ['paused', 'error']);
  assert.deepEqual(c.messages().at(-1).note, { key: 'goal_failed', params: { code: 'engine_timeout', product: 'Claude Code' } });
});

test('a goal needs a text and members, a reset removes it, a restart pauses it', async (t) => {
  const { judge } = script({ action: 'wait', note: 'x' });
  const c = await setup(t, () => pass, { judge });
  const post = (body) => c.api('POST', `/api/topics/${c.id}/messages`, { goal: true, ...body });
  assert.equal((await post({ text: 'a'.repeat(8001) })).error.code, 'goal_long');
  assert.equal((await post({ text: ' ' })).status, 400);
  await setGoal(c);
  goalOf(c).status = 'active';
  c.store.saveTopic(c.id);
  const again = createApp({ dataDir: `${c.dir}/data`, skillsDir: `${c.dir}/skills`, run: async () => pass, engines: async () => ({}) });
  assert.deepEqual([again.store.get(c.id).topic.goal.status, again.store.get(c.id).topic.goal.reason], ['paused', 'restarted']);
  await c.api('POST', `/api/topics/${c.id}/reset`);
  assert.equal(goalOf(c), null);
  for (const name of ['Aysel', 'Tural', 'Nigar']) await c.api('DELETE', `/api/topics/${c.id}/members/${c.agentId(name)}`);
  assert.equal((await post({ text: 'Goal' })).error.code, 'members_required');
});

test('a member without the history is marked for the facilitator', async (t) => {
  const { judge, asked } = script({ action: 'done', note: 'x' });
  const c = await setup(t, () => pass, { judge });
  await c.send('Köhnə söhbət');
  c.store.get(c.id).topic.members.find((m) => m.agentId === c.agentId('Nigar')).since = 1;
  await setGoal(c);
  assert.match(asked[0].prompt, /- Nigar: .*cannot see messages up to #1/);
});
