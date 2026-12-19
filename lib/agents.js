// Council: the subagents themselves. They live outside topics and can join many of them.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TEMPERS, TEMPER_LENGTH, EFFORTS, PROVIDERS, MAX_SKILLS } from '../public/shared/catalog.js';
import { isReservedName } from '../public/shared/text.js';
import { BOSS, CodedError } from './config.js';
import { writeJson } from './store.js';
import { saveStream, saveText } from './files.js';
import { drawAvatar } from './avatar.js';
import { probeMcp } from './mcp-client.js';

/** What can come along when an agent is duplicated. The specialty always does. */
export const DUPLICATE_PARTS = ['temper', 'engine', 'skills', 'instructions', 'mcp', 'avatar', 'lessons'];

const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const same = (a, b) => a.toLocaleLowerCase('az') === b.toLocaleLowerCase('az');
const english = (value) => value?.en ?? value ?? '';

/**
 * Splits a command line the way a shell would, without running one. Quotes may start inside a word (--dir="a b")
 * and a space may be escaped (My\ Docs). Other backslashes stay, because Windows paths are full of them.
 */
export function splitCommand(line) {
  const words = String(line).match(/(?:"(?:\\.|[^"\\])*"|'[^']*'|\\[\s"']|\S)+/g) ?? [];
  return words.map((word) => word.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'|\\([\s"'])/g,
    (_, double, single, escaped) => (double !== undefined ? double.replace(/\\(["\\$`])/g, '$1') : single ?? escaped)));
}
const joinCommand = (words) => words.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : JSON.stringify(w))).join(' ');

/** A full table of new agents would start sixteen model runs at once, so they take turns. */
function limit(max) {
  let active = 0;
  const waiting = [];
  return async (job) => {
    // A finished job hands its place over directly, so nobody can slip in between.
    if (active >= max) await new Promise((go) => waiting.push(go));
    else active++;
    try { return await job(); } finally { if (waiting.length) waiting.shift()(); else active--; }
  };
}

export class AgentBook {
  constructor({ dir, library, specialties, run, emit }) {
    Object.assign(this, { dir: path.join(dir, 'agents'), library, specialties, run, emit });
    this.agents = new Map();
    this.jobs = new Map();
    this.steps = {};
    this.drawing = new Map();
    this.skillQueue = limit(3);
    this.portraitQueue = limit(3);
    // Numbers every view of an agent, so a browser never replaces news with an answer that was sent earlier.
    this.views = Date.now();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const id of fs.readdirSync(this.dir)) {
      if (id.startsWith('.')) continue;
      try {
        const agent = JSON.parse(fs.readFileSync(this.path(id, 'agent.json'), 'utf8'));
        // A restart cuts off the preparation, also for agents still in the queue, so they ask for a retry instead of hanging.
        if (['new', 'preparing'].includes(agent.status)) Object.assign(agent, { status: 'failed', error: { code: 'restarted', params: {} } });
        this.agents.set(id, agent);
      } catch (error) {
        console.warn(`Could not read agent ${id}: ${error.message}`);
      }
    }
  }

  path(id, ...rest) { return path.join(this.dir, id, ...rest); }
  get(id) { return this.agents.get(id); }
  need(id) {
    const agent = this.get(id);
    if (!agent || agent.deleted) throw new CodedError('agent_missing', { status: 404 });
    return agent;
  }
  active() { return [...this.agents.values()].filter((a) => !a.deleted); }
  names() { return new Map([[BOSS.id, BOSS.name], ...[...this.agents.values()].map((a) => [a.id, a.name])]); }
  engine(agent) { return { provider: agent.provider, model: agent.model, effort: agent.effort }; }

  /** What the browser gets. Secrets of MCP servers never leave the server again. */
  view(agent) {
    const { mcp, skills, ...rest } = agent;
    const hide = (list) => (list ?? []).map(({ key }) => ({ key, saved: true }));
    return {
      ...rest, seq: ++this.views, step: this.steps[agent.id] ?? null, drawing: this.drawing.has(agent.id),
      skills: skills.filter((s) => this.library.has(s)).map((s) => this.library.info(s)),
      mcp: mcp.map((s) => ({
        id: s.id, name: s.name, type: s.type, enabled: s.enabled, tools: s.tools ?? null,
        ...(s.type === 'http' ? { url: s.url, headers: hide(s.headers) } : { commandLine: joinCommand([s.command, ...s.args]), env: hide(s.env) }),
      })),
    };
  }

  save(agent) {
    writeJson(this.path(agent.id, 'agent.json'), agent, 0o600);
    this.emit({ type: 'agent', agent: this.view(agent) });
  }

  checkName(raw, selfId = null) {
    const name = clip(raw, 24).replace(/[^\p{L}\p{N} -]/gu, '').replace(/\s+/g, ' ').trim();
    if (!name) throw new CodedError('name_required');
    if (same(name, BOSS.name) || isReservedName(name) || this.active().some((a) => a.id !== selfId && same(a.name, name))) throw new CodedError('name_taken', { params: { name } });
    return name;
  }

  /** The boss's own name. Its first word is what agents write after @, so no agent may have it. */
  checkBossName(raw) {
    const name = clip(raw, 60).replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim();
    const first = name.split(' ')[0];
    if (!/[\p{L}\p{N}]/u.test(first)) throw new CodedError('name_required');
    if (isReservedName(first) || this.active().some((a) => same(a.name, first))) throw new CodedError('name_taken', { params: { name: first } });
    return name;
  }

  checkEngine(raw, current = { provider: 'claude', model: 'opus', effort: 'low' }) {
    const provider = PROVIDERS.some((p) => p.id === raw.provider) ? raw.provider : current.provider;
    const model = clip(raw.model, 80) || current.model;
    if (!/^[\w.:/-]+$/.test(model)) throw new CodedError('bad_request');
    return { provider, model, effort: raw.effort in EFFORTS ? raw.effort : current.effort };
  }

  /** A character written by the boss is required when an agent is created with it, and kept when another one is chosen later. */
  checkTemper(raw, current, strict = false) {
    const temper = TEMPERS.some((t) => t.id === raw.temper) ? raw.temper : current.temper;
    const temperText = 'temperText' in raw ? clip(raw.temperText, TEMPER_LENGTH) : current.temperText ?? '';
    if (strict && temper === 'custom' && !temperText) throw new CodedError('temper_text');
    return { temper, temperText };
  }

  /** Adds the tokens of one turn to the total of an agent. */
  addUsage(id, usage) {
    const agent = this.get(id);
    if (!agent) return;
    const total = agent.usage ?? {};
    for (const k of ['input', 'cached', 'output']) total[k] = (total[k] ?? 0) + (usage[k] ?? 0);
    total.calls = (total.calls ?? 0) + 1;
    agent.usage = total;
    this.save(agent);
  }

  checkSkills(list) {
    const known = new Set(this.library.list().map((s) => s.slug));
    const skills = [...new Set(Array.isArray(list) ? list : [])].filter((s) => known.has(s));
    if (skills.length > MAX_SKILLS) throw new CodedError('too_many_skills', { params: { max: MAX_SKILLS } });
    return skills;
  }

  /** Checks one new agent without saving it, so a whole topic can be refused before anything is created. */
  draft(raw, taken = []) {
    const preset = this.specialties.get(raw?.specialty);
    const label = preset?.label ?? clip(raw?.label, 60);
    if (!label) throw new CodedError('specialty_required');
    const name = this.checkName(raw.name);
    if (taken.some((n) => same(n, name))) throw new CodedError('name_taken', { params: { name } });
    return {
      name, label, specialty: preset?.id ?? 'custom', icon: preset?.icon ?? 'sparkles', focus: preset?.focus ?? clip(raw.focus, 200),
      // What the boss wrote about the specialty. The agent keeps it even if the specialty is deleted later.
      ...(preset?.description ? { field: preset.description } : {}),
      ...this.checkTemper(raw, { temper: TEMPERS[0].id, temperText: '' }, true), ...this.checkEngine(raw), skills: this.checkSkills(raw.skills),
    };
  }

  create(draft) {
    const agent = {
      id: `ag-${randomUUID().slice(0, 8)}`, createdAt: new Date().toISOString(), tone: this.agents.size, ...draft,
      // Hand-picked skills need no search, so such an agent can join a topic right away.
      instructions: '', mcp: [], avatar: null, status: draft.skills.length ? 'ready' : 'new', error: null,
    };
    fs.mkdirSync(this.path(agent.id), { recursive: true });
    this.agents.set(agent.id, agent);
    this.save(agent);
    return agent;
  }

  /**
   * A new agent made from an existing one. The specialty always comes along. `parts` picks the rest:
   * temper, engine, skills, instructions, mcp (with its secrets, they stay on this computer) and avatar.
   * The learning log is copied by the caller, because it belongs to Lessons.
   */
  duplicate(id, { name, parts = [] } = {}) {
    const source = this.need(id);
    const take = new Set(DUPLICATE_PARTS.filter((p) => parts.includes(p)));
    const copy = structuredClone(source);
    const agent = this.create({
      name: this.checkName(name), label: copy.label, specialty: copy.specialty, icon: copy.icon, focus: copy.focus,
      ...(copy.field ? { field: copy.field } : {}),
      ...(take.has('temper') ? { temper: copy.temper, temperText: copy.temperText ?? '' } : { temper: TEMPERS[0].id, temperText: '' }),
      ...(take.has('engine') ? this.engine(copy) : this.checkEngine({})),
      skills: take.has('skills') ? this.checkSkills(copy.skills) : [],
    });
    if (take.has('instructions')) agent.instructions = copy.instructions ?? '';
    if (take.has('mcp')) agent.mcp = copy.mcp.map((s) => ({ ...s, id: randomUUID().slice(0, 8) }));
    if (take.has('avatar') && source.avatar?.file && fs.existsSync(this.path(id, source.avatar.file))) {
      fs.copyFileSync(this.path(id, source.avatar.file), this.path(agent.id, source.avatar.file));
      agent.avatar = { ...source.avatar };
    }
    this.save(agent);
    return agent;
  }

  update(id, body) {
    const agent = this.need(id);
    const next = {};
    if ('name' in body) next.name = this.checkName(body.name, id);
    if (agent.specialty === 'custom' && 'label' in body) next.label = clip(body.label, 60) || agent.label;
    if (agent.specialty === 'custom' && 'focus' in body) next.focus = clip(body.focus, 200);
    if ('temper' in body || 'temperText' in body) Object.assign(next, this.checkTemper(body, agent));
    if ('provider' in body || 'model' in body || 'effort' in body) Object.assign(next, this.checkEngine(body, agent));
    if ('instructions' in body) next.instructions = clip(body.instructions, 20_000);
    if (Array.isArray(body.skills)) next.skills = this.checkSkills(body.skills);
    Object.assign(agent, next);
    if (next.skills?.length && agent.status === 'failed') Object.assign(agent, { status: 'ready', error: null });
    this.save(agent);
    return agent;
  }

  /**
   * Passes an edited specialty on to the agents that have it. Skills follow only where nobody changed them:
   * `before` is what the specialty used to give.
   */
  followSpecialty(specialty, before) {
    const key = (list) => [...list].sort().join('\n');
    for (const agent of this.active().filter((a) => a.specialty === specialty.id)) {
      Object.assign(agent, { label: specialty.label, focus: specialty.focus, icon: specialty.icon, field: specialty.description });
      if (before.length && specialty.skills.length && key(agent.skills) === key(before)) agent.skills = [...specialty.skills];
      this.save(agent);
    }
  }

  /** The record stays so old messages keep their author, but everything private is erased. */
  remove(id) {
    const agent = this.need(id);
    this.jobs.get(id)?.controller.abort(new Error('removed'));
    this.drawing.get(id)?.abort(new Error('removed'));
    Object.assign(agent, { deleted: true, instructions: '', mcp: [], skills: [] });
    this.save(agent);
  }

  // Preparation

  /** Finds skills and draws a portrait. Safe to call any time: it does only what is missing. */
  prepare(id) {
    const agent = this.need(id);
    if (!agent.avatar) this.redraw(id).catch(() => {});
    if (agent.status === 'ready') return Promise.resolve(agent);
    if (!this.jobs.has(id)) {
      // A retry may have to wait for its turn, and meanwhile it must not look like the old failure.
      if (agent.status === 'failed') {
        Object.assign(agent, { status: 'new', error: null });
        this.save(agent);
      }
      const controller = new AbortController();
      const promise = this.skillQueue(() => this.findSkills(agent, controller.signal)).finally(() => this.jobs.delete(id));
      this.jobs.set(id, { promise, controller });
    }
    return this.jobs.get(id).promise;
  }

  async findSkills(agent, signal) {
    if (agent.deleted) return agent;
    const step = (stage, detail = '') => {
      this.steps[agent.id] = { stage, detail };
      this.emit({ type: 'step', agentId: agent.id, stage, detail });
    };
    Object.assign(agent, { status: 'preparing', error: null });
    this.save(agent);
    try {
      const skills = agent.skills.length ? agent.skills : await this.library.prepare({ ...agent, label: english(agent.label), focus: agent.field ?? english(agent.focus), queries: this.specialties.get(agent.specialty)?.queries }, this.engine(agent), { step, signal });
      // Skills picked by hand while the search was running win over its result.
      if (!agent.deleted) Object.assign(agent, { status: 'ready', skills: agent.skills.length ? agent.skills : skills });
    } catch (error) {
      if (agent.deleted) return agent;
      console.error(`Finding skills (${agent.name}):`, error.message);
      Object.assign(agent, { status: 'failed', error: error instanceof CodedError ? { code: error.code, params: error.params } : { code: 'skills_failed', params: {} } });
    } finally {
      delete this.steps[agent.id];
    }
    this.save(agent);
    return agent;
  }

  setAvatar(agent, kind, file) {
    const old = agent.avatar?.file;
    agent.avatar = { kind, file };
    if (old) fs.rmSync(this.path(agent.id, old), { force: true });
  }

  async redraw(id) {
    const agent = this.need(id);
    if (this.drawing.has(id)) return;
    const controller = new AbortController();
    this.drawing.set(id, controller);
    this.emit({ type: 'agent', agent: this.view(agent) });
    try {
      const svg = await this.portraitQueue(() => {
        controller.signal.throwIfAborted();
        return drawAvatar(this.run, agent, { ...this.engine(agent), cwd: this.library.dir }, controller.signal);
      });
      // A photo chosen while the model was drawing wins.
      if (!agent.deleted && !controller.signal.aborted) this.setAvatar(agent, 'ai', saveText(this.path(id), 'avatar.svg', svg).file);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error(`Portrait (${agent.name}):`, error.message);
      throw error instanceof CodedError ? error : new CodedError('avatar_failed', { status: 502 });
    } finally {
      if (this.drawing.get(id) === controller) this.drawing.delete(id);
      if (!agent.deleted) this.save(agent);
    }
  }

  async setPhoto(id, name, stream) {
    const agent = this.need(id);
    if (!/\.(png|jpe?g|webp)$/i.test(name ?? '')) throw new CodedError('photo_type');
    const photo = await saveStream(this.path(id), name, stream, 10 * 1024 * 1024);
    // The cancelled drawing may still wait in the queue, but nobody has to wait for it.
    this.drawing.get(id)?.abort(new Error('photo'));
    this.drawing.delete(id);
    this.setAvatar(agent, 'photo', photo.file);
    this.save(agent);
    return agent;
  }

  // MCP servers

  /** Adds or replaces one server. A secret sent back as { key, saved: true } keeps its stored value. */
  saveMcp(id, raw, serverId = null) {
    const agent = this.need(id);
    const old = agent.mcp.find((s) => s.id === serverId);
    if (serverId && !old) throw new CodedError('mcp_missing', { status: 404 });
    if (!old && agent.mcp.length >= 10) throw new CodedError('mcp_too_many');
    const name = clip(raw.name, 32).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!name || name.includes('__')) throw new CodedError('mcp_name');
    if (name === 'council' || agent.mcp.some((s) => s !== old && s.name === name)) throw new CodedError('name_taken', { params: { name } });
    const secrets = (list, stored) => (Array.isArray(list) ? list : []).slice(0, 30).map((p) => ({
      key: clip(p?.key, 100), value: p?.saved ? stored?.find((s) => s.key === p.key)?.value ?? '' : clip(p?.value, 5000),
    })).filter((p) => /^[\w-]+$/.test(p.key));
    const server = { id: old?.id ?? randomUUID().slice(0, 8), name, type: raw.type === 'http' ? 'http' : 'stdio', enabled: raw.enabled !== false, tools: null };
    if (server.type === 'http') {
      if (!/^https?:$/.test(URL.parse(clip(raw.url, 2000))?.protocol ?? '')) throw new CodedError('mcp_url');
      Object.assign(server, { url: clip(raw.url, 2000), headers: secrets(raw.headers, old?.headers) });
      // Stored header values belong to the old address and must not travel to a new one.
      if (old && old.url !== server.url && raw.headers?.some((h) => h.saved)) throw new CodedError('mcp_resecret');
    } else {
      const [command, ...args] = splitCommand(clip(raw.commandLine, 4000));
      if (!command) throw new CodedError('mcp_command');
      Object.assign(server, { command, args, env: secrets(raw.env, old?.env) });
    }
    if (old && JSON.stringify({ ...old, enabled: 0, tools: 0 }) === JSON.stringify({ ...server, enabled: 0, tools: 0 })) server.tools = old.tools;
    agent.mcp = old ? agent.mcp.map((s) => (s === old ? server : s)) : [...agent.mcp, server];
    this.save(agent);
    return server;
  }

  removeMcp(id, serverId) {
    const agent = this.need(id);
    agent.mcp = agent.mcp.filter((s) => s.id !== serverId);
    this.save(agent);
  }

  async testMcp(id, serverId) {
    const agent = this.need(id);
    const server = agent.mcp.find((s) => s.id === serverId);
    if (!server) throw new CodedError('mcp_missing', { status: 404 });
    try {
      server.tools = await probeMcp(server);
    } catch (error) {
      server.tools = null;
      throw error;
    } finally {
      if (agent.mcp.includes(server)) this.save(agent);
    }
  }
}
