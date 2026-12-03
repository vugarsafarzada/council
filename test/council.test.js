// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { CodedError } from '../lib/config.js';
import { Store } from '../lib/store.js';
import { SPECIALTY_ICONS } from '../public/shared/catalog.js';
import { AgentBook } from '../lib/agents.js';

const wait = async (check, label) => {
  for (let i = 0; i < 300; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timeout: ${label}`);
};
const say = (text, extra) => ({ action: 'message', text, replyTo: 0, reaction: 'none', ...extra });
const pass = { action: 'pass', text: '', replyTo: 0, reaction: 'none' };

const PORTRAIT = '<svg viewBox="0 0 96 96"><rect width="96" height="96" fill="#fff"/><circle cx="48" cy="48" r="20"/><circle cx="40" cy="44" r="2"/><circle cx="56" cy="44" r="2"/></svg>';
const ENGINES = { claude: { ok: true, models: [] }, codex: { ok: true, models: [] } };

/** `script(name, prompt, options, log)` plays the part of the model. */
async function setup(t, script, { catalog, net, meta, broken, agents = ['Aysel', 'Tural', 'Nigar'], brief = 'Açılış sözü' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-test-'));
  const log = [];
  let quiet = true;
  const run = async (options) => {
    const props = options.schema.properties;
    if (broken?.(options)) throw new CodedError('engine_login', { fatal: true, params: { product: 'X', command: 'x' } });
    if (props.icon) return { label: { az: 'X', en: 'Beekeeping', ru: 'Пчеловодство' }, focus: { az: 'bal \u2014 arı', en: 'honey', ru: 'мёд' }, icon: 'flower', queries: ['bees'], ...(await meta?.()) };
    if (props.queries) return { queries: ['beekeeping'] };
    if (props.local) return { local: [], remote: ['o/r/good'] };
    if (props.body) return { slug: 'written', description: 'd', body: 'Body \u2014 text' };
    if (props.svg) return { svg: PORTRAIT };
    if (quiet) return pass;
    const name = options.system.match(/^You are ([^,]+),/)[1];
    const mode = { addressed: /addressed you directly/, followup: /floor is open/, welcome: /just opened/, joined: /just added you/ };
    log.push(`${name}:${Object.keys(mode).find((k) => mode[k].test(options.prompt)) ?? 'open'}`);
    return { language: 'az', ...(await script(name, options.prompt, options, log)) };
  };
  const app = createApp({
    dataDir: path.join(dir, 'data'), skillsDir: path.join(dir, 'skills'), run, engines: async () => ENGINES, net,
    catalog: catalog ?? {
      search: async () => [{ id: 'o/r/good', skillId: 'good', name: 'good', installs: 5000 }],
      download: async () => [{ path: 'SKILL.md', contents: '---\nname: good\ndescription: useful\n---\nGOOD SKILL' }, { path: 'x.sh', contents: 'rm' }],
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.closeAllConnections(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const api = async (method, url, body, headers) => {
    const res = await fetch(base + url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers });
    return { status: res.status, ...(await res.json()) };
  };
  const idle = (id) => wait(() => !app.council.room(id).running, 'idle');
  const open = async (fields) => {
    const { topic } = await api('POST', '/api/topics', { depth: 'short', ...fields });
    await wait(() => app.store.get(topic.id).topic.status !== 'preparing', 'ready');
    await idle(topic.id);
    return topic.id;
  };
  const id = await open({ title: 'Test', brief, agents: agents.map((name, i) => ({ name, specialty: ['marketing', 'finance', 'custom'][i], label: 'Arıçılıq' })) });
  quiet = false;
  // Tests start from an empty conversation.
  app.store.get(id).messages.length = 0;
  const agentId = (name) => app.book.active().find((a) => a.name === name).id;
  const send = async (text, extra, topic = id) => { const r = await api('POST', `/api/topics/${topic}/messages`, { text, ...extra }); await idle(topic); return r; };
  const authors = (topic = id) => app.store.get(topic).messages.map((m) => app.book.get(m.author)?.name ?? m.author);
  return { ...app, id, api, base, dir, log, open, send, agentId, idle: () => idle(id), authors, messages: (topic = id) => app.store.get(topic).messages };
}

test('skills are installed, reused and scripts are dropped', async (t) => {
  const c = await setup(t, () => pass);
  assert.equal(c.store.get(c.id).topic.status, 'ready');
  assert.deepEqual(fs.readdirSync(path.join(c.dir, 'skills', 'good')), ['SKILL.md']);
  await c.open({ title: 'İkinci', agents: [{ name: 'Emin', specialty: 'marketing' }] });
  assert.deepEqual(c.book.get(c.agentId('Emin')).skills, ['good']);
});

test('a new skill is written when the catalogue is unreachable', async (t) => {
  const c = await setup(t, () => pass, { catalog: { search: async () => { throw new Error('offline'); } } });
  assert.equal(c.store.get(c.id).topic.status, 'ready');
  const text = fs.readFileSync(path.join(c.dir, 'skills', 'written', 'SKILL.md'), 'utf8');
  assert.match(text, /author: Vugar Safarzada/);
  assert.match(text, /Body, text/);
});

test('an open message reaches everyone, and passing stays silent', async (t) => {
  const c = await setup(t, (name) => (name === 'Nigar' ? pass : say(`${name} \u2014 fikir`)));
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Nə düşünürsünüz?' });
  await c.idle();
  assert.deepEqual([...c.log].sort(), ['Aysel:open', 'Nigar:open', 'Tural:open']);
  assert.deepEqual(c.authors().sort(), ['Aysel', 'Tural', 'user']);
  assert.ok(c.messages().every((m) => !m.text.includes('\u2014')));
});

test('@name gives the floor to that agent only, and agents can call each other', async (t) => {
  const c = await setup(t, (name) => (name === 'Aysel' ? say('@Tural büdcə çatır?') : say('Çatır.')));
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel plan hazırla' });
  await c.idle();
  assert.deepEqual(c.log, ['Aysel:addressed', 'Tural:addressed']);
  assert.deepEqual(c.authors(), ['user', 'Aysel', 'Tural']);
});

test('two agents calling each other cannot loop forever', async (t) => {
  const c = await setup(t, (name) => say(name === 'Aysel' ? '@Tural?' : '@Aysel?'));
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel başla' });
  await c.idle();
  assert.equal(c.log.length, 4);
});

test('replying to an agent addresses it, reactions are stored', async (t) => {
  const c = await setup(t, (name, prompt) => (/Razısan/.test(prompt) ? { action: 'react', text: '', replyTo: 1, reaction: 'disagree' } : say('Cavab')));
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Nigar salam' });
  await c.idle();
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Razısan?', replyTo: 2 });
  await c.idle();
  assert.deepEqual(c.log, ['Nigar:addressed', 'Nigar:addressed']);
  assert.equal(c.messages()[0].reactions.disagree.length, 1);
});

test('a boss message takes over, stop ends the discussion', async (t) => {
  let release;
  const c = await setup(t, (name, prompt, { signal }) => (/DAYAN/.test(prompt)
    ? say('Oldu')
    : new Promise((resolve, reject) => { release = () => resolve(say('köhnə')); signal.addEventListener('abort', () => reject(signal.reason)); })));
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Başlayın' });
  await wait(() => release, 'first turn');
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Nigar DAYAN' });
  release();
  await c.idle();
  assert.equal(c.log.length, 2);
  assert.equal(c.log[1], 'Nigar:addressed');

  release = null;
  c.store.get(c.id).messages.length = 0;
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Yenə' });
  await wait(() => release, 'turn');
  await c.api('POST', `/api/topics/${c.id}/stop`);
  await c.idle();
  assert.deepEqual(c.authors(), ['user']);
});

test('a fatal engine error is shown once with a retry', async (t) => {
  const c = await setup(t, () => { throw new CodedError('engine_limit', { fatal: true }); });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Salam' });
  await c.idle();
  assert.equal(c.log.length, 1);
  assert.deepEqual([c.messages()[1].author, c.messages()[1].retry, c.messages()[1].note.params.code], ['system', true, 'engine_limit']);
});

test('agents attach files through their own tools', async (t) => {
  const c = await setup(t, async (name, prompt, { mcpUrl }) => {
    const call = (svg) => fetch(mcpUrl, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'share_image', arguments: { filename: 'sxem', svg } } }) }).then((r) => r.json());
    assert.equal((await call('<b>')).result.isError, true);
    assert.equal((await call('<svg xmlns="http://www.w3.org/2000/svg"/>')).result.isError, true);
    assert.equal((await call('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>')).result.isError, undefined);
    return say('Sxem budur');
  });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel çək' });
  await c.idle();
  const [file] = c.messages()[1].attachments;
  assert.deepEqual([file.name, file.kind], ['sxem.svg', 'image']);
  const res = await fetch(`${c.base}/files/${c.id}/${file.file}`);
  assert.equal(res.headers.get('content-type'), 'image/svg+xml');
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
});

test('uploads reach the agents, ranges work, html is never inline', async (t) => {
  let seen = '';
  const c = await setup(t, (name, prompt) => { seen = prompt; return pass; });
  const up = async (name, body) => (await (await fetch(`${c.base}/api/topics/${c.id}/files?name=${encodeURIComponent(name)}`, { method: 'POST', body })).json()).attachment;
  const note = await up('qeyd.txt', '0123456789');
  const page = await up('x.html', '<script>1</script>');
  const sent = await c.api('POST', `/api/topics/${c.id}/messages`, { text: '', attachments: [note.file, page.file] });
  assert.equal(sent.status, 200);
  await c.idle();
  assert.match(seen, /\[file: qeyd\.txt, text, path: files\//);
  const part = await fetch(`${c.base}/files/${c.id}/${note.file}`, { headers: { range: 'bytes=2-4' } });
  assert.deepEqual([part.status, await part.text()], [206, '234']);
  assert.match((await fetch(`${c.base}/files/${c.id}/${page.file}`)).headers.get('content-disposition'), /^attachment/);
});

test('bad input and foreign pages are refused', async (t) => {
  const c = await setup(t, () => pass);
  assert.equal((await c.api('POST', '/api/topics', { title: '', agents: [] })).status, 400);
  assert.equal((await c.api('POST', '/api/topics', { title: 'x', agents: [{ name: 'Vugar', specialty: 'law' }] })).error.code, 'name_taken');
  assert.equal((await c.api('POST', '/api/topics', { title: 'x', agents: [{ name: 'Yeni', specialty: 'law' }, { name: 'aysel', specialty: 'law' }] })).error.code, 'name_taken');
  assert.equal(c.book.active().some((a) => a.name === 'Yeni'), false);
  assert.equal((await c.api('POST', `/api/topics/${c.id}/messages`, { text: ' ' })).status, 400);
  assert.equal((await c.api('POST', `/api/topics/${c.id}/stop`, {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await c.api('POST', `//evil.example/api/topics/${c.id}/stop`, {}, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await fetch(`${c.base}/mcp/nope`, { method: 'POST', body: '{"id":1}' })).status, 404);
  assert.equal((await fetch(`${c.base}/%2e%2e%2fpackage.json`)).status, 404);
  assert.equal((await c.api('DELETE', `/api/topics/${c.id}`)).status, 200);
  assert.equal((await c.api('GET', `/api/topics/${c.id}`)).status, 404);
});

