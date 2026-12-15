// Council: a complete server for tests, with a script in the place of the model.
// Author: Vugar Safarzada
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { CodedError } from '../lib/config.js';

export const wait = async (check, label) => {
  for (let i = 0; i < 300; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timeout: ${label}`);
};
export const say = (text, extra) => ({ action: 'message', text, replyTo: 0, reaction: 'none', ...extra });
export const pass = { action: 'pass', text: '', replyTo: 0, reaction: 'none' };

const PORTRAIT = '<svg viewBox="0 0 96 96"><rect width="96" height="96" fill="#fff"/><circle cx="48" cy="48" r="20"/><circle cx="40" cy="44" r="2"/><circle cx="56" cy="44" r="2"/></svg>';
const ENGINES = { claude: { ok: true, models: [] }, codex: { ok: true, models: [] } };

/** `script(name, prompt, options, log)` plays the part of the model. */
export async function setup(t, script, { catalog, net, meta, broken, judge, speakers, summary, agents = ['Aysel', 'Tural', 'Nigar'], brief = 'Açılış sözü' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-test-'));
  const log = [];
  let quiet = true;
  // Every call reports the same small bill, like the real engines do when they end.
  const run = async (options) => {
    try { return await answer(options); } finally { options.onUsage?.({ input: 100, cached: 40, output: 10 }); }
  };
  const answer = async (options) => {
    const props = options.schema.properties;
    if (broken?.(options)) throw new CodedError('engine_login', { fatal: true, params: { product: 'X', command: 'x' } });
    if (props.icon) return { label: { az: 'X', en: 'Beekeeping', ru: 'Пчеловодство' }, focus: { az: 'bal \u2014 arı', en: 'honey', ru: 'мёд' }, icon: 'flower', queries: ['bees'], ...(await meta?.()) };
    if (props.queries) return { queries: ['beekeeping'] };
    if (props.local) return { local: [], remote: ['o/r/good'] };
    if (props.body) return { slug: 'written', description: 'd', body: 'Body \u2014 text' };
    if (props.svg) return { svg: PORTRAIT };
    // Unless a test says otherwise, the chooser picks everybody and the summary is short.
    if (props.speakers) return { speakers: (await speakers?.(options, log)) ?? props.speakers.items.enum };
    if (props.summary) return { summary: (await summary?.(options, log)) ?? 'Xülasə' };
    if (props.evidence) return { evidence: '', steps: [], note: '', ...(await judge(options, log)) };
    if (quiet) return pass;
    const name = options.system.match(/^You are ([^,]+),/)[1];
    const mode = { addressed: /addressed you directly/, followup: /floor is open/, welcome: /just opened/, joined: /just added you/ };
    log.push(`${name}:${Object.keys(mode).find((k) => mode[k].test(options.prompt)) ?? 'open'}`);
    return { language: 'az', ...(await script(name, options.prompt, options, log)) };
  };
  const app = createApp({
    dataDir: path.join(dir, 'data'), skillsDir: path.join(dir, 'skills'), homeDir: dir, run, engines: async () => ENGINES, net,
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
