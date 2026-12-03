// Council: decides who gets the floor and turns each subagent run into chat activity.
// Author: Vugar Safarzada
import fs from 'node:fs';
import { DEPTHS, REACTIONS } from '../public/shared/catalog.js';
import { mentionedIds, findTopicRefs, stripEmDash } from '../public/shared/text.js';
import { BOSS, CodedError } from './config.js';
import { TURN_SCHEMA, systemPrompt, turnPrompt } from './prompts.js';
import { buildView } from './view.js';

const ACTIVITY = {
  WebSearch: 'search', WebFetch: 'browse', Read: 'read', StructuredOutput: 'write', mcp__council__open_file: 'read',
  mcp__council__share_pdf: 'pdf', mcp__council__share_image: 'draw', mcp__council__share_media: 'media', mcp__council__share_file: 'pdf',
};
const activityOf = (tool) => ACTIVITY[tool] ?? (tool.startsWith('mcp__') ? 'service' : 'think');

const shuffle = (list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

export class Council {
  constructor({ store, book, library, toolbox, settings, run, emit, mcpBase }) {
    Object.assign(this, { store, book, library, toolbox, settings, run, emit, mcpBase });
    this.rooms = new Map();
  }

  room(id) {
    if (!this.rooms.has(id)) this.rooms.set(id, { running: false, next: null, retry: null, typing: [], turns: new Map(), controller: null });
    return this.rooms.get(id);
  }

  live(id) {
    const { running, typing } = this.room(id);
    return { running, typing };
  }

  members(id) {
    return (this.store.get(id)?.topic.members ?? []).map((m) => this.book.get(m.agentId)).filter((a) => a && !a.deleted);
  }

  publishTopic(id) {
    const entry = this.store.get(id);
    if (entry) this.emit({ type: 'topic', topicId: id, summary: this.store.summary(id), topic: entry.topic });
  }

  saveTopic(id) {
    this.store.saveTopic(id);
    this.publishTopic(id);
  }

  post(id, fields) {
    if (!this.store.get(id)) return null;
    const message = this.store.addMessage(id, fields);
    this.emit({ type: 'message', topicId: id, message, summary: this.store.summary(id) });
    return message;
  }

  /** A note from the system. The browser translates `key`. */
  note(id, key, params = {}, extra = {}) { return this.post(id, { author: 'system', note: { key, params }, ...extra }); }

  /** Waits for every member to be ready, then opens the chat. */
  async open(id) {
    const { topic } = this.store.get(id);
    topic.status = 'preparing';
    delete topic.error;
    this.saveTopic(id);
    const agents = await Promise.all(this.members(id).map((a) => this.book.prepare(a.id)));
    if (!this.store.get(id)) return;
    const failed = agents.find((a) => !a.deleted && a.status !== 'ready');
    topic.status = failed ? 'failed' : 'ready';
    if (failed) topic.error = failed.error;
    this.saveTopic(id);
    // Notes do not count: a member deleted during the preparation leaves one before anybody has spoken.
    if (failed || this.store.get(id).messages.some((m) => m.author !== 'system')) return;
    const members = this.members(id);
    if (topic.brief) this.fromBoss(id, { text: topic.brief });
    else if (members.length) this.start(id, { to: [shuffle(members)[0].id], mode: 'welcome' });
  }

  /** Other topics the boss opens with #Title. `picked` lists ids chosen in the browser, for equal titles. */
  refsIn(id, text, picked = []) {
    const others = this.store.list().filter((t) => t.id !== id);
    const sorted = [...others.filter((t) => picked.includes(t.id)), ...others.filter((t) => !picked.includes(t.id))];
    return [...new Set(findTopicRefs(text, sorted).map((r) => r.id))].map((topicId) => {
      const { topic, messages } = this.store.get(topicId);
      return { topicId, title: topic.title, upTo: messages.at(-1)?.id ?? 0 };
    });
  }

  /** A message from the human. It replaces whatever the agents were about to say next. */
  fromBoss(id, { text, attachments = [], replyTo = null, refs = [] }) {
    const { messages } = this.store.get(id);
    const members = this.members(id);
    let to = mentionedIds(text, members);
    if (!to.length && replyTo) {
      const author = messages.find((m) => m.id === replyTo)?.author;
      if (members.some((a) => a.id === author)) to = [author];
    }
    if (to.includes('all')) to = ['all'];
    const message = this.post(id, { author: BOSS.id, text, attachments, replyTo, to, refs: this.refsIn(id, text, refs) });
    this.start(id, { to });
    return message;
  }

  addMember(id, agentId, shareHistory) {
    const { topic, messages } = this.store.get(id);
    const agent = this.book.need(agentId);
    if (topic.members.some((m) => m.agentId === agentId)) throw new CodedError('already_member', { status: 409, params: { name: agent.name } });
    if (agent.status !== 'ready') throw new CodedError('agent_not_ready', { status: 409, params: { name: agent.name } });
    topic.members.push({ agentId, since: shareHistory ? 0 : messages.at(-1)?.id ?? 0, joinedAt: new Date().toISOString() });
    this.saveTopic(id);
    const hasHistory = messages.some((m) => m.author !== 'system');
    this.note(id, !hasHistory ? 'joined' : shareHistory ? 'joined_history' : 'joined_fresh', { name: agent.name });
    if (!this.room(id).running) this.start(id, { to: [agentId], mode: 'joined' });
  }

  /** History can be opened later, but never closed again: what was read cannot be unread. */
  shareHistory(id, agentId) {
    const { topic } = this.store.get(id);
    const member = topic.members.find((m) => m.agentId === agentId);
    if (!member || !member.since) return;
    member.since = 0;
    this.saveTopic(id);
    this.note(id, 'history_opened', { name: this.book.get(agentId).name });
  }

  removeMember(id, agentId) {
    const { topic } = this.store.get(id);
    if (!topic.members.some((m) => m.agentId === agentId)) return;
    topic.members = topic.members.filter((m) => m.agentId !== agentId);
    this.saveTopic(id);
    this.room(id).turns.get(agentId)?.abort(new Error('removed'));
    fs.rmSync(this.store.path(id, 'views', agentId), { recursive: true, force: true });
    this.note(id, 'left', { name: this.book.get(agentId)?.name ?? '' });
  }

  /** Runs the discussion for `trigger`, or queues it when one is already going. */
  start(id, trigger) {
    const room = this.room(id);
    room.next = trigger;
    room.retry = null;
    if (!room.running) room.done = this.loop(id);
    return room.done;
  }

  /** Asks again whoever an engine failure kept from answering, or opens the floor when nothing failed. */
  resume(id) {
    const { running, retry } = this.room(id);
    if (running) return;
    // Whoever failed may have been removed since, and then the rest of the room goes on.
    const gone = retry?.to.length && !retry.to.some((x) => x === 'all' || this.members(id).some((a) => a.id === x));
    this.start(id, retry && !gone ? retry : { to: [], mode: 'followup' });
  }

  async loop(id) {
    const room = this.room(id);
    room.running = true;
    this.emit({ type: 'run', topicId: id, running: true });
    try {
      while (room.next && this.store.get(id)) {
        const trigger = room.next;
        room.next = null;
        room.controller = new AbortController();
        await this.discuss(id, trigger, room.controller.signal);
      }
    } catch (error) {
      console.error('The discussion stopped:', error);
      this.note(id, 'crashed', {}, { retry: true });
    } finally {
      room.running = false;
      room.controller = null;
      this.emit({ type: 'run', topicId: id, running: false });
    }
  }

  /**
   * Gives the floor in waves. One by one, a wave is a single member who sees everything said so far.
   * In parallel, it is everybody whose turn it is: they answer at once and see each other in the next wave.
   */
  async discuss(id, trigger, signal) {
    const room = this.room(id);
    const { topic, messages } = this.store.get(id);
    const { rounds } = DEPTHS.find((d) => d.id === topic.depth) ?? DEPTHS[1];
    const interrupted = () => signal.aborted || room.next || !this.store.get(id);
    const present = (agentId) => this.members(id).find((a) => a.id === agentId);
    // Read again for every wave, because the setting can change in the middle of a discussion.
    const parallel = () => topic.turns === 'parallel';

    const everyone = trigger.to.includes('all');
    const direct = trigger.to.length > 0 && !everyone;
    let queue = (direct ? trigger.to.map(present).filter(Boolean) : shuffle(this.members(id)))
      .map((agent) => ({ agent, mode: trigger.mode ?? (direct || everyone ? 'addressed' : 'open'), by: [BOSS.id] }));
    const spoken = new Map();
    const seen = new Map();
    let round = 1;
    let postedThisRound = 0;
    let failures = 0;
    let roomCalled = everyone;
    const down = new Set();
    const reachable = (q) => present(q.agent.id) && !down.has(q.agent.provider);
    /** Who would get the floor in another round. Empty when the discussion has run its course. */
    const nextRound = () => {
      if (direct || round >= rounds || !postedThisRound) return [];
      const last = messages.findLast((m) => m.author !== 'system')?.author;
      const hasNews = (a) => messages.some((m) => m.author !== 'system' && m.author !== a.id && m.id > (seen.get(a.id) ?? 0));
      return this.members(id).filter((a) => !down.has(a.provider) && (parallel() ? hasNews(a) : a.id !== last));
    };

    while (queue.length) {
      const wave = queue.splice(0, parallel() ? queue.length : 1);
      const results = await Promise.all(wave.map(async (turn) => {
        seen.set(turn.agent.id, messages.at(-1)?.id ?? 0);
        // The engine can be changed on the agent's page while this turn is still running on the old one.
        const { provider } = turn.agent;
        try {
          return { turn, message: await this.takeTurn(id, { ...turn, together: wave.filter((w) => w !== turn).map((w) => w.agent.id) }, signal) };
        } catch (error) {
          if (!signal.aborted) console.error(`Turn (${turn.agent.name}):`, error.message);
          return { turn, provider, error };
        }
      }));
      if (signal.aborted) return;

      const posted = results.filter((r) => r.message).sort((x, y) => x.message.id - y.message.id);
      for (const { turn } of posted) spoken.set(turn.agent.id, (spoken.get(turn.agent.id) ?? 0) + 1);
      postedThisRound += posted.length;
      // Whoever was addressed answers next, within a limit so two agents cannot loop forever.
      // An agent can ask the whole room with @all once per discussion.
      const called = new Map();
      for (const { turn, message } of posted) {
        const whole = message.to.includes('all') && !roomCalled;
        roomCalled ||= whole;
        for (const agent of whole ? shuffle(this.members(id)) : message.to.map(present)) {
          if (!agent || agent.id === turn.agent.id || (spoken.get(agent.id) ?? 0) > rounds) continue;
          if (called.has(agent.id)) called.get(agent.id).by.push(turn.agent.id);
          else called.set(agent.id, queue.find((q) => q.agent === agent && q.mode === 'addressed') ?? { agent, mode: 'addressed', by: [turn.agent.id] });
        }
      }
      queue = [...called.values(), ...queue.filter((q) => !called.has(q.agent.id))];

      const failed = results.filter((r) => r.error);
      if (failed.length < results.length) failures = 0;
      if (failed.length) {
        // One broken engine must not silence members who use the other one, and it is reported once.
        const reported = failed.filter((r) => !r.error.fatal || (!down.has(r.provider) && down.add(r.provider)));
        if (failed.length === results.length) failures += failed.filter((r) => !r.error.fatal).length;
        const addressed = [...failed.map((r) => r.turn), ...queue].filter((q) => q.mode === 'addressed').map((q) => q.agent.id);
        queue = queue.filter(reachable);
        const unanswered = !queue.length && (direct || !spoken.size);
        const stop = unanswered || failures >= 2 || (failed.some((r) => r.error.fatal) && !queue.length && !nextRound().length);
        // A newer message from the boss may be for a member whose engine works, so it stays in the queue.
        const retry = stop && !room.next;
        reported.forEach(({ turn, error }, i) => {
          const known = error instanceof CodedError;
          this.note(id, 'turn_failed', { name: turn.agent.name, code: known ? error.code : 'engine_empty', ...(known ? error.params : {}) }, { retry: retry && i === reported.length - 1 });
        });
        if (retry) {
          const silent = (everyone ? this.members(id).map((a) => a.id) : trigger.to).filter((x) => !spoken.has(x));
          const to = [...new Set([...silent, ...addressed])];
          room.retry = !spoken.size ? trigger : to.length ? { to } : null;
        }
        if (stop) return;
      }
      if (interrupted()) return;

      // Members who cannot answer leave the queue here, so they never hide that the round is over.
      queue = queue.filter(reachable);
      if (!queue.length) {
        queue = shuffle(nextRound()).map((agent) => ({ agent, mode: 'followup', by: [] }));
        round++;
        postedThisRound = 0;
      }
    }
  }

  /** `activity` null means the agent has finished. */
  setTyping(id, agentId, activity) {
    const room = this.room(id);
    const now = room.typing.find((x) => x.agentId === agentId);
    if ((now?.activity ?? null) === activity) return;
    if (now && activity) room.typing = room.typing.map((x) => (x === now ? { agentId, activity } : x));
    else room.typing = activity ? [...room.typing, { agentId, activity }] : room.typing.filter((x) => x !== now);
    this.emit({ type: 'typing', topicId: id, typing: room.typing });
  }

  /** One agent looks at the chat and speaks, reacts or stays silent. Returns the posted message or null. */
  async takeTurn(id, { agent, mode, by, together }, signal) {
    const { topic, messages } = this.store.get(id);
    const member = topic.members.find((m) => m.agentId === agent.id);
    const people = this.book.names();
    const view = buildView(this.store, people, id, member);
    const skillDirs = agent.skills.filter((s) => this.library.has(s)).map((s) => this.library.path(s));
    const uiLang = this.settings.value.lang;
    this.setTyping(id, agent.id, 'think');
    const token = this.toolbox.open({
      dir: this.store.path(id, 'files'), agentName: agent.name, lang: topic.lang ?? uiLang, roots: agent.provider === 'codex' ? [view.dir, ...skillDirs] : null,
    });
    const { turns } = this.room(id);
    const removed = new AbortController();
    turns.set(agent.id, removed);
    let output;
    let attachments;
    try {
      output = await this.run({
        ...this.book.engine(agent), cwd: view.dir, addDirs: skillDirs,
        system: systemPrompt(agent, this.members(id).filter((a) => a !== agent), this.library),
        prompt: turnPrompt({ topic, people, view, agent, mode, by, together, uiLang }),
        schema: TURN_SCHEMA, files: true, web: true, mcpUrl: `${this.mcpBase()}/${token}`, mcp: agent.mcp,
        onTool: (name) => { if (turns.get(agent.id) === removed) this.setTyping(id, agent.id, activityOf(name)); },
        signal: AbortSignal.any([signal, removed.signal]),
      });
    } catch (error) {
      // Removed from the topic in the middle of a turn: nothing failed, the next member goes on.
      if (removed.signal.aborted && !signal.aborted) return null;
      throw error;
    } finally {
      turns.delete(agent.id);
      attachments = this.toolbox.close(token);
      this.setTyping(id, agent.id, null);
    }
    if (signal.aborted || !topic.members.includes(member) || !this.store.get(id)) return null;

    const { visible } = view;
    const target = visible.some((m) => m.id === output.replyTo) ? output.replyTo : null;
    const text = output.action === 'message' ? stripEmDash(output.text).trim() : '';
    if (text || attachments.length) {
      const language = String(output.language ?? '').toLowerCase().slice(0, 2);
      if (/^[a-z]{2}$/.test(language)) topic.lang = language;
      const to = mentionedIds(text, [BOSS, ...this.members(id)]).filter((x) => x !== agent.id);
      // Quoting the message right above, or the one everybody is answering, is only noise.
      const spoken = messages.filter((m) => m.author !== 'system');
      const obvious = [visible.at(-1)?.id, spoken.at(-1)?.id, spoken.findLast((m) => m.author === BOSS.id)?.id].includes(target);
      return this.post(id, { author: agent.id, text, attachments, to: to.includes('all') ? ['all'] : to, replyTo: obvious ? null : target });
    }
    if (output.action === 'react' && target && REACTIONS.some((r) => r.id === output.reaction)) {
      const message = this.store.react(id, target, output.reaction, agent.id);
      if (message) this.emit({ type: 'update', topicId: id, message });
    }
    return null;
  }

  stop(id) {
    const room = this.room(id);
    room.next = null;
    room.controller?.abort(new Error('stopped'));
  }

  /** Starts the topic over with the same members. Whoever is answering is stopped first. */
  reset(id) {
    this.stop(id);
    this.room(id).retry = null;
    this.store.reset(id);
    this.emit({ type: 'reset', topicId: id, summary: this.store.summary(id), topic: this.store.get(id).topic });
  }

  remove(id) {
    this.stop(id);
    this.rooms.delete(id);
    this.store.remove(id);
    this.emit({ type: 'deleted', topicId: id });
  }

  /** Deletes an agent everywhere. Its old messages stay in the topics. */
  removeAgent(agentId) {
    this.book.need(agentId);
    for (const [id, { topic }] of this.store.topics) if (topic.members.some((m) => m.agentId === agentId)) this.removeMember(id, agentId);
    this.book.remove(agentId);
  }
}
