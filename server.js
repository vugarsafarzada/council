// Council: local web server. Serves the page, the JSON API, live events and the agents' tool endpoint.
// Author: Vugar Safarzada
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PORT, PUBLIC_DIR, DATA_DIR, SKILLS_DIR, HOME_DIR, BOSS, DEFAULT_NAME, CodedError } from './lib/config.js';
import { Store, Settings } from './lib/store.js';
import { AgentBook } from './lib/agents.js';
import { SpecialtyBook } from './lib/specialties.js';
import { SkillLibrary } from './lib/skills.js';
import { Toolbox } from './lib/mcp.js';
import { Council } from './lib/council.js';
import { runAgent, checkEngines } from './lib/engine.js';
import { saveStream, typeOf } from './lib/files.js';
import { GOAL_LENGTH } from './lib/goal.js';
import { Lessons, KINDS } from './lib/lessons.js';
import { ProgressLog } from './lib/progress.js';
import { listFolders, readChange, checkFolder } from './lib/workspace.js';
import { lineDiff, hunks } from './public/shared/diff.js';
import { LANGS, DEPTHS, TURNS, SPEAKERS, WINDOWS, fitWindow, FOLDER_ACCESS, REACTIONS, MAX_AGENTS } from './public/shared/catalog.js';

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
const PAGE_CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

const refuse = (status, code, params) => new CodedError(code, { status, params });

const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

