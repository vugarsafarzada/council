// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import { say, pass, setup } from './app.js';
import { systemPrompt } from '../lib/prompts.js';

const CHARACTER = 'Sərt, amma ədalətli. Hər cümlədə "Yoxlayaq" deyir və heç vaxt tələsmir.';

test('a character written by the boss reaches the agent, its portrait and the facilitator', async (t) => {
  const seen = { system: [], portrait: null, judge: null };
  const c = await setup(t, (name, prompt, options) => { if (name === 'Elnur') seen.system.push(options.system); return name === 'Elnur' ? say('Yoxlayaq.') : pass; }, {
    judge: (options) => { seen.judge = options.prompt; return { action: 'done', note: 'Oldu' }; },
  });
  const refused = await c.api('POST', '/api/agents', { name: 'Boş', specialty: 'marketing', temper: 'custom', temperText: '   ' });
  assert.equal(refused.error.code, 'temper_text');

  const { agent } = await c.api('POST', '/api/agents', { name: 'Elnur', specialty: 'finance', temper: 'custom', temperText: CHARACTER });
  assert.deepEqual([agent.temper, agent.temperText], ['custom', CHARACTER]);
  const runs = [];
  c.book.run = async (options) => { runs.push(options); return { svg: '<svg viewBox="0 0 96 96"><rect width="96" height="96" fill="#fff"/><circle cx="48" cy="48" r="20"/><circle cx="40" cy="44" r="2"/><circle cx="56" cy="44" r="2"/></svg>' }; };
  await c.api('POST', `/api/agents/${agent.id}/avatar`);
  assert.match(runs.find((r) => r.schema.properties.svg).prompt, /Expression and posture that fit this character: Sərt, amma ədalətli\. Hər cümlədə "Yoxlayaq"/);

  await c.api('POST', `/api/topics/${c.id}/members`, { agentId: agent.id, shareHistory: true });
  await c.idle();
  await c.send('@Elnur nə deyirsən?');
  const system = seen.system.at(-1);
  assert.match(system, /# Your character, as Vugar describes it\nSərt, amma ədalətli/);
  assert.doesNotMatch(system, /Your temperament:/);

  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Qərar verin', goal: true });
  await c.idle();
  assert.match(seen.judge, /- Elnur: .*Character: Sərt, amma ədalətli/);
  assert.match(seen.judge, /- Aysel: .*Character: pragmatic/);
});

test('a written character can be changed, kept while another one is chosen, and emptied', async (t) => {
  const c = await setup(t, () => pass);
  const id = c.agentId('Aysel');
  const patch = async (body) => (await c.api('PATCH', `/api/agents/${id}`, body)).agent;
  let agent = await patch({ temper: 'custom', temperText: 'Ironik.' });
  assert.deepEqual([agent.temper, agent.temperText], ['custom', 'Ironik.']);
  agent = await patch({ temper: 'skeptic' });
  assert.deepEqual([agent.temper, agent.temperText], ['skeptic', 'Ironik.'], 'the text is kept for a later return');
  const prompt = systemPrompt(c.book.get(id), [], c.library);
  assert.match(prompt, /Your temperament: skeptical/);
  assert.doesNotMatch(prompt, /Ironik/);
  agent = await patch({ temper: 'custom' });
  assert.match(systemPrompt(c.book.get(id), [], c.library), /# Your character, as Vugar describes it\nIronik\./);
  agent = await patch({ temperText: 'x'.repeat(2500) });
  assert.equal(agent.temperText.length, 2000);
  agent = await patch({ temperText: '' });
  const empty = systemPrompt(c.book.get(id), [], c.library);
  assert.match(empty, /Your temperament: balanced/);
  assert.equal((await c.api('PATCH', `/api/agents/${id}`, { temper: 'nonsense' })).agent.temper, 'custom', 'unknown ids change nothing');
});

test('a topic with new members keeps the characters written in the form', async (t) => {
  const c = await setup(t, () => pass);
  const id = await c.open({ title: 'Yeni', agents: [{ name: 'Lalə', specialty: 'law', temper: 'custom', temperText: 'Hər şeyi sual altına qoyur.' }] });
  const member = c.book.get(c.store.get(id).topic.members[0].agentId);
  assert.deepEqual([member.temper, member.temperText], ['custom', 'Hər şeyi sual altına qoyur.']);
  const refused = await c.api('POST', '/api/topics', { title: 'Boş', agents: [{ name: 'Rəna', specialty: 'law', temper: 'custom' }] });
  assert.equal(refused.error.code, 'temper_text');
  assert.ok(!c.book.active().some((a) => a.name === 'Rəna'), 'nothing is created when the form is refused');
});
