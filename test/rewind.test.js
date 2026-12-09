// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wait, say, pass, setup } from './app.js';

const upload = async (c, name, body) => (await (await fetch(`${c.base}/api/topics/${c.id}/files?name=${name}`, { method: 'POST', body })).json()).attachment;

test('rewinding removes the message and everything after it, and gives the message back', async (t) => {
  const c = await setup(t, (name, prompt) => (name === 'Aysel' ? say(/ikinci/.test(prompt) ? 'İkinci cavab' : 'Birinci cavab') : pass));
  const early = await upload(c, 'qalir.txt', 'qalır');
  await c.send('@Aysel birinci', { attachments: [early.file] });
  const kept = await upload(c, 'geri.txt', 'geri');
  const later = await c.send('@Aysel ikinci', { attachments: [kept.file], replyTo: 2 });
  const late = await upload(c, 'gedir.txt', 'gedir');
  await c.send('@Aysel üçüncü', { attachments: [late.file] });
  assert.deepEqual(c.messages().map((m) => m.id), [1, 2, 3, 4, 5, 6]);

  const events = [];
  const old = c.council.emit;
  c.council.emit = (e) => { events.push(e); old(e); };
  const result = await c.api('POST', `/api/topics/${c.id}/rewind`, { messageId: later.message.id });
  assert.equal(result.status, 200);
  assert.deepEqual([result.message.text, result.message.replyTo, result.message.attachments[0].name], ['@Aysel ikinci', 2, 'geri.txt']);
  assert.deepEqual(c.messages().map((m) => m.id), [1, 2]);
  assert.equal(events.find((e) => e.type === 'rewind').from, 3);
  const files = fs.readdirSync(c.store.path(c.id, 'files'));
  assert.ok(files.includes(early.file) && files.includes(kept.file), 'files still in use or given back stay');
  assert.ok(!files.includes(late.file), 'files of removed messages go');

  // The message can be sent again with its file, and numbering goes on.
  const again = await c.send('@Aysel ikinci, dəyişdim', { attachments: [kept.file] });
  assert.equal(again.message.id, 7);
  assert.equal(c.messages().at(-1).text, 'İkinci cavab');

  for (const id of [2, 99]) assert.equal((await c.api('POST', `/api/topics/${c.id}/rewind`, { messageId: id })).error.code, 'message_missing', 'only own messages');
});

test('a member who is speaking is stopped, and nothing arrives after the rewind', async (t) => {
  let started = false;
  const c = await setup(t, (name, prompt, { signal }) => (name === 'Aysel'
    ? new Promise((resolve, reject) => { started = true; signal.addEventListener('abort', () => reject(signal.reason)); setTimeout(() => resolve(say('Gec cavab')), 3000); }) : pass));
  const { message } = await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel uzun iş' });
  await wait(() => started, 'speaking');
  await c.api('POST', `/api/topics/${c.id}/rewind`, { messageId: message.id });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(c.messages().length, 0);
  assert.equal(c.council.live(c.id).running, false);
});

test('changes in the project are undone only when asked, and newer edits are left alone', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'council-rewind-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'a.txt'), 'əvvəl\n');
  const tool = (options) => async (name, args) => {
    const res = await fetch(options.mcpUrl, { method: 'POST', headers: { accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    return (await res.json()).result;
  };
  const c = await setup(t, async (name, prompt, options) => {
    if (name !== 'Aysel') return pass;
    const call = tool(options);
    const word = [...prompt.matchAll(/yaz (\w+)/g)].at(-1)[1];
    await call('read_file', { path: 'a.txt' });
    await call('write_file', { path: 'a.txt', content: `${word}\n` });
    await call('write_file', { path: `${word}.txt`, content: 'yeni' });
    return say('Yazdım');
  });
  await c.api('PUT', `/api/topics/${c.id}/workspace`, { path: root, access: 'write' });
  const read = (name) => (fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), 'utf8') : null);
  const rewind = async (text, files) => c.api('POST', `/api/topics/${c.id}/rewind`, { messageId: c.messages().find((m) => m.text === text).id, files });

  // With the choice, everything after the message is undone, newest first.
  await c.send('@Aysel yaz bir');
  await c.send('@Aysel yaz iki');
  assert.deepEqual([read('a.txt'), read('bir.txt'), read('iki.txt')], ['iki\n', 'yeni', 'yeni']);
  assert.deepEqual((await rewind('@Aysel yaz bir', true)).failed, []);
  assert.deepEqual([read('a.txt'), read('bir.txt'), read('iki.txt')], ['əvvəl\n', null, null]);

  // Without it the files stay as they are.
  await c.send('@Aysel yaz uc');
  await rewind('@Aysel yaz uc', false);
  assert.deepEqual([read('a.txt'), read('uc.txt')], ['uc\n', 'yeni']);

  // A file changed by hand since is left alone and named.
  await c.send('@Aysel yaz dord');
  fs.writeFileSync(path.join(root, 'dord.txt'), 'əl ilə');
  const result = await rewind('@Aysel yaz dord', true);
  assert.deepEqual([read('a.txt'), read('dord.txt')], ['uc\n', 'əl ilə']);
  assert.deepEqual(result.failed, ['dord.txt']);
  assert.equal(c.messages().filter((m) => m.author !== 'system').length, 0);
  assert.deepEqual(fs.readdirSync(c.store.path(c.id, 'changes')), [], 'the undo records of removed messages go too');
});

test('a goal set in the rewound part goes, an earlier goal goes on', async (t) => {
  let judging = 0;
  const c = await setup(t, () => pass, { judge: () => { judging++; return { action: 'wait', note: 'x' }; } });
  const { message } = await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Goal', goal: true });
  await c.idle();
  assert.ok(c.store.get(c.id).topic.goal);
  await c.api('POST', `/api/topics/${c.id}/rewind`, { messageId: message.id });
  assert.equal(c.store.get(c.id).topic.goal, null);

  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Goal iki', goal: true });
  await c.idle();
  const later = await c.send('Əlavə');
  c.store.get(c.id).topic.goal.status = 'active';
  await c.api('POST', `/api/topics/${c.id}/rewind`, { messageId: later.message.id });
  assert.equal(c.store.get(c.id).topic.goal.status, 'active', 'the next message of the boss carries it on');
  assert.ok(judging >= 2);
});
