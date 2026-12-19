// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pass, setup, wait } from './app.js';

test('a subagent is duplicated with only the parts the boss chose', async (t) => {
  const c = await setup(t, async () => pass);
  const id = c.agentId('Aysel');
  await c.api('PATCH', `/api/agents/${id}`, { instructions: 'Hər şeyi cədvəllə ver.', provider: 'codex', model: 'gpt-5', effort: 'high', temper: 'custom', temperText: 'Sakit və dəqiq' });
  await c.api('POST', `/api/agents/${id}/mcp`, { name: 'github', type: 'http', url: 'https://example.com/mcp', headers: [{ key: 'Authorization', value: 'gizli' }] });
  await c.api('POST', '/api/lessons', { agentId: id, text: 'Əvvəl nəticəni de.', kind: 'preference' });
  await wait(() => c.book.get(id).avatar, 'portrait');
  const source = c.book.get(id);

  // Everything chosen: the copy works like the original, with its own record and files.
  const all = await c.api('POST', `/api/agents/${id}/duplicate`, { name: 'Aysel 2', parts: ['temper', 'engine', 'skills', 'instructions', 'mcp', 'avatar', 'lessons'] });
  const full = c.book.get(all.agent.id);
  assert.notEqual(full.id, id);
  assert.equal(full.name, 'Aysel 2');
  assert.equal(full.specialty, source.specialty, 'the specialty always comes along');
  assert.deepEqual([full.provider, full.model, full.effort, full.temper, full.temperText, full.instructions], ['codex', 'gpt-5', 'high', 'custom', 'Sakit və dəqiq', 'Hər şeyi cədvəllə ver.']);
  assert.deepEqual(full.skills, source.skills);
  assert.equal(full.mcp.length, 1);
  assert.notEqual(full.mcp[0].id, source.mcp[0].id);
  assert.equal(full.mcp[0].headers[0].value, 'gizli', 'the saved key comes along on this computer');
  assert.equal(all.agent.mcp[0].headers[0].value, undefined, 'and never reaches the browser');
  assert.ok(fs.existsSync(path.join(c.dir, 'data', 'agents', full.id, full.avatar.file)), 'the picture is its own file');
  assert.deepEqual((await c.api('GET', `/api/lessons?agent=${full.id}`)).lessons.map((l) => l.text), ['Əvvəl nəticəni de.']);
  assert.match(fs.readFileSync(path.join(c.dir, 'data', 'agents', full.id, 'LEARNING_LOGS.md'), 'utf8'), /^# Learning log of Aysel 2/);

  // Nothing chosen: only the specialty, the rest starts fresh.
  const bare = c.book.get((await c.api('POST', `/api/agents/${id}/duplicate`, { name: 'Aysel 3', parts: [] })).agent.id);
  assert.equal(bare.specialty, source.specialty);
  assert.deepEqual([bare.instructions, bare.mcp.length, bare.temper === 'custom', bare.provider], ['', 0, false, 'claude']);
  assert.ok(!fs.existsSync(path.join(c.dir, 'data', 'agents', bare.id, 'LEARNING_LOGS.md')));

  // Names stay unique, and the original is untouched.
  assert.equal((await c.api('POST', `/api/agents/${id}/duplicate`, { name: 'Aysel 2', parts: [] })).error.code, 'name_taken');
  assert.equal((await c.api('POST', '/api/agents/ag-nope/duplicate', { name: 'Yeni', parts: [] })).status, 404);
  assert.equal(c.book.get(id).mcp[0].id, source.mcp[0].id);
});