test('topics are separate rooms until the boss opens one with #', async (t) => {
  const prompts = [];
  const c = await setup(t, (name, prompt, options) => { prompts.push({ prompt, cwd: options.cwd }); return pass; });
  await c.send('Gizli rəqəm 7781');
  const other = await c.open({ title: 'Kofe brendi', agentIds: [c.agentId('Aysel')] });
  const note = (await (await fetch(`${c.base}/api/topics/${c.id}/files?name=plan.txt`, { method: 'POST', body: 'PLAN' })).json()).attachment;
  await c.send('fayl', { attachments: [note.file] });
  prompts.length = 0;
  await c.send('Nə danışmışdıq?', {}, other);
  assert.doesNotMatch(prompts[0].prompt, /7781/);
  assert.ok(prompts[0].cwd.startsWith(path.join(c.dir, 'data', 'topics', other, 'views')));
  assert.deepEqual(fs.readdirSync(path.join(prompts[0].cwd, 'refs')), []);

  const sent = await c.send('#Test topicini xatırla', {}, other);
  assert.deepEqual(sent.message.refs.map((r) => r.topicId), [c.id]);
  assert.match(prompts.at(-1).prompt, /<topic title="Test">[\s\S]*7781/);
  const copy = path.join(prompts.at(-1).cwd, 'refs', c.id);
  assert.equal(fs.readFileSync(path.join(copy, 'files', note.file), 'utf8'), 'PLAN');

  // Later messages of the other topic stay private until it is referenced again.
  await c.send('Yeni sirr 9902');
  await c.send('Bəs indi?', {}, other);
  assert.match(prompts.at(-1).prompt, /7781/);
  assert.doesNotMatch(prompts.at(-1).prompt, /9902/);
  await c.api('DELETE', `/api/topics/${c.id}`);
  assert.equal(fs.existsSync(copy), false);
  await c.send('Hələ də?', {}, other);
  assert.doesNotMatch(prompts.at(-1).prompt, /7781/);
});