async function readJson(req, max = 2_000_000) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw refuse(413, 'too_large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw refuse(400, 'bad_request'); }
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

/** Sends a file and supports byte ranges, which audio and video players need for seeking. */
function sendFile(req, res, file, headers) {
  const { size } = fs.statSync(file);
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else start = Math.max(0, size - Number(range[2]));
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  res.writeHead(status, { ...headers, 'accept-ranges': 'bytes', 'content-length': size ? end - start + 1 : 0, 'x-content-type-options': 'nosniff' });
  if (req.method === 'HEAD' || !size) return res.end();
  const stream = fs.createReadStream(file, { start, end });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

export function createApp({ dataDir = DATA_DIR, skillsDir = SKILLS_DIR, homeDir = HOME_DIR, run = runAgent, engines = checkEngines, catalog, net, sandbox, server = http.createServer() } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const settings = new Settings(dataDir);
  const store = new Store(dataDir);
  const library = new SkillLibrary(skillsDir, run, catalog, net);
  const toolbox = new Toolbox();
  const listeners = new Set();
  const uploads = new Map();
  const emit = (event) => {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of listeners) res.write(data);
  };
  library.onChange = () => emit({ type: 'skills', skills: library.list() });
  const specialties = new SpecialtyBook({ dir: dataDir, library, run, emit });
  const book = new AgentBook({ dir: dataDir, library, specialties, run, emit });
  specialties.onReady = (item, before) => book.followSpecialty(item, before);
  const lessons = new Lessons(dataDir, book.dir);
  const progress = new ProgressLog({ home: homeDir, lang: () => settings.value.lang });
  const council = new Council({ store, book, library, toolbox, settings, run, emit, port: () => server.address().port, hidden: dataDir, lessons, sandbox, progress });
  const later = (promise) => promise?.catch((error) => console.error(error));

  for (const { topic } of store.topics.values()) {
    // Nobody may be at the computer after a restart, so work on a goal goes on when the boss says so.
    if (topic.goal?.status === 'active') {
      Object.assign(topic.goal, { status: 'paused', reason: 'restarted' });
      store.saveTopic(topic.id);
    }
    if (topic.status === 'preparing') {
      Object.assign(topic, { status: 'failed', error: { code: 'restarted', params: {} } });
      store.saveTopic(topic.id);
    }
  }

  const need = (id) => store.get(id) ?? (() => { throw refuse(404, 'topic_missing'); })();
  const needReady = (id) => {
    const entry = need(id);
    if (entry.topic.status !== 'ready') throw refuse(409, 'topic_not_ready');
    return entry;
  };

  const folderFrom = (body) => {
    if (!FOLDER_ACCESS.some((x) => x.id === body?.access)) throw refuse(400, 'bad_request');
    return { path: checkFolder(body.path, council.hidden), access: body.access, commands: body.commands === 'auto' ? 'auto' : 'ask' };
  };

  /** Everything is checked before the first agent is created, so a refused form leaves nothing behind. */
  function createTopic(body) {
    const title = clip(body.title, 120).replace(/\s+/g, ' ');
    if (!title) throw refuse(400, 'title_required');
    const existing = [...new Set(Array.isArray(body.agentIds) ? body.agentIds : [])].map((id) => book.need(id));
    const fresh = Array.isArray(body.agents) ? body.agents : [];
    if (!existing.length && !fresh.length) throw refuse(400, 'members_required');
    if (existing.length + fresh.length > MAX_AGENTS) throw refuse(400, 'too_many_members', { max: MAX_AGENTS });
    const workspace = body.workspace ? folderFrom(body.workspace) : null;
    const drafts = [];
    for (const raw of fresh) drafts.push(book.draft(raw, drafts.map((d) => d.name)));
    const agents = [...existing, ...drafts.map((d) => book.create(d))];
    const now = new Date().toISOString();
    return store.create({
      title, brief: clip(body.brief, 20_000), status: 'preparing', author: BOSS.fullName,
      depth: DEPTHS.some((d) => d.id === body.depth) ? body.depth : 'normal',
      turns: TURNS.some((x) => x.id === body.turns) ? body.turns : TURNS[0].id,
      members: agents.map((a) => ({ agentId: a.id, since: 0, joinedAt: now })),
      ...(workspace ? { workspace } : {}),
    });
  }

  const routes = [
    ['GET', /^\/api\/state$/, async () => {
      // The slow check comes first. Everything after it is one snapshot, so no event falls between its parts.
      const [installed, boxed] = await Promise.all([engines(), council.sandbox()]);
      return { boss: BOSS, fresh: settings.fresh, named: Boolean(settings.value.name || DEFAULT_NAME), settings: settings.value, topics: store.list(), sandbox: boxed, waiting: store.list().filter((x) => council.live(x.id).approvals.length).map((x) => x.id), agents: [...book.agents.values()].map((a) => book.view(a)), skills: library.list(), specialties: specialties.list(), engines: installed };
    }],
    ['PATCH', /^\/api\/settings$/, async (req) => {
      const body = await readJson(req);
      const patch = {};
      if ('lang' in body) {
        if (!LANGS.some((x) => x.id === body.lang)) throw refuse(400, 'bad_request');
        patch.lang = body.lang;
      }
      if ('name' in body) patch.name = book.checkBossName(body.name);
      settings.set(patch);
      emit({ type: 'settings', settings: settings.value, boss: BOSS });
      return { settings: settings.value };
    }],

    ['POST', /^\/api\/skills$/, async (req) => {
      const { url, pick } = await readJson(req);
      const result = await library.addFromLink(clip(url, 2000), Array.isArray(pick) ? pick : null);
      return { ...result, skills: library.list() };
    }],

    ['POST', /^\/api\/specialties$/, async (req) => {
      const body = await readJson(req);
      const { id } = specialties.create(body, book.checkEngine(body), settings.value.lang);
      later(specialties.prepare(id));
      return { id, specialties: specialties.list() };
    }],
    ['PATCH', /^\/api\/specialties\/([\w-]+)$/, async (req, id) => {
      const body = await readJson(req);
      const again = specialties.update(id, body, { engine: book.checkEngine(body), skills: Array.isArray(body.skills) ? book.checkSkills(body.skills) : null, lang: settings.value.lang });
      if (again) later(specialties.prepare(id));
      return { id, specialties: specialties.list() };
    }],
    ['POST', /^\/api\/specialties\/([\w-]+)\/prepare$/, (req, id) => { specialties.need(id); later(specialties.prepare(id)); return { ok: true }; }],
    ['DELETE', /^\/api\/specialties\/([\w-]+)$/, (req, id) => { specialties.remove(id); return { ok: true }; }],

    ['POST', /^\/api\/agents$/, async (req) => {
      const agent = book.create(book.draft(await readJson(req)));
      later(book.prepare(agent.id));
      return { agent: book.view(agent) };
    }],
    ['POST', /^\/api\/agents\/([\w-]+)\/duplicate$/, async (req, id) => {
      const body = await readJson(req);
      const parts = Array.isArray(body.parts) ? body.parts : [];
      const agent = book.duplicate(id, { name: body.name, parts });
      if (parts.includes('lessons') && lessons.copy(id, agent)) emit({ type: 'lessons', agentId: agent.id });
      later(book.prepare(agent.id));
      return { agent: book.view(agent) };
    }],
    ['PATCH', /^\/api\/agents\/([\w-]+)$/, async (req, id) => ({ agent: book.view(book.update(id, await readJson(req))) })],
    ['DELETE', /^\/api\/agents\/([\w-]+)$/, (req, id) => { council.removeAgent(id); return { ok: true }; }],
    ['POST', /^\/api\/agents\/([\w-]+)\/prepare$/, (req, id) => { book.need(id); later(book.prepare(id)); return { ok: true }; }],
    ['POST', /^\/api\/agents\/([\w-]+)\/avatar$/, async (req, id) => { await book.redraw(id); return { ok: true }; }],
    ['POST', /^\/api\/agents\/([\w-]+)\/photo$/, async (req, id, url) => ({ agent: book.view(await book.setPhoto(id, url.searchParams.get('name'), req)) })],
    ['POST', /^\/api\/agents\/([\w-]+)\/mcp$/, async (req, id) => ({ server: book.saveMcp(id, await readJson(req)).id })],
    ['PUT', /^\/api\/agents\/([\w-]+)\/mcp\/([\w-]+)$/, async (req, id, serverId) => ({ server: book.saveMcp(id, await readJson(req), serverId).id })],
    ['DELETE', /^\/api\/agents\/([\w-]+)\/mcp\/([\w-]+)$/, (req, id, serverId) => { book.removeMcp(id, serverId); return { ok: true }; }],
    ['POST', /^\/api\/agents\/([\w-]+)\/mcp\/([\w-]+)\/test$/, async (req, id, serverId) => { await book.testMcp(id, serverId); return { ok: true }; }],

    ['POST', /^\/api\/topics$/, async (req) => {
      const topic = createTopic(await readJson(req));
      council.logCreated(topic.id);
      later(council.open(topic.id));
      return { topic };
    }],
    ['GET', /^\/api\/topics\/([\w-]+)$/, (req, id) => ({ ...need(id), live: council.live(id) })],
    ['PATCH', /^\/api\/topics\/([\w-]+)$/, async (req, id) => {
      const { topic } = need(id);
      const body = await readJson(req);
      const before = { ...topic };
      if ('title' in body) topic.title = clip(body.title, 120).replace(/\s+/g, ' ') || topic.title;
      if (DEPTHS.some((d) => d.id === body.depth)) topic.depth = body.depth;
      if (TURNS.some((x) => x.id === body.turns)) topic.turns = body.turns;
      if (SPEAKERS.some((x) => x.id === body.speakers)) topic.speakers = body.speakers;
      if (fitWindow(body.recent)) topic.recent = fitWindow(body.recent);
      council.saveTopic(id);
      if (before.title !== topic.title) council.logBoss(id, 'renamed', { from: before.title, to: topic.title });
      const settingsLog = [['depth', DEPTHS], ['turns', TURNS], ['speakers', SPEAKERS], ['recent', WINDOWS]];
      for (const [key, list] of settingsLog) {
        if (before[key] === topic[key]) continue;
        const value = list.find((x) => x.id === topic[key])?.label ?? progress.t('window_n', { n: topic[key] });
        council.logBoss(id, 'setting', { name: progress.t(key === 'recent' ? 'window' : key), value: progress.tr(value) });
      }
      return { topic };
    }],
    ['DELETE', /^\/api\/topics\/([\w-]+)$/, (req, id) => { need(id); council.remove(id); return { ok: true }; }],
    ['POST', /^\/api\/topics\/([\w-]+)\/reset$/, (req, id) => {
      needReady(id);
      for (const key of uploads.keys()) if (key.startsWith(`${id}/`)) uploads.delete(key);
      council.reset(id);
      return { ok: true };
    }],
    ['GET', /^\/api\/folders$/, (req, url) => listFolders(url.searchParams.get('path'))],
    ['PUT', /^\/api\/topics\/([\w-]+)\/workspace$/, async (req, id) => {
      needReady(id);
      council.setWorkspace(id, folderFrom(await readJson(req)));
      return { ok: true };
    }],
    ['DELETE', /^\/api\/topics\/([\w-]+)\/workspace$/, (req, id) => { needReady(id); council.setWorkspace(id, null); return { ok: true }; }],
    ['POST', /^\/api\/topics\/([\w-]+)\/approvals\/([\w-]+)$/, async (req, id, approval) => {
      needReady(id);
      const body = await readJson(req);
      council.answer(id, approval, { allow: body.allow === true, always: body.always === true });
      return { ok: true };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/processes\/([\w-]+)\/stop$/, (req, id, process) => {
      needReady(id);
      const item = council.background.find(id, process);
      if (item?.code === null) council.logBoss(id, 'process_stopped', { command: item.command });
      council.background.stop(id, process);
      return { ok: true };
    }],
    ['GET', /^\/api\/topics\/([\w-]+)\/changes\/([\w-]+)$/, (req, id, change) => {
      need(id);
      const { path: name, before, after } = readChange(store.path(id, 'changes'), change);
      const binary = [before, after].some((data) => data?.subarray(0, 4000).includes(0));
      return { path: name, binary, hunks: binary ? [] : hunks(lineDiff(before?.toString('utf8') ?? '', after?.toString('utf8') ?? '')) };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/changes\/([\w-]+)\/undo$/, (req, id, change) => { needReady(id); council.undo(id, change); return { ok: true }; }],
    ['POST', /^\/api\/topics\/([\w-]+)\/members$/, async (req, id) => {
      const { topic } = needReady(id);
      const { agentId, shareHistory } = await readJson(req);
      if (topic.members.length >= MAX_AGENTS) throw refuse(400, 'too_many_members', { max: MAX_AGENTS });
      council.addMember(id, agentId, shareHistory === true);
      return { ok: true };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/members\/([\w-]+)\/history$/, (req, id, agentId) => { needReady(id); council.shareHistory(id, agentId); return { ok: true }; }],
    ['DELETE', /^\/api\/topics\/([\w-]+)\/members\/([\w-]+)$/, (req, id, agentId) => { needReady(id); council.removeMember(id, agentId); return { ok: true }; }],
    ['POST', /^\/api\/topics\/([\w-]+)\/files$/, async (req, id, url) => {
      needReady(id);
      const attachment = await saveStream(store.path(id, 'files'), url.searchParams.get('name'), req);
      uploads.set(`${id}/${attachment.file}`, attachment);
      return { attachment };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/messages$/, async (req, id) => {
      const { messages } = needReady(id);
      const body = await readJson(req);
      const text = clip(body.text, 50_000);
      const files = (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 10).map((file) => {
        const attachment = uploads.get(`${id}/${file}`);
        if (!attachment) throw refuse(400, 'attachment_missing');
        return attachment;
      });
      if (!text && !files.length) throw refuse(400, 'message_empty');
      const goal = body.goal === true;
      if (goal && !text) throw refuse(400, 'goal_empty');
      if (goal && text.length > GOAL_LENGTH) throw refuse(400, 'goal_long', { max: GOAL_LENGTH });
      if (goal && !council.members(id).length) throw refuse(400, 'members_required');
      files.forEach((f) => uploads.delete(`${id}/${f.file}`));
      const replyTo = messages.some((m) => m.id === body.replyTo) ? body.replyTo : null;
      return { message: council.fromBoss(id, { text, attachments: files, replyTo, refs: Array.isArray(body.refs) ? body.refs : [], goal }) };
    }],
    ['GET', /^\/api\/lessons$/, (req, url) => {
      const agentId = url.searchParams.get('agent');
      if (agentId) book.need(agentId);
      return { lessons: lessons.list(agentId || null) };
    }],
    ['POST', /^\/api\/lessons$/, async (req) => {
      const body = await readJson(req);
      const agent = body.agentId ? book.need(body.agentId) : null;
      if (!clip(body.text, 600)) throw refuse(400, 'lesson_empty');
      const lesson = lessons.add(agent, { topic: '-', kind: KINDS.includes(body.kind) ? body.kind : 'preference', source: `${BOSS.name}, by hand`, text: body.text });
      if (!lesson) throw refuse(409, 'lesson_exists');
      emit({ type: 'lessons', agentId: agent?.id ?? null });
      return { lesson };
    }],
    ['DELETE', /^\/api\/lessons\/([0-9a-f]{10})$/, (req, lessonId, url) => {
      const agentId = url.searchParams.get('agent') || null;
      if (agentId) book.need(agentId);
      if (!lessons.remove(agentId, lessonId)) throw refuse(404, 'lesson_missing');
      emit({ type: 'lessons', agentId });
      return { ok: true };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/lessons\/([\w-]+)$/, async (req, id, requestId) => {
      needReady(id);
      const body = await readJson(req);
      council.answerLesson(id, requestId, { save: body.save === true, text: typeof body.text === 'string' ? body.text : undefined });
      return { ok: true };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/rewind$/, async (req, id) => {
      needReady(id);
      const body = await readJson(req);
      const { message, failed } = await council.rewind(id, Number(body.messageId), { files: body.files === true });
      // The files of the message go back into the message box, so they count as uploaded again.
      for (const attachment of message.attachments) uploads.set(`${id}/${attachment.file}`, attachment);
      return { message, failed };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/goal\/(pause|resume)$/, (req, id, action) => {
      needReady(id);
      if (action === 'pause') council.pauseGoal(id);
      else council.resumeGoal(id);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/topics\/([\w-]+)\/goal$/, (req, id) => { needReady(id); council.removeGoal(id); return { ok: true }; }],
    ['POST', /^\/api\/topics\/([\w-]+)\/reactions$/, async (req, id) => {
      need(id);
      const body = await readJson(req);
      if (!REACTIONS.some((r) => r.id === body.reaction)) throw refuse(400, 'bad_request');
      const message = store.react(id, body.messageId, body.reaction, BOSS.id, true);
      if (!message) throw refuse(404, 'message_missing');
      council.logReaction(id, BOSS.id, message.id, body.reaction, message.reactions[body.reaction]?.includes(BOSS.id));
      emit({ type: 'update', topicId: id, message });
      return { message };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/continue$/, (req, id) => {
      needReady(id);
      council.logBoss(id, 'resumed');
      council.resume(id);
      return { ok: true };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/stop$/, (req, id) => {
      needReady(id);
      council.logBoss(id, 'stopped');
      council.stop(id);
      return { ok: true };
    }],
    ['POST', /^\/api\/topics\/([\w-]+)\/prepare$/, (req, id) => {
      const { topic } = need(id);
      if (topic.status === 'failed') later(council.open(id));
      return { ok: true };
    }],
  ];

  async function handle(req, res) {
    // Only this computer may talk to the server, and only from its own page.
    const host = req.headers.host ?? '';
    if (!['localhost', '127.0.0.1'].includes(host.replace(/:\d+$/, ''))) throw refuse(403, 'forbidden');
    // The path is appended, not resolved: "//evil.example/api" would otherwise replace our origin and pass the check below.
    const url = req.url.startsWith('/') ? URL.parse(`http://${host}${req.url}`) : null;
    if (!url) throw refuse(400, 'bad_request');
    if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin && req.headers.origin !== url.origin) throw refuse(403, 'forbidden');

    if (url.pathname.startsWith('/mcp/')) {
      if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); return res.end(); }
      const message = await readJson(req, 10_000_000);
      // A command can take minutes. A stream that keeps sending something is not given up by the other side.
      if (message?.method === 'tools/call' && /text\/event-stream/.test(req.headers.accept ?? '') && toolbox.turns.has(url.pathname.slice(5))) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.flushHeaders();
        const beat = setInterval(() => res.write(': \n\n'), 15_000);
        try {
          const answer = await toolbox.handle(url.pathname.slice(5), message);
          return res.end(answer ? `event: message\ndata: ${JSON.stringify(answer)}\n\n` : '');
        } finally {
          clearInterval(beat);
        }
      }
      const answer = await toolbox.handle(url.pathname.slice(5), message);
      if (answer === undefined) throw refuse(404, 'not_found');
      if (answer === null) { res.writeHead(202); return res.end(); }
      return sendJson(res, 200, answer);
    }

    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      listeners.add(res);
      const beat = setInterval(() => res.write(': \n\n'), 20_000);
      res.on('close', () => { clearInterval(beat); listeners.delete(res); });
      return;
    }

    for (const [method, pattern, action] of routes) {
      const match = url.pathname.match(pattern);
      if (match && method === req.method) return sendJson(res, 200, await action(req, ...match.slice(1), url));
    }

    if (!['GET', 'HEAD'].includes(req.method)) throw refuse(404, 'not_found');

    const media = url.pathname.match(/^\/files\/([\w-]+)\/([\w-]+(?:\.[a-z0-9]{1,8})?)$/);
    if (media) {
      need(media[1]);
      const file = store.path(media[1], 'files', media[2]);
      if (!fs.existsSync(file)) throw refuse(404, 'not_found');
      const { mime, kind } = typeOf(media[2]);
      const name = encodeURIComponent(url.searchParams.get('name') || media[2]);
      const inline = kind !== 'file' && !url.searchParams.has('download');
      const headers = { 'content-type': mime, 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`, 'cache-control': 'private, max-age=31536000, immutable' };
      // An SVG opened on its own must not be able to run scripts. The browser PDF viewer needs no sandbox.
      if (kind !== 'pdf') headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox";
      return sendFile(req, res, file, headers);
    }

    const portrait = url.pathname.match(/^\/avatars\/([\w-]+)\/([\w-]+\.(?:svg|png|jpe?g|webp))$/);
    if (portrait) {
      const file = book.path(portrait[1], portrait[2]);
      if (!book.get(portrait[1]) || !fs.existsSync(file)) throw refuse(404, 'not_found');
      return sendFile(req, res, file, { 'content-type': typeOf(portrait[2]).mime, 'cache-control': 'private, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'; sandbox" });
    }

    const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1);
    const file = path.join(PUBLIC_DIR, relative);
    if (!file.startsWith(PUBLIC_DIR + path.sep) || path.basename(file).startsWith('.') || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw refuse(404, 'not_found');
    const headers = { 'content-type': STATIC_TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' };
    if (relative === 'index.html') headers['content-security-policy'] = PAGE_CSP;
    sendFile(req, res, file, headers);
  }

  server.on('request', (req, res) => {
    handle(req, res).catch((error) => {
      const status = error.status ?? (error instanceof URIError ? 400 : 500);
      if (status === 500) console.error(error);
      if (res.headersSent) return res.destroy();
      sendJson(res, status, { error: { code: error instanceof CodedError ? error.code : 'server', params: error.params ?? {} } });
      req.resume();
    });
  });
  return { server, council, store, book, specialties, library, toolbox };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const server = http.createServer();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Council may already be running, or choose another port: PORT=4800 npm start` : error.message);
    process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', async () => {
    // Opening the data folder also cleans it up, so a second start must fail on the busy port before it gets there.
    createApp({ server });
    console.log(`Council is ready: http://localhost:${PORT}`);
    const engines = await checkEngines();
    console.log(`Claude Code: ${engines.claude.version ?? 'not found'}`);
    console.log(`Codex: ${engines.codex.version ?? 'not found'}`);
  });
}