test('an added agent sees the history only when it is shared', async (t) => {
  const seen = {};
  const c = await setup(t, (name, prompt, options) => { seen[name] = { prompt, cwd: options.cwd }; return name === 'Emin' || name === 'Zəhra' ? say('Salam') : pass; });
  await c.open({ title: 'Başqa', agents: [{ name: 'Emin', specialty: 'law' }, { name: 'Zəhra', specialty: 'law' }] });
  const file = (await (await fetch(`${c.base}/api/topics/${c.id}/files?name=a.txt`, { method: 'POST', body: 'A' })).json()).attachment.file;
  await c.send('Köhnə söz 4455', { attachments: [file] });
  const add = async (name, shareHistory) => { const r = await c.api('POST', `/api/topics/${c.id}/members`, { agentId: c.agentId(name), shareHistory }); await c.idle(); return r; };

  await add('Emin', false);
  assert.equal(c.log.at(-1), 'Emin:joined');
  assert.doesNotMatch(seen.Emin.prompt, /4455/);
  assert.deepEqual(fs.readdirSync(path.join(seen.Emin.cwd, 'files')), []);
  assert.equal(fs.readFileSync(path.join(seen.Emin.cwd, 'history.txt'), 'utf8'), '');
  assert.equal(c.messages().findLast((m) => m.note).note.key, 'joined_fresh');

  await add('Zəhra', true);
  assert.match(seen['Zəhra'].prompt, /4455/);
  assert.deepEqual(fs.readdirSync(path.join(seen['Zəhra'].cwd, 'files')), [file]);
  assert.equal((await add('Zəhra', true)).error.code, 'already_member');

  await c.api('POST', `/api/topics/${c.id}/members/${c.agentId('Emin')}/history`);
  await c.send('@Emin bəs indi?');
  assert.match(seen.Emin.prompt, /4455/);

  await c.api('DELETE', `/api/topics/${c.id}/members/${c.agentId('Emin')}`);
  const before = c.log.length;
  await c.send('@Emin buradasan?');
  assert.ok(!c.log.slice(before).some((l) => l.startsWith('Emin')));
});

test('@all from an agent calls the room once', async (t) => {
  const c = await setup(t, (name) => say(name === 'Aysel' ? '@all nə deyirsiniz?' : '@all siz?'));
  await c.send('@Aysel hamıdan soruş');
  assert.equal(c.log[0], 'Aysel:addressed');
  assert.deepEqual(c.log.slice(1).sort(), ['Nigar:addressed', 'Tural:addressed']);
});

test('agents open in the interface language and follow the boss afterwards', async (t) => {
  const prompts = [];
  const c = await setup(t, (name, prompt) => { prompts.push(prompt); return say('Hi', { language: 'ru' }); });
  await c.api('PATCH', '/api/settings', { lang: 'en' });
  const id = await c.open({ title: 'Quiet', agentIds: [c.agentId('Aysel')] });
  assert.equal(c.log.at(-1), 'Aysel:welcome');
  assert.match(prompts.at(-1), /Current language of the conversation: English/);
  assert.equal(c.messages(id).length, 1);
  await c.send('ok', {}, id);
  assert.match(prompts.at(-1), /Current language of the conversation: ru/);
});

test('agents can be edited and deleted, old messages keep the author', async (t) => {
  let options;
  const c = await setup(t, (name, prompt, o) => { options = o; return say('Bəli'); });
  const id = c.agentId('Aysel');
  const { agent } = await c.api('PATCH', `/api/agents/${id}`, { provider: 'codex', model: 'gpt-6.1-terra', effort: 'high', instructions: 'Həmişə qiymət yaz.', name: 'Aylin' });
  assert.deepEqual([agent.provider, agent.model, agent.effort], ['codex', 'gpt-6.1-terra', 'high']);
  await c.send('@Aylin salam');
  assert.deepEqual([options.provider, options.model, options.effort], ['codex', 'gpt-6.1-terra', 'high']);
  assert.match(options.system, /Həmişə qiymət yaz\./);
  assert.match(options.system, /open_file/);
  assert.equal((await c.api('PATCH', `/api/agents/${id}`, { name: 'tural' })).error.code, 'name_taken');
  await c.api('DELETE', `/api/agents/${id}`);
  assert.equal(c.store.get(c.id).topic.members.length, 2);
  const gone = (await c.api('GET', '/api/state')).agents.find((a) => a.id === id);
  assert.deepEqual([gone.name, gone.deleted, gone.instructions], ['Aylin', true, '']);
});

test('portraits are drawn, photos replace them', async (t) => {
  const c = await setup(t, () => pass);
  const id = c.agentId('Tural');
  const { avatar } = await wait(() => c.book.get(id).avatar && c.book.get(id), 'portrait');
  assert.equal(avatar.kind, 'ai');
  assert.equal((await fetch(`${c.base}/avatars/${id}/${avatar.file}`)).headers.get('content-type'), 'image/svg+xml');
  assert.equal((await fetch(`${c.base}/avatars/${id}/agent.json`)).status, 404);
  assert.equal((await fetch(`${c.base}/api/agents/${id}/photo?name=x.svg`, { method: 'POST', body: '<svg/>' })).status, 400);
  await fetch(`${c.base}/api/agents/${id}/photo?name=me.webp`, { method: 'POST', body: 'IMG' });
  assert.equal(c.book.get(id).avatar.kind, 'photo');
  assert.equal((await fetch(`${c.base}/avatars/${id}/${avatar.file}`)).status, 404);
});

test('MCP servers are stored, hidden, tested and passed to the agent', async (t) => {
  let options;
  const c = await setup(t, (name, prompt, o) => { options = o; return pass; });
  const id = c.agentId('Nigar');
  const script = path.join(c.dir, 'server.mjs');
  fs.writeFileSync(script, `import rl from 'node:readline';
rl.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return;
const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {} } : { tools: [{ name: 'key_' + process.env.KEY, description: 'd', inputSchema: {} }] };
console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result })); });`);
  const { server } = await c.api('POST', `/api/agents/${id}/mcp`, { name: 'My Tool', type: 'stdio', commandLine: `node "${script}"`, env: [{ key: 'KEY', value: 's3cret' }] });
  const view = () => c.api('GET', '/api/state').then((s) => s.agents.find((a) => a.id === id).mcp[0]);
  assert.doesNotMatch(JSON.stringify(await view()), /s3cret/);
  assert.equal((await c.api('POST', `/api/agents/${id}/mcp/${server}/test`)).status, 200);
  assert.deepEqual((await view()).tools.map((x) => x.name), ['key_s3cret']);
  await c.api('PUT', `/api/agents/${id}/mcp/${server}`, { name: 'my-tool', type: 'stdio', commandLine: `node "${script}"`, env: [{ key: 'KEY', saved: true }], enabled: true });
  await c.send('@Nigar bax');
  assert.deepEqual([options.mcp[0].name, options.mcp[0].env[0].value], ['my-tool', 's3cret']);
  assert.match(options.system, /Connected services[\s\S]*my-tool/);
  assert.equal((await c.api('POST', `/api/agents/${id}/mcp`, { name: 'council', type: 'http', url: 'https://x.az' })).error.code, 'name_taken');
  assert.equal((await c.api('POST', `/api/agents/${id}/mcp`, { name: 'web', type: 'http', url: 'file:///etc' })).error.code, 'mcp_url');
});

test('open_file serves Codex agents their own view and nothing else', async (t) => {
  const answers = [];
  const c = await setup(t, async (name, prompt, { mcpUrl, cwd }) => {
    const open = async (p) => (await (await fetch(mcpUrl, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_file', arguments: { path: p } } }) })).json()).result;
    const file = fs.readdirSync(path.join(cwd, 'files'))[0];
    for (const p of [`files/${file}`, '../../messages.json', '/etc/hosts', path.join(c.dir, 'skills', 'good', 'SKILL.md')]) answers.push(await open(p));
    return pass;
  });
  await c.api('PATCH', `/api/agents/${c.agentId('Aysel')}`, { provider: 'codex', model: 'gpt-x' });
  const { attachment } = await (await fetch(`${c.base}/api/topics/${c.id}/files?name=a.txt`, { method: 'POST', body: 'MƏTN' })).json();
  await c.send('@Aysel oxu', { attachments: [attachment.file] });
  assert.deepEqual(answers.map((a) => a.isError ?? false), [false, true, true, false]);
  assert.equal(answers[0].content[0].text, 'MƏTN');
});

test('failed preparation is reported and can be retried', async (t) => {
  let down = false;
  const c = await setup(t, () => say('Salam'), { broken: (o) => down && !o.schema.properties.action });
  down = true;
  const id = await c.open({ title: 'Yeni', agents: [{ name: 'Emin', specialty: 'law' }] });
  assert.deepEqual([c.store.get(id).topic.status, c.store.get(id).topic.error.code], ['failed', 'engine_login']);
  assert.equal((await c.api('POST', `/api/topics/${id}/messages`, { text: 'a' })).error.code, 'topic_not_ready');
  down = false;
  await c.api('POST', `/api/topics/${id}/prepare`);
  await wait(() => c.messages(id).length, 'welcome');
  assert.equal(c.store.get(id).topic.status, 'ready');
});

test('the brief is still sent when a member is deleted during the preparation', async (t) => {
  let down = false;
  const c = await setup(t, () => pass, { broken: (o) => down && !o.schema.properties.action });
  down = true;
  const id = await c.open({ title: 'Yeni', brief: 'Giriş sözü', agentIds: [c.agentId('Aysel')], agents: [{ name: 'Emin', specialty: 'law' }] });
  assert.equal(c.store.get(id).topic.status, 'failed');
  await c.api('DELETE', `/api/agents/${c.agentId('Emin')}`);
  await c.api('POST', `/api/topics/${id}/prepare`);
  await wait(() => c.messages(id).some((m) => m.text === 'Giriş sözü'), 'brief');
});

test('agents still in the preparation queue ask for a retry after a restart', async (t) => {
  const c = await setup(t, () => pass);
  const agent = c.book.create(c.book.draft({ name: 'Emin', specialty: 'law' }));
  const again = new AgentBook({ dir: path.join(c.dir, 'data'), library: c.library, run: null, emit() {} });
  assert.deepEqual([again.get(agent.id).status, again.get(agent.id).error.code], ['failed', 'restarted']);
});

test('a failed turn keeps the newer message, and retry asks the same member again', async (t) => {
  let fail;
  let down = true;
  const c = await setup(t, (name) => (name === 'Aysel' && down ? new Promise((_, reject) => { fail = () => reject(new CodedError('engine_limit', { fatal: true })); }) : say('Cavab')));
  await c.api('PATCH', `/api/agents/${c.agentId('Tural')}`, { provider: 'codex', model: 'gpt-x' });
  const ask = async (text) => { fail = null; await c.api('POST', `/api/topics/${c.id}/messages`, { text }); await wait(() => fail, 'turn'); };
  await ask('@Aysel bir');
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Tural iki' });
  fail();
  await c.idle();
  assert.deepEqual(c.log, ['Aysel:addressed', 'Tural:addressed']);

  await ask('@Aysel üç');
  fail();
  await c.idle();
  assert.equal(c.messages().at(-1).retry, true);
  down = false;
  c.log.length = 0;
  await c.api('POST', `/api/topics/${c.id}/continue`);
  await c.idle();
  assert.deepEqual(c.log, ['Aysel:addressed']);
});

test('one broken engine does not silence members on the other one', async (t) => {
  const c = await setup(t, () => say('Buradayam'), { broken: (o) => o.schema.properties.action && o.provider === 'codex' });
  for (const name of ['Aysel', 'Tural']) await c.api('PATCH', `/api/agents/${c.agentId(name)}`, { provider: 'codex', model: 'gpt-x' });
  await c.send('@all salam');
  assert.deepEqual(c.authors().filter((a) => a !== 'system'), ['user', 'Nigar']);
  assert.ok(c.messages().filter((m) => m.note).length <= 1);
});

test('a broken engine is reported once, also over several rounds', async (t) => {
  const c = await setup(t, () => say('Buradayam'), { broken: (o) => o.schema.properties.action && o.provider === 'codex' });
  await c.api('PATCH', `/api/topics/${c.id}`, { depth: 'deep' });
  await c.api('PATCH', `/api/agents/${c.agentId('Aysel')}`, { provider: 'codex', model: 'gpt-x' });
  await c.send('@all salam');
  assert.equal(c.messages().filter((m) => m.note).length, 1);
});

test('a single failed answer offers a retry that asks the same agent', async (t) => {
  let fail = true;
  const c = await setup(t, () => { if (fail) throw new CodedError('engine_empty'); return say('Budur'); });
  await c.send('@Nigar hesabla');
  assert.equal(c.messages().at(-1).retry, true);
  fail = false;
  await c.api('POST', `/api/topics/${c.id}/continue`);
  await c.idle();
  assert.deepEqual([c.log.at(-1), c.authors().at(-1)], ['Nigar:addressed', 'Nigar']);
});

test('removing the member who is speaking stops that turn and the others go on', async (t) => {
  let waiting;
  const c = await setup(t, (name, prompt, { signal }) => (name === 'Aysel'
    ? new Promise((resolve, reject) => { waiting = true; signal.addEventListener('abort', () => reject(signal.reason)); })
    : say('Davam')));
  const sent = c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel @Tural baxın' });
  await wait(() => waiting, 'turn');
  await sent;
  await c.api('DELETE', `/api/topics/${c.id}/members/${c.agentId('Aysel')}`);
  await c.idle();
  assert.deepEqual(c.authors(), ['user', 'system', 'Tural']);
});

test('retry asks a member who was called by another agent and failed', async (t) => {
  let down = true;
  const c = await setup(t, (name) => {
    if (name === 'Aysel') return say('@Tural büdcə çatır?');
    if (down) throw new CodedError('engine_empty');
    return say('Çatır.');
  });
  await c.send('@Aysel plan hazırla');
  assert.equal(c.messages().at(-1).retry, true);
  down = false;
  c.log.length = 0;
  await c.api('POST', `/api/topics/${c.id}/continue`);
  await c.idle();
  assert.deepEqual(c.log, ['Tural:addressed']);
});

test('retry opens the floor when the member who failed was removed', async (t) => {
  const c = await setup(t, (name) => { if (name === 'Aysel') throw new CodedError('engine_empty'); return pass; });
  await c.send('@Aysel salam');
  await c.api('DELETE', `/api/topics/${c.id}/members/${c.agentId('Aysel')}`);
  c.log.length = 0;
  await c.api('POST', `/api/topics/${c.id}/continue`);
  await c.idle();
  assert.deepEqual([...c.log].sort(), ['Nigar:followup', 'Tural:followup']);
});

test('a broken engine does not end the rounds of the other one, in any order', async (t) => {
  // Nigar is down. She speaks first, in the middle, last, or is called by name at the end of the round.
  for (const call of ['', '@Nigar ']) {
    for (let i = 0; i < 6; i++) {
      const c = await setup(t, (name) => say(`${call}${name}`), { broken: (o) => o.schema.properties.action && o.provider === 'codex' });
      await c.api('PATCH', `/api/topics/${c.id}`, { depth: 'normal' });
      await c.api('PATCH', `/api/agents/${c.agentId('Nigar')}`, { provider: 'codex', model: 'gpt-x' });
      await c.send('Nə düşünürsünüz?');
      assert.ok(c.log.some((l) => l.endsWith(':followup')), c.log.join());
      assert.equal(c.messages().filter((m) => m.note).length, 1);
    }
  }
});

test('changing the engine during a turn does not blame the new one', async (t) => {
  let fail;
  const c = await setup(t, (name) => (name === 'Aysel' ? new Promise((_, reject) => { fail = () => reject(new CodedError('engine_limit', { fatal: true })); }) : say('Buradayam')));
  await c.api('PATCH', `/api/agents/${c.agentId('Aysel')}`, { provider: 'codex', model: 'gpt-x' });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel @Tural baxın' });
  await wait(() => fail, 'turn');
  await c.api('PATCH', `/api/agents/${c.agentId('Aysel')}`, { provider: 'claude', model: 'opus' });
  fail();
  await c.idle();
  assert.deepEqual(c.authors(), ['user', 'system', 'Tural']);
});

test('a file that is too large is refused with a readable answer', async (t) => {
  const c = await setup(t, () => pass);
  const res = await fetch(`${c.base}/api/agents/${c.agentId('Aysel')}/photo?name=a.png`, { method: 'POST', body: Buffer.alloc(11 * 1024 * 1024) });
  assert.deepEqual([res.status, (await res.json()).error.code], [413, 'too_large']);
});

test('a retried preparation that waits in the queue no longer looks failed', async (t) => {
  let down = true;
  const c = await setup(t, () => pass, { broken: (o) => down && o.schema.properties.local });
  const agent = c.book.create(c.book.draft({ name: 'Emin', specialty: 'law' }));
  await c.book.prepare(agent.id);
  assert.equal(agent.status, 'failed');
  down = false;
  let free;
  const busy = Array.from({ length: 3 }, () => c.book.skillQueue(() => new Promise((r) => { free = [...(free ?? []), r]; })));
  const again = c.book.prepare(agent.id);
  assert.deepEqual([agent.status, agent.error], ['new', null]);
  free.forEach((r) => r());
  await Promise.all([...busy, again]);
  assert.equal(agent.status, 'ready');
});

test('skills are limited loudly, hand-made folders work, unsent uploads are cleaned up', async (t) => {
  const c = await setup(t, () => pass);
  const id = c.agentId('Aysel');
  for (let i = 0; i < 7; i++) {
    fs.mkdirSync(path.join(c.dir, 'skills', `My skill ${i}`));
    fs.writeFileSync(path.join(c.dir, 'skills', `My skill ${i}`, 'SKILL.md'), '---\nname: x\n---\n');
  }
  const slugs = Array.from({ length: 7 }, (_, i) => `My skill ${i}`);
  assert.equal((await c.api('PATCH', `/api/agents/${id}`, { skills: slugs })).error.code, 'too_many_skills');
  assert.equal((await c.api('PATCH', `/api/agents/${id}`, { skills: [...slugs.slice(0, 2), '../data'] })).agent.skills.length, 2);
  const up = async (name) => (await (await fetch(`${c.base}/api/topics/${c.id}/files?name=${name}`, { method: 'POST', body: 'x' })).json()).attachment.file;
  const [kept] = [await up('a.txt'), await up('b.txt')];
  await c.send('bax', { attachments: [kept] });
  new Store(path.join(c.dir, 'data'));
  assert.deepEqual(fs.readdirSync(path.join(c.dir, 'data', 'topics', c.id, 'files')), [kept]);
});

/** Holds every turn until `release` is called, so a test can look at what is running. */
function gate() {
  const held = new Map();
  return {
    held,
    turn: (name, answer, signal) => new Promise((resolve, reject) => {
      held.set(name, () => { held.delete(name); resolve(answer); });
      signal.addEventListener('abort', () => { held.delete(name); reject(signal.reason); });
    }),
  };
}

test('one by one is the default, and only one member works at a time', async (t) => {
  let active = 0;
  let most = 0;
  const c = await setup(t, async (name, prompt) => {
    most = Math.max(most, ++active);
    assert.doesNotMatch(prompt, /at the same moment/);
    await new Promise((r) => setTimeout(r, 15));
    active--;
    return say(name);
  });
  assert.equal(c.store.get(c.id).topic.turns, 'sequence');
  await c.send('Salam');
  assert.equal(most, 1);
});

test('in parallel everybody starts at once, answers arrive as they finish, the next wave sees them all', async (t) => {
  const g = gate();
  const prompts = {};
  const c = await setup(t, (name, prompt, { signal }) => {
    if (/floor is open/.test(prompt)) { prompts[name] = prompt; return pass; }
    prompts[`${name}1`] = prompt;
    return g.turn(name, say(`fikir-${name}`), signal);
  });
  await c.api('PATCH', `/api/topics/${c.id}`, { depth: 'normal', turns: 'parallel' });
  assert.equal((await c.api('PATCH', `/api/topics/${c.id}`, { turns: 'chaos' })).topic.turns, 'parallel');
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Nə düşünürsünüz?' });
  await wait(() => g.held.size === 3, 'three turns');
  assert.equal((await c.api('GET', `/api/topics/${c.id}`)).live.typing.length, 3);
  assert.match(prompts.Aysel1, /(Tural, Nigar|Nigar, Tural) are writing at the same moment/);
  g.held.get('Tural')();
  await wait(() => c.messages().length === 2, 'first answer');
  assert.deepEqual([c.authors().at(-1), c.council.live(c.id).typing.length], ['Tural', 2]);
  g.held.get('Nigar')();
  g.held.get('Aysel')();
  await c.idle();
  for (const name of ['Aysel', 'Tural', 'Nigar']) for (const other of ['Aysel', 'Tural', 'Nigar']) assert.match(prompts[name], new RegExp(`fikir-${other}`));
  assert.deepEqual(c.council.live(c.id).typing, []);
});

test('in parallel an agent called by two others gets one turn that names both', async (t) => {
  let asked = '';
  const c = await setup(t, (name, prompt) => {
    if (name !== 'Nigar') return say('@Nigar sən de');
    asked = prompt;
    return say('Dedim');
  });
  await c.api('PATCH', `/api/topics/${c.id}`, { turns: 'parallel' });
  await c.send('@Aysel @Tural başlayın');
  assert.equal(c.log.filter((l) => l.startsWith('Nigar')).length, 1);
  assert.match(asked, /(Aysel and Tural|Tural and Aysel) addressed you/);
});

test('in parallel a broken engine is reported once and only its members are asked again', async (t) => {
  let down = true;
  const c = await setup(t, (name) => say(`Mən ${name}`), { broken: (o) => down && o.schema.properties.action && o.provider === 'codex' });
  for (const name of ['Aysel', 'Tural']) await c.api('PATCH', `/api/agents/${c.agentId(name)}`, { provider: 'codex', model: 'gpt-x' });
  await c.api('PATCH', `/api/topics/${c.id}`, { turns: 'parallel' });
  await c.send('@all salam');
  assert.deepEqual(c.authors(), ['user', 'Nigar', 'system']);
  assert.equal(c.messages().at(-1).retry, true);
  down = false;
  await c.api('POST', `/api/topics/${c.id}/continue`);
  await c.idle();
  assert.deepEqual(c.authors().slice(3).sort(), ['Aysel', 'Tural']);
});

test('in parallel removing one member stops only that turn, and stop ends all of them', async (t) => {
  const g = gate();
  const c = await setup(t, (name, prompt, { signal }) => g.turn(name, say(name), signal));
  await c.api('PATCH', `/api/topics/${c.id}`, { turns: 'parallel' });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Başlayın' });
  await wait(() => g.held.size === 3, 'three turns');
  await c.api('DELETE', `/api/topics/${c.id}/members/${c.agentId('Aysel')}`);
  await wait(() => g.held.size === 2, 'two left');
  g.held.get('Tural')();
  await wait(() => c.authors().includes('Tural'), 'answer');
  await c.api('POST', `/api/topics/${c.id}/stop`);
  await c.idle();
  assert.deepEqual([g.held.size, c.authors()], [0, ['user', 'system', 'Tural']]);
});

/** A small pretend GitHub. `files` maps paths to contents, `ref` is the branch that exists. */
const github = (files, ref = 'HEAD') => ({
  json: async (url) => (url.includes(`/trees/${encodeURIComponent(ref)}?`) ? { tree: Object.entries(files).map(([path, text]) => ({ path, type: 'blob', mode: '100644', size: text.length })) } : null),
  text: async (url) => {
    const path = Object.keys(files).find((f) => url.endsWith(`/${ref}/${f}`));
    if (!path) throw new CodedError('skill_unreachable', { params: { detail: '404' } });
    return files[path];
  },
});
const md = (name) => `---\nname: ${name}\ndescription: ${name} \u2014 təsviri\n---\nMətn \u2014 ${name}`;

test('a skill folder on GitHub is added from its link, without scripts and neighbours', async (t) => {
  const files = { 'skills/pdf/SKILL.md': md('pdf'), 'skills/pdf/refs/a.md': 'A', 'skills/pdf/run.py': 'import os', 'skills/pdf/inner/SKILL.md': md('inner'), 'skills/other/SKILL.md': md('other') };
  const c = await setup(t, () => pass, { net: github(files, 'feature/x') });
  const url = 'https://github.com/o/r/tree/feature/x/skills/pdf';
  const first = await c.api('POST', '/api/skills', { url });
  assert.deepEqual(first.installed, ['pdf']);
  assert.deepEqual(fs.readdirSync(path.join(c.dir, 'skills', 'pdf')).sort(), ['SKILL.md', 'refs']);
  assert.doesNotMatch(fs.readFileSync(path.join(c.dir, 'skills', 'pdf', 'SKILL.md'), 'utf8'), /\u2014/);
  const info = first.skills.find((s) => s.slug === 'pdf');
  assert.deepEqual([info.origin, info.source], ['link', url]);
  files['skills/pdf/SKILL.md'] = md('pdf2');
  delete files['skills/pdf/refs/a.md'];
  assert.deepEqual((await c.api('POST', '/api/skills', { url: `${url}/SKILL.md`.replace('/tree/', '/blob/') })).installed, ['pdf']);
  assert.match(fs.readFileSync(path.join(c.dir, 'skills', 'pdf', 'SKILL.md'), 'utf8'), /pdf2/);
  assert.deepEqual(fs.readdirSync(path.join(c.dir, 'skills', 'pdf')), ['SKILL.md']);
});

test('a repository with several skills asks which ones, hidden copies do not count twice', async (t) => {
  const c = await setup(t, () => pass, { net: github({ '.claude/skills/a/SKILL.md': md('a'), 'skills/a/SKILL.md': md('a'), 'skills/b/SKILL.md': md('b'), 'README.md': 'x' }) });
  const { choices, installed } = await c.api('POST', '/api/skills', { url: 'github.com/o/r' });
  assert.equal(installed, undefined);
  assert.deepEqual(choices.map((x) => [x.id, x.name]), [['skills/a', 'a'], ['skills/b', 'b']]);
  assert.doesNotMatch(JSON.stringify(choices), /\u2014/);
  assert.deepEqual((await c.api('POST', '/api/skills', { url: 'github.com/o/r', pick: ['skills/b'] })).installed, ['b']);
  assert.deepEqual((await c.api('POST', '/api/skills', { url: 'npx skills add https://github.com/o/r --skill a' })).installed, ['a']);
});

test('useless and broken skill links say what is wrong', async (t) => {
  const net = github({ 'README.md': 'x' });
  const c = await setup(t, () => pass, { net: { ...net, text: async (url) => (url.includes('page') ? '<!doctype html><p>blog' : 'Sadə mətn\nikinci sətir') } });
  const code = async (url) => (await c.api('POST', '/api/skills', { url })).error?.code;
  assert.equal(await code('salam'), 'skill_link');
  assert.equal(await code('file:///etc/passwd'), 'skill_link');
  assert.equal(await code('https://github.com/o/r'), 'skill_none');
  assert.equal(await code('https://github.com/o/r/tree/yox/a'), 'skill_unreachable');
  assert.equal(await code('https://blog.az/page'), 'skill_none');
  const { installed, skills } = await c.api('POST', '/api/skills', { url: 'https://blog.az/guide.md' });
  assert.deepEqual([installed, skills.find((s) => s.slug === 'guide').description], [['guide'], 'Sadə mətn']);
});

test('skills picked while creating an agent are used without a search', async (t) => {
  const c = await setup(t, () => pass, { net: github({ 'SKILL.md': md('mine') }) });
  const [slug] = (await c.api('POST', '/api/skills', { url: 'o/mine' })).installed;
  const { agent } = await c.api('POST', '/api/agents', { name: 'Emin', specialty: 'law', skills: [slug, 'yoxdur'] });
  assert.deepEqual([agent.status, agent.skills.map((s) => s.slug)], ['ready', ['mine']]);
  const id = await c.open({ title: 'Yeni', agents: [{ name: 'Zəhra', specialty: 'law', skills: [slug] }] });
  assert.deepEqual([c.store.get(id).topic.status, c.book.get(c.agentId('Zəhra')).skills], ['ready', ['mine']]);
  // Later news about an agent always carries a higher number than an earlier answer.
  const again = (await c.api('PATCH', `/api/agents/${agent.id}`, { temper: 'skeptic' })).agent;
  assert.ok(again.seq > agent.seq);
});

test('a specialty is built from a name and a description, and agents can use it', async (t) => {
  let system = '';
  const searched = [];
  const c = await setup(t, (name, prompt, o) => { system = o.system; return say('Salam'); }, { catalog: {
    search: async (q) => { searched.push(q); return [{ id: 'o/r/good', skillId: 'good', name: 'good', installs: 5000 }]; },
    download: async () => [{ path: 'SKILL.md', contents: '---\nname: good\ndescription: useful\n---\nG' }],
  } });
  const { id } = await c.api('POST', '/api/specialties', { name: 'Arı baxımı', description: 'Pətəkləri qışdan çıxarmaq' });
  const item = () => c.specialties.list().find((s) => s.id === id);
  await wait(() => item().status === 'ready', 'specialty');
  assert.deepEqual([item().label, item().focus.az, item().icon, item().skills], [{ az: 'Arı baxımı', en: 'Beekeeping', ru: 'Пчеловодство' }, 'bal, arı', 'flower', ['good']]);
  assert.ok(searched.includes('bees'));
  assert.equal((await c.api('GET', '/api/state')).specialties[0].id, id);
  assert.equal((await c.api('POST', '/api/specialties', { name: 'ARI BAXIMI', description: 'x' })).error.code, 'specialty_exists');
  assert.equal((await c.api('POST', '/api/specialties', { name: 'Marketinq', description: 'x' })).error.code, 'specialty_exists');
  assert.equal((await c.api('POST', '/api/specialties', { name: 'Yeni', description: ' ' })).error.code, 'specialty_description');

  const topic = await c.open({ title: 'Arılar', agents: [{ name: 'Emin', specialty: id }] });
  const agent = c.book.get(c.agentId('Emin'));
  assert.deepEqual([agent.icon, agent.skills, agent.label.en], ['flower', ['good'], 'Beekeeping']);
  assert.match(system, /Your field, as Vugar describes it\nPətəkləri qışdan çıxarmaq/);
  await c.api('DELETE', `/api/specialties/${id}`);
  assert.deepEqual([c.specialties.list(), c.store.get(topic).topic.status, c.book.get(agent.id).label.en], [[], 'ready', 'Beekeeping']);
  assert.equal((await c.api('POST', '/api/agents', { name: 'Anar', specialty: id })).error.code, 'specialty_required');
});

test('a failed specialty can be retried and cannot be used before that', async (t) => {
  let down = true;
  const c = await setup(t, () => pass, { broken: (o) => down && o.schema.properties.icon });
  const { id } = await c.api('POST', '/api/specialties', { name: 'Arı baxımı', description: 'Pətəklər' });
  const item = () => c.specialties.list().find((s) => s.id === id);
  await wait(() => item().status === 'failed', 'failure');
  assert.equal(item().error.code, 'engine_login');
  assert.equal((await c.api('POST', '/api/agents', { name: 'Anar', specialty: id })).error.code, 'specialty_required');
  down = false;
  await c.api('POST', `/api/specialties/${id}/prepare`);
  await wait(() => item().status === 'ready', 'retry');
});

test('every icon a specialty can get is in the sprite', () => {
  const sprite = fs.readFileSync(new URL('../public/icons.svg', import.meta.url), 'utf8');
  for (const name of SPECIALTY_ICONS) assert.ok(sprite.includes(`id="${name}"`), name);
});

test('a reset erases messages, files and shown copies, and keeps members and settings', async (t) => {
  const prompts = [];
  const c = await setup(t, (name, prompt, o) => { prompts.push({ prompt, cwd: o.cwd }); return pass; });
  const { file } = (await (await fetch(`${c.base}/api/topics/${c.id}/files?name=a.txt`, { method: 'POST', body: 'A' })).json()).attachment;
  await c.send('Köhnə sirr 4411', { attachments: [file] });
  const unsent = (await (await fetch(`${c.base}/api/topics/${c.id}/files?name=b.txt`, { method: 'POST', body: 'B' })).json()).attachment.file;
  const other = await c.open({ title: 'Başqa', agentIds: [c.agentId('Aysel')] });
  await c.send('#Test bax', {}, other);
  assert.match(prompts.at(-1).prompt, /4411/);
  const copy = path.join(prompts.at(-1).cwd, 'refs', c.id);
  const before = c.messages().at(-1).id;
  const members = c.store.get(c.id).topic.members.length;

  assert.equal((await c.api('POST', `/api/topics/${c.id}/reset`)).status, 200);
  assert.deepEqual([c.messages().length, c.store.get(c.id).topic.members.length, c.store.get(c.id).topic.title], [0, members, 'Test']);
  assert.deepEqual([fs.readdirSync(c.store.path(c.id, 'files')), fs.existsSync(c.store.path(c.id, 'views')), fs.existsSync(copy)], [[], false, false]);
  assert.equal((await fetch(`${c.base}/files/${c.id}/${file}`)).status, 404);
  assert.equal((await c.send('x', { attachments: [unsent] })).error.code, 'attachment_missing');

  // The old reference must not open what is written after the reset.
  await c.send('Yeni sirr 5522');
  assert.ok(c.messages()[0].id > before);
  assert.doesNotMatch(prompts.at(-1).prompt, /4411/);
  await c.send('Bəs indi?', {}, other);
  assert.doesNotMatch(prompts.at(-1).prompt, /4411|5522/);
  assert.equal(new Store(path.join(c.dir, 'data')).get(c.id).messages.length, 1);
});

test('a reset stops whoever is answering', async (t) => {
  const g = gate();
  const c = await setup(t, (name, prompt, { signal }) => g.turn(name, say(name), signal));
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: 'Başlayın' });
  await wait(() => g.held.size === 1, 'turn');
  await c.api('POST', `/api/topics/${c.id}/reset`);
  await c.idle();
  assert.deepEqual([g.held.size, c.messages().length], [0, 0]);
});

test('an edited specialty reaches its agents, but skills changed by hand stay', async (t) => {
  let icon = 'flower';
  const c = await setup(t, () => pass, { net: github({ 'SKILL.md': md('mine') }), meta: () => ({ icon }) });
  const { id } = await c.api('POST', '/api/specialties', { name: 'Arı baxımı', description: 'Pətəklər' });
  const item = () => c.specialties.list().find((s) => s.id === id);
  await wait(() => item().status === 'ready', 'specialty');
  await c.api('POST', '/api/agents', { name: 'Emin', specialty: id });
  await c.api('POST', '/api/agents', { name: 'Zəhra', specialty: id });
  await wait(() => ['Emin', 'Zəhra'].every((n) => c.book.get(c.agentId(n)).status === 'ready'), 'agents');
  const [mine] = (await c.api('POST', '/api/skills', { url: 'o/mine' })).installed;
  await c.api('PATCH', `/api/agents/${c.agentId('Zəhra')}`, { skills: [mine, 'good'] });

  const edit = (body) => c.api('PATCH', `/api/specialties/${id}`, { name: 'Arı baxımı', description: 'Pətəklər', ...body });
  await edit({ name: 'Balçılıq', description: 'Bal sağımı', icon: 'droplets', focus: 'bal, şan', skills: [mine] });
  const agent = (name) => c.book.get(c.agentId(name));
  assert.deepEqual([item().label, item().focus.en, item().icon, item().skills], [{ az: 'Balçılıq', en: 'Balçılıq', ru: 'Balçılıq' }, 'bal, şan', 'droplets', [mine]]);
  assert.deepEqual([agent('Emin').label.az, agent('Emin').field, agent('Emin').icon, agent('Emin').skills], ['Balçılıq', 'Bal sağımı', 'droplets', [mine]]);
  assert.deepEqual([agent('Zəhra').label.az, agent('Zəhra').skills], ['Balçılıq', [mine, 'good']]);
  await c.api('POST', '/api/agents', { name: 'Anar', specialty: id });
  await wait(() => agent('Anar').status === 'ready', 'new agent');
  assert.deepEqual(agent('Anar').skills, [mine]);

  icon = 'leaf';
  await edit({ name: 'Balçılıq', description: 'Tamam başqa iş', ai: true });
  await wait(() => item().status === 'ready', 'redo');
  assert.deepEqual([item().icon, item().label.az, item().label.en, item().skills, agent('Emin').field, agent('Emin').skills], ['leaf', 'Balçılıq', 'Beekeeping', ['good'], 'Tamam başqa iş', ['good']]);

  assert.equal((await edit({ name: 'Marketinq' })).error.code, 'specialty_exists');
  assert.equal((await edit({ description: '' })).error.code, 'specialty_description');
  assert.equal((await c.api('PATCH', '/api/specialties/marketing', { name: 'x', description: 'y' })).error.code, 'specialty_missing');
});

test('a specialty cannot be edited while AI is working on it, and an edit by hand rescues a failed one', async (t) => {
  let release;
  let fail = true;
  const c = await setup(t, () => pass, { meta: () => (fail ? new Promise((resolve, reject) => { release = () => reject(new CodedError('engine_empty')); }) : {}) });
  const { id } = await c.api('POST', '/api/specialties', { name: 'Arı baxımı', description: 'Pətəklər' });
  await wait(() => release, 'work');
  const edit = () => c.api('PATCH', `/api/specialties/${id}`, { name: 'Arı baxımı', description: 'Yeni', icon: 'flower', skills: [] });
  assert.equal((await edit()).error.code, 'specialty_busy');
  release();
  await wait(() => c.specialties.list()[0].status === 'failed', 'failure');
  fail = false;
  await edit();
  assert.deepEqual([c.specialties.list()[0].status, c.specialties.list()[0].icon], ['ready', 'flower']);
  assert.equal((await c.api('POST', '/api/agents', { name: 'Anar', specialty: id })).status, 200);
});

test('the boss can be renamed, and agents and the boss cannot share a name', async (t) => {
  let system = '';
  const c = await setup(t, (name, prompt, o) => { system = o.system; return pass; });
  assert.equal((await c.api('PATCH', '/api/settings', { name: 'aysel Quliyeva' })).error.code, 'name_taken');
  assert.equal((await c.api('PATCH', '/api/settings', { name: ' <> ' })).error.code, 'name_required');
  assert.equal((await c.api('PATCH', '/api/settings', { name: '  Anna   Smith ' })).settings.name, 'Anna Smith');
  await c.send('Salam');
  assert.match(system, /Anna is the only human here/);
  assert.deepEqual((await c.api('GET', '/api/state')).boss, { id: 'user', name: 'Anna', fullName: 'Anna Smith' });
  assert.equal((await c.api('POST', '/api/agents', { name: 'ANNA', specialty: 'law' })).error.code, 'name_taken');
  await c.api('PATCH', '/api/settings', { name: 'Vugar Safarzada' });
});
