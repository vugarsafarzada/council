// Council: decides who gets the floor and turns each subagent run into chat activity.
// Author: Vugar Safarzada
import fs from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { DEPTHS, REACTIONS, FOLDER_ACCESS } from '../public/shared/catalog.js';
import { mentionedIds, findTopicRefs, stripEmDash } from '../public/shared/text.js';
import { BOSS, CodedError } from './config.js';
import { TURN_SCHEMA, systemPrompt, turnPrompt, aboutAgent, languageOf } from './prompts.js';
import { GOAL_STEPS, newGoal, steer, remember, characterOf } from './goal.js';
import { buildView } from './view.js';
import { WorkTurn, WORK_TOOLS, Background, undoChange } from './workspace.js';
import { sandboxWorks } from './sandbox.js';
import { KINDS } from './lessons.js';
import { cheapEngine, pickSpeakers, digestNeed, writeDigest } from './economy.js';
import { learnedFor, prepareCouncil } from './learned.js';

const ACTIVITY = {
  WebSearch: 'search', WebFetch: 'browse', Read: 'read', StructuredOutput: 'write', mcp__council__open_file: 'read',
  mcp__council__share_pdf: 'pdf', mcp__council__share_image: 'draw', mcp__council__share_media: 'media', mcp__council__share_saved: 'media', mcp__council__share_file: 'pdf',
};
const activityOf = (tool) => ACTIVITY[tool] ?? (tool.startsWith('mcp__') ? 'service' : 'think');

/** How long one turn may take in a connected folder, and how long a command waits for the boss. */
const WORK_MINUTES = 90;
const APPROVAL_MINUTES = 30;

const shuffle = (list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

export class Council {
  /** `port()` is the server's own port and `hidden` its data folder: commands of agents must reach neither. */
  constructor({ store, book, library, toolbox, settings, run, emit, port, hidden, lessons, progress = null, sandbox = sandboxWorks }) {
    Object.assign(this, { store, book, library, toolbox, settings, run, emit, port, hidden: fs.realpathSync.native(hidden), lessons, progress, sandbox });
    this.rooms = new Map();
    this.background = new Background((id) => this.publishWork(id), (item) => this.log(item.topicId, this.whoIs(item.agentId), 'process_ended', { code: item.code, command: item.command }, [], 'activity'));
  }

  /** How the progress log names someone: the boss, a member with its specialty, or Council itself. */
  whoIs(authorId) {
    const p = this.progress;
    if (!p) return '';
    if (authorId === BOSS.id) return `${BOSS.name} (${p.w('boss')})`;
    const agent = authorId && authorId !== 'system' ? this.book.get(authorId) : null;
    return agent ? `${agent.name} (${p.tr(agent.label)})` : 'Council';
  }

  /** Writes one entry to the progress log of a topic. `what` is a key of the log with its `params`. */
  /** `kind` is conversation (what was said and decided) or activity (what was read, run and changed). */
  log(id, who, what, params = {}, body = [], kind = 'conversation') {
    const entry = this.store.get(id);
    if (!entry || !this.progress) return;
    this.progress.write(entry.topic, who, this.progress.w(what, params), body, kind);
  }

  /** Something the boss did outside of the chat. */
  logBoss(id, what, params = {}, body = []) { this.log(id, this.whoIs(BOSS.id), what, params, body); }

  logReaction(id, authorId, messageId, reaction, on = true) {
    const label = this.progress?.tr(REACTIONS.find((r) => r.id === reaction)?.label) || reaction;
    this.log(id, this.whoIs(authorId), on ? 'react' : 'unreact', { reaction: label, id: messageId });
  }

  /** Every connected folder gets .council with its learned folder, before anybody works there. */
  prepareFolder(root) {
    try { prepareCouncil(root); } catch (error) { console.error('.council:', error.message); }
  }

  logCreated(id) {
    const p = this.progress;
    const { topic } = this.store.get(id) ?? {};
    if (topic?.workspace) this.prepareFolder(topic.workspace.path);
    if (!p || !topic) return;
    const names = this.members(id).map((a) => `${a.name} (${p.tr(a.label)})`).join(', ');
    const folder = topic.workspace ? p.w('folder', { path: topic.workspace.path, access: p.tr(FOLDER_ACCESS.find((x) => x.id === topic.workspace.access)?.label) }) : null;
    this.log(id, this.whoIs(BOSS.id), 'created_topic', {}, [p.w('members', { names }), folder, topic.brief && p.w('brief', { text: topic.brief })].filter(Boolean));
  }

  /** A message as the progress log tells it: notes in words, messages in full with the files and the work. */
  logMessage(id, message) {
    const p = this.progress;
    const { topic } = this.store.get(id) ?? {};
    if (!p || !topic) return;
    if (message.author === 'system') {
      if (!message.note) return;
      const { key, params = {} } = message.note;
      const text = [p.t(`note.${key}`, params), params.code && p.t(`err.${params.code}`, params), key === 'goal_done' && params.text].filter(Boolean).join(key === 'goal_done' ? ': ' : ' ');
      p.write(topic, 'Council', text);
      return;
    }
    const names = (message.to ?? []).map((x) => (x === 'all' ? '@all' : x === BOSS.id ? BOSS.name : this.book.get(x)?.name)).filter(Boolean);
    const text = message.text?.trim();
    const head = !text && !message.attachments?.length && message.work?.unfinished ? p.w('unfinished')
      : [message.goal && p.w('goal_set'), p.w('message', { id: message.id }), message.replyTo && p.w('reply', { id: message.replyTo }), names.length && p.w('to', { names: names.join(', ') })].filter(Boolean).join(', ');
    p.write(topic, this.whoIs(message.author), head, [text, ...(message.attachments ?? []).map((a) => p.w('attached', { name: a.name })), ...p.changeLines(message.work)].filter(Boolean));
    // Commands and their output are long: they go to the activity, under the same head.
    const commands = p.commandLines(message.work);
    if (commands.length) p.write(topic, this.whoIs(message.author), head, commands, 'activity');
  }

  room(id) {
    if (!this.rooms.has(id)) this.rooms.set(id, { running: false, next: null, retry: null, typing: [], turns: new Map(), works: new Set(), approvals: [], controller: null, steering: null, out: new Set(), trouble: 0, judged: null, idle: 0 });
    return this.rooms.get(id);
  }

  live(id) {
    const { running, typing, approvals, steering } = this.room(id);
    return { running, typing, steering: Boolean(steering), approvals: approvals.map(({ answer, ...rest }) => rest), processes: this.background.list(id) };
  }

  /** Tells the browser which commands wait for an answer and which ones run in the background. */
  publishWork(id) {
    if (!this.store.get(id)) return;
    const { approvals, processes } = this.live(id);
    this.emit({ type: 'work', topicId: id, approvals, processes });
  }

  /** Connects a folder, changes the access to it, or disconnects it when `next` is null. `next.path` was checked already. */
  setWorkspace(id, next) {
    const { topic } = this.store.get(id);
    const before = topic.workspace ?? null;
    const moved = before?.path !== next?.path;
    if (moved || before?.access !== next?.access) {
      for (const work of this.room(id).works) work.close('The boss has just changed the access to the folder. Finish with what you know.');
      if (moved || next?.access !== 'full') this.background.stop(id);
    }
    // The log of the old folder hears that the topic left it, the new place gets the note below.
    if (before && moved && this.progress) this.progress.write(topic, 'Council', this.progress.t('note.folder_off', { name: before.path.split(/[\\/]/).pop() }));
    topic.workspace = next;
    this.saveTopic(id);
    if (next) this.prepareFolder(next.path);
    const params = { name: (next ?? before)?.path.split(/[\\/]/).pop() };
    if (next && (moved || before.access !== next.access)) this.note(id, `folder_${next.access}`, params);
    else if (before && !next) this.note(id, 'folder_off', params);
  }

  /** Asks the boss about a command that wants to leave the sandbox. Resolves with true or false. */
  ask(id, agentId, { command, reason, signal }) {
    const { topic } = this.store.get(id);
    this.log(id, this.whoIs(agentId), 'approval', { detail: command }, reason ? [this.progress?.w('reason', { text: reason })] : [], 'activity');
    if (topic.workspace?.commands === 'auto') return Promise.resolve(true);
    const room = this.room(id);
    return new Promise((resolve, reject) => {
      const close = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        room.approvals = room.approvals.filter((a) => a !== item);
        this.publishWork(id);
      };
      const onAbort = () => { close(); reject(signal.reason); };
      const item = { id: randomUUID(), agentId, command, reason: stripEmDash(reason), at: new Date().toISOString(), answer: (allowed) => { close(); resolve(allowed); } };
      const timer = setTimeout(() => item.answer(false), APPROVAL_MINUTES * 60_000);
      timer.unref();
      signal.addEventListener('abort', onAbort, { once: true });
      room.approvals = [...room.approvals, item];
      this.publishWork(id);
    });
  }

  answer(id, approvalId, { allow, always }) {
    const room = this.room(id);
    const item = room.approvals.find((a) => a.id === approvalId);
    if (!item) throw new CodedError('approval_missing', { status: 404 });
    const { topic } = this.store.get(id);
    this.logBoss(id, allow && always ? 'allowed_always' : allow ? 'allowed' : 'refused', { name: this.book.get(item.agentId)?.name ?? '', command: item.command });
    if (allow && always && topic.workspace) {
      topic.workspace = { ...topic.workspace, commands: 'auto' };
      this.saveTopic(id);
      for (const other of [...room.approvals]) other.answer(true);
    } else item.answer(allow);
  }

  undo(id, changeId) {
    const message = this.store.get(id).messages.find((m) => m.work?.changes.some((c) => c.id === changeId));
    if (!message) throw new CodedError('change_missing', { status: 404 });
    undoChange(this.store.path(id, 'changes'), changeId);
    const change = message.work.changes.find((c) => c.id === changeId);
    change.undone = true;
    this.logBoss(id, 'undo', { path: change.path });
    this.store.saveMessages(id);
    this.emit({ type: 'update', topicId: id, message });
  }

  /**
   * Goes back to a message of the boss: it and everything after it disappear, as if never written. Whoever is speaking
   * is stopped first, so nothing new arrives afterwards. With `files`, what members changed in the project since then
   * is put back too, newest first. Returns the removed message and the file changes that could not be undone.
   */
  async rewind(id, messageId, { files = false } = {}) {
    const { topic, messages } = this.store.get(id);
    const message = messages.find((m) => m.id === messageId);
    if (message?.author !== BOSS.id) throw new CodedError('message_missing', { status: 404 });
    const room = this.room(id);
    const active = topic.goal?.status === 'active';
    this.stop(id);
    await room.done;
    if (!this.store.get(id)) throw new CodedError('topic_missing', { status: 404 });
    const store = this.store.path(id, 'changes');
    const later = messages.filter((m) => m.id >= messageId);
    const failed = [];
    if (files) {
      for (const change of later.flatMap((m) => m.work?.changes ?? []).filter((c) => !c.undone).reverse()) {
        try { undoChange(store, change.id); } catch { failed.push(change.path); }
      }
    }
    // A goal set in the rewound part goes with it.
    const goalAt = later.find((m) => m.goal);
    if (goalAt && topic.goal) topic.goal = null;
    // Stopping paused a running goal. The boss is about to write again, and that message carries it on.
    else if (active && topic.goal?.reason === 'stopped') Object.assign(topic.goal, { status: 'active', reason: '' });
    room.retry = null;
    Object.assign(room, { out: new Set(), trouble: 0, judged: null, idle: 0 });
    // What was learned in the removed part is forgotten, and questions about it are dropped.
    topic.lessonRequests = (topic.lessonRequests ?? []).filter((r) => r.after < messageId);
    if (topic.digest?.upTo >= messageId) delete topic.digest;
    this.lessons.forget(topic.members.map((m) => m.agentId), id.slice(0, 8), messageId);
    this.emit({ type: 'lessons', agentId: '*' });
    this.logBoss(id, 'rewind', { id: messageId }, [files && this.progress?.w('rewind_files'), failed.length && this.progress?.w('rewind_failed', { paths: [...new Set(failed)].join(', ') })].filter(Boolean));
    const removed = this.store.rewind(id, messageId, message.attachments.flatMap((a) => [a.file, a.frames]).filter(Boolean));
    for (const change of removed.flatMap((m) => m.work?.changes ?? [])) {
      if (/^[\w-]+$/.test(change.id)) fs.rmSync(`${store}/${change.id}.json`, { force: true });
    }
    this.emit({ type: 'rewind', topicId: id, from: messageId, summary: this.store.summary(id), topic });
    return { message, failed: [...new Set(failed)] };
  }

  /**
   * A lesson an agent wants to keep. It is saved at once when it comes from the boss: a message of the boss, or a
   * message of the agent the boss reacted to. A mistake the agent only noticed itself waits for the boss.
   */
  learn(id, agent, member, args) {
    const { topic, messages } = this.store.get(id);
    const text = stripEmDash(String(args.lesson ?? '')).replace(/\s+/g, ' ').trim();
    if (text.length < 8) throw new Error('The lesson is empty or too short.');
    const kind = KINDS.includes(args.kind) ? args.kind : 'preference';
    const scope = args.scope === 'everyone' ? 'everyone' : 'self';
    const source = messages.find((m) => m.id === Number(args.message) && m.id > member.since);
    const byBoss = source && (source.author === BOSS.id || (source.author === agent.id && Object.values(source.reactions).some((who) => who.includes(BOSS.id))));
    if (Number(args.message) && !byBoss) throw new Error(`Message #${args.message} is not a message of ${BOSS.name} or a message of yours ${BOSS.name} reacted to. Use its number, or 0 for a mistake you noticed yourself.`);
    // Changing a lesson that is already there: only when the boss said so, and the old one goes.
    const replaces = String(args.replaces ?? '').trim();
    if (replaces) {
      if (!byBoss) throw new Error(`A lesson is changed only when ${BOSS.name} told you to change it. Give the number of that message.`);
      const found = this.lessons.find(agent.id, replaces);
      if (!found) throw new Error(`There is no lesson with id ${replaces} in your log or in the general log.`);
      this.lessons.remove(found.agentId, replaces);
      const saved = this.keepLesson(id, agent, { kind, scope: found.agentId ? 'self' : 'everyone', text, source: `${BOSS.name} #${source.id} in ${id.slice(0, 8)}` });
      this.log(id, this.whoIs(agent.id), 'lesson_replaced', { old: found.lesson.text, text });
      return saved ? `Changed. The old lesson "${found.lesson.text}" is gone, the new one is in its place.` : 'The old lesson is gone. The new text was already in the log.';
    }
    if (!byBoss) {
      const requests = topic.lessonRequests ?? [];
      if (requests.length >= 10) throw new Error(`${BOSS.name} has enough open questions about lessons already. Go on without it.`);
      topic.lessonRequests = [...requests, { id: randomUUID().slice(0, 8), agentId: agent.id, kind, scope, text, after: messages.at(-1)?.id ?? 0, at: new Date().toISOString() }];
      this.saveTopic(id);
      this.log(id, this.whoIs(agent.id), 'lesson_proposed', { text });
      return `${BOSS.name} decides whether this lesson is kept. Do not mention it unless it matters for your answer.`;
    }
    const saved = this.keepLesson(id, agent, { kind, scope, text, source: `${BOSS.name} #${source.id} in ${id.slice(0, 8)}` });
    return saved ? `Saved in ${scope === 'everyone' ? 'the general log of all members' : 'your learning log'}. You will see it in every topic from now on.` : 'This lesson is already in the log.';
  }

  keepLesson(id, agent, { kind, scope, text, source }) {
    const { topic } = this.store.get(id);
    const lesson = this.lessons.add(scope === 'everyone' ? null : agent, { topic: topic.title, kind, source, text });
    if (!lesson) return null;
    this.emit({ type: 'lessons', agentId: scope === 'everyone' ? null : agent.id });
    this.note(id, scope === 'everyone' ? 'learned_all' : 'learned', { name: agent.name, text });
    return lesson;
  }

  /** The boss keeps or drops a lesson an agent proposed about itself. The text can be corrected on the way. */
  answerLesson(id, requestId, { save, text }) {
    const { topic } = this.store.get(id);
    const request = (topic.lessonRequests ?? []).find((r) => r.id === requestId);
    if (!request) throw new CodedError('lesson_missing', { status: 404 });
    topic.lessonRequests = topic.lessonRequests.filter((r) => r !== request);
    this.saveTopic(id);
    const agent = this.book.get(request.agentId);
    const final = stripEmDash(String(text ?? request.text)).replace(/\s+/g, ' ').trim() || request.text;
    this.logBoss(id, save ? 'lesson_kept' : 'lesson_dropped', { name: agent?.name ?? '', text: save ? final : request.text });
    if (!save || !agent || agent.deleted) return;
    this.keepLesson(id, agent, { kind: request.kind, scope: request.scope, text: final, source: `self, agreed by ${BOSS.name}, #${request.after} in ${id.slice(0, 8)}` });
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
    this.logMessage(id, message);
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
  fromBoss(id, { text, attachments = [], replyTo = null, refs = [], goal = false }) {
    const { topic, messages } = this.store.get(id);
    const members = this.members(id);
    let to = mentionedIds(text, members);
    if (!to.length && replyTo) {
      const author = messages.find((m) => m.id === replyTo)?.author;
      if (members.some((a) => a.id === author)) to = [author];
    }
    if (to.includes('all')) to = ['all'];
    const message = this.post(id, { author: BOSS.id, text, attachments, replyTo, to, refs: this.refsIn(id, text, refs), ...(goal ? { goal: true } : {}) });
    // Every word from the boss gives a running goal new time. A paused one stays paused.
    if (goal) topic.goal = newGoal(text);
    if (goal || ['active', 'waiting'].includes(topic.goal?.status)) this.wakeGoal(id);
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
    // Whatever the facilitator is thinking about is out of date now.
    room.steering?.abort(new Error('outdated'));
    if (!room.running) room.done = this.loop(id);
    return room.done;
  }

  /** Asks again whoever an engine failure kept from answering, or opens the floor when nothing failed. */
  resume(id) {
    const { running, retry } = this.room(id);
    if (running) return;
    if (this.store.get(id).topic.goal?.reason === 'error') this.wakeGoal(id);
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
        const { signal } = room.controller;
        const { failed = false, down = [] } = (trigger.mode === 'steer' ? null : await this.discuss(id, trigger, signal)) ?? {};
        if (!room.next && !signal.aborted && this.store.get(id)) await this.followGoal(id, { failed, down, signal });
      }
    } catch (error) {
      console.error('The discussion stopped:', error);
      this.setGoal(id, { status: 'paused', reason: 'error' }, 'active');
      this.note(id, 'crashed', {}, { retry: true });
    } finally {
      room.running = false;
      room.controller = null;
      this.emit({ type: 'run', topicId: id, running: false });
    }
  }

  /** Adds the tokens of one model call to the topic, under a member or under "council" for its own helpers. */
  spend(id, key, usage) {
    const entry = this.store.get(id);
    if (!entry) return;
    const add = (into) => {
      for (const k of ['input', 'cached', 'output']) into[k] = (into[k] ?? 0) + (usage[k] ?? 0);
      into.calls = (into.calls ?? 0) + 1;
      return into;
    };
    const total = entry.topic.usage ?? { by: {} };
    add(total);
    total.by[key] = add(total.by[key] ?? {});
    entry.topic.usage = total;
    if (key !== 'council') this.book.addUsage(key, usage);
    this.saveTopic(id);
  }

  /**
   * Narrows a list of members down to those who should speak, with a cheap model. Small rooms, the "everybody"
   * setting and every failure keep the list as it is.
   */
  async choose(id, candidates, mode, signal) {
    const { topic, messages } = this.store.get(id);
    if (topic.speakers === 'all' || candidates.length < 3) return candidates;
    const engine = cheapEngine(candidates);
    if (!engine) return candidates;
    const room = this.room(id);
    room.steering = new AbortController();
    this.emit({ type: 'steer', topicId: id, steering: true });
    try {
      const names = await pickSpeakers(this.run, {
        engine, cwd: this.library.dir, signal: AbortSignal.any([signal, room.steering.signal]), onUsage: (u) => this.spend(id, 'council', u),
        topic, messages, people: this.book.names(), mode, members: candidates.map((a) => ({ name: a.name, about: aboutAgent(a) })),
      });
      const chosen = names ? candidates.filter((a) => names.includes(a.name)) : candidates;
      if (names) this.log(id, 'Council', 'chose', { names: chosen.map((a) => a.name).join(', ') || '-' });
      return chosen;
    } catch (error) {
      if (!signal.aborted) console.error('Choosing speakers:', error.message);
      return candidates;
    } finally {
      room.steering = null;
      this.emit({ type: 'steer', topicId: id, steering: false });
    }
  }

  /** Brings the summary of the older part of the conversation up to date. One summary is written at a time. */
  async digest(id, need, signal) {
    const room = this.room(id);
    room.digesting ??= (async () => {
      const { topic } = this.store.get(id);
      const engine = cheapEngine(this.members(id));
      if (!engine) return;
      try {
        const next = await writeDigest(this.run, {
          ...need, engine, cwd: this.library.dir, signal, onUsage: (u) => this.spend(id, 'council', u),
          topic, people: this.book.names(), language: languageOf(topic, this.settings.value.lang),
        });
        if (next.text && this.store.get(id)?.topic === topic) {
          topic.digest = next;
          this.saveTopic(id);
          this.log(id, 'Council', 'digest', { id: next.upTo });
        }
      } catch (error) {
        if (!signal.aborted) console.error('Summary:', error.message);
      }
    })().finally(() => { room.digesting = null; });
    return room.digesting;
  }

  /** Changes the goal of a topic, if there is one and its status is `only`. */
  setGoal(id, patch, only = null) {
    const goal = this.store.get(id)?.topic.goal;
    if (!goal || (only && goal.status !== only)) return;
    Object.assign(goal, patch);
    this.saveTopic(id);
  }

  wakeGoal(id, extra = {}) {
    Object.assign(this.room(id), { out: new Set(), trouble: 0, judged: null, idle: 0 });
    this.setGoal(id, { status: 'active', reason: '', note: '', left: GOAL_STEPS, quiet: false, unanswered: false, ...extra });
  }

  needGoal(id) {
    const { goal } = this.store.get(id).topic;
    if (!goal) throw new CodedError('goal_missing', { status: 404 });
    return goal;
  }

  pauseGoal(id) {
    this.needGoal(id);
    this.logBoss(id, 'goal_paused');
    this.setGoal(id, { status: 'paused', reason: 'stopped' });
    this.stop(id);
  }

  /** Goes on towards the goal. After an open question this means: without the answer. */
  resumeGoal(id) {
    const goal = this.needGoal(id);
    if (goal.status === 'active') return;
    this.logBoss(id, 'goal_resumed');
    this.wakeGoal(id, { unanswered: goal.status === 'waiting' });
    if (!this.room(id).running) this.start(id, { to: [], mode: 'steer' });
  }

  removeGoal(id) {
    const { status } = this.needGoal(id);
    this.logBoss(id, 'goal_removed');
    this.store.get(id).topic.goal = null;
    this.saveTopic(id);
    if (status === 'active') this.stop(id);
  }

  /** Called when a discussion has come to its end. Sets the next step, unless the goal is reached or has to wait. */
  async followGoal(id, { failed, down, signal }) {
    const room = this.room(id);
    const { topic, messages } = this.store.get(id);
    const { goal } = topic;
    if (goal?.status !== 'active') return;
    const pause = (reason, key, params) => {
      this.setGoal(id, { status: 'paused', reason });
      if (key) this.note(id, key, params);
    };
    for (const provider of down) room.out.add(provider);
    room.trouble = failed && !down.length ? room.trouble + 1 : 0;
    const members = this.members(id);
    const able = members.filter((a) => !room.out.has(a.provider));
    if (!members.length) return pause('nobody', 'goal_nobody');
    // The note about the failed turn is already in the chat.
    if (!able.length || room.trouble >= 2) return pause('error');
    if (goal.left <= 0) return pause('limit', 'goal_limit', { n: GOAL_STEPS });
    const last = messages.findLast((m) => m.author !== 'system')?.id ?? 0;
    room.idle = room.judged === last ? room.idle + 1 : 0;
    room.judged = last;
    if (room.idle >= 3) return pause('stuck', 'goal_stuck');
    goal.quiet = room.idle > 0;

    room.steering = new AbortController();
    this.emit({ type: 'steer', topicId: id, steering: true });
    let answer = null;
    let problem = null;
    try {
      const request = {
        cwd: this.library.dir, signal: AbortSignal.any([signal, room.steering.signal]), topic, goal, messages, people: this.book.names(), language: languageOf(topic, this.settings.value.lang),
        members: able.map((a) => ({ name: a.name, about: aboutAgent(a), character: characterOf(a), since: topic.members.find((m) => m.agentId === a.id).since })),
      };
      // The facilitator borrows the engine of a member. When one provider fails, another one gets its turn.
      const engines = able.filter((a, i) => able.findIndex((b) => b.provider === a.provider) === i).map((a) => this.book.engine(a));
      for (const engine of engines.length > 1 ? engines : [engines[0], engines[0]]) {
        try {
          answer = await steer(this.run, { ...request, engine, onUsage: (u) => this.spend(id, 'council', u) });
          break;
        } catch (error) {
          if (request.signal.aborted) return;
          console.error('Goal:', error.message);
          problem = error;
        }
      }
    } finally {
      room.steering = null;
      this.emit({ type: 'steer', topicId: id, steering: false });
    }
    // The goal can be changed, paused or deleted while the facilitator is thinking.
    if (room.next || signal.aborted || this.store.get(id)?.topic.goal !== goal || goal.status !== 'active') return;
    if (!answer) return pause('error', 'goal_failed', { code: problem instanceof CodedError ? problem.code : 'engine_empty', ...(problem.params ?? {}) });

    const { action, steps, note } = answer;
    if (action !== 'done') {
      const what = action === 'wait' || (action === 'ask' && !steps.length) ? 'goal_wait' : action === 'ask' ? 'goal_ask' : 'next_step';
      this.log(id, `Council (${this.progress?.w('facilitator')})`, what, {}, [...steps.map((s) => `${s.name}: ${s.task}`), note]);
    }
    if (action === 'done') {
      this.setGoal(id, { status: 'done', reason: '', note, unanswered: false });
      this.note(id, 'goal_done', { text: note });
      return;
    }
    const idOf = (name) => able.find((a) => a.name === name)?.id;
    const tasks = Object.fromEntries(steps.map((s) => [idOf(s.name), s.task]));
    const to = steps.map((s) => idOf(s.name));
    const common = { note, unanswered: false, steps: goal.steps + 1, left: goal.left - 1, history: remember(goal, steps) };
    if (action === 'wait' || (action === 'ask' && !to.length)) return this.setGoal(id, { note, unanswered: false, status: 'waiting' });
    this.setGoal(id, { ...common, ...(action === 'ask' ? { status: 'waiting' } : {}) });
    room.next = to.length ? { to, mode: action === 'ask' ? 'ask' : 'goal', tasks } : { to: [], mode: 'followup' };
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
    // A message for everybody wakes only those whose specialty it needs. A goal or @name has chosen already.
    const first = direct || everyone ? trigger.to.map(present).filter(Boolean)
      : await this.choose(id, shuffle(this.members(id)), trigger.mode === 'followup' ? 'resume' : 'open', signal);
    if (signal.aborted) return;
    let queue = (everyone ? shuffle(this.members(id)) : first)
      .map((agent) => ({ agent, mode: trigger.mode ?? (direct || everyone ? 'addressed' : 'open'), by: [BOSS.id], task: trigger.tasks?.[agent.id] }));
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
          else called.set(agent.id, queue.find((q) => q.agent === agent && q.mode === 'addressed') ?? { agent, mode: 'addressed', by: [turn.agent.id], task: queue.find((q) => q.agent === agent)?.task });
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
        if (stop) return { failed: true, down: [...down] };
      }
      if (interrupted()) return;

      // Members who cannot answer leave the queue here, so they never hide that the round is over.
      queue = queue.filter(reachable);
      if (!queue.length) {
        const candidates = shuffle(nextRound());
        queue = (candidates.length ? await this.choose(id, candidates, 'followup', signal) : []).map((agent) => ({ agent, mode: 'followup', by: [] }));
        if (signal.aborted) return;
        round++;
        postedThisRound = 0;
      }
    }
    return { down: [...down] };
  }

  /** `activity` null means the agent has finished. `detail` is the file or command it is busy with. */
  setTyping(id, agentId, activity, detail = null) {
    const room = this.room(id);
    const now = room.typing.find((x) => x.agentId === agentId);
    if ((now?.activity ?? null) === activity && (now?.detail ?? null) === detail) return;
    const next = { agentId, activity, ...(detail ? { detail } : {}) };
    if (now && activity) room.typing = room.typing.map((x) => (x === now ? next : x));
    else room.typing = activity ? [...room.typing, next] : room.typing.filter((x) => x !== now);
    this.emit({ type: 'typing', topicId: id, typing: room.typing });
  }

  /** One agent looks at the chat and speaks, reacts or stays silent. Returns the posted message or null. */
  async takeTurn(id, { agent, mode, by, together, task }, signal) {
    const { topic, messages } = this.store.get(id);
    const member = topic.members.find((m) => m.agentId === agent.id);
    const people = this.book.names();
    let view = buildView(this.store, people, id, member);
    // Members who see the whole history read the latest messages in full and the older ones as a summary.
    const need = member.since ? null : digestNeed(topic, view.visible);
    if (need) {
      this.setTyping(id, agent.id, 'think');
      await this.digest(id, need, signal);
      if (signal.aborted) throw signal.reason;
      view = buildView(this.store, people, id, member);
    }
    const digest = member.since ? null : topic.digest;
    const skillDirs = agent.skills.filter((s) => this.library.has(s)).map((s) => this.library.path(s));
    const uiLang = this.settings.value.lang;
    this.setTyping(id, agent.id, 'think');
    const { turns, works } = this.room(id);
    const removed = new AbortController();
    turns.set(agent.id, removed);
    const { workspace } = topic;
    // An external disk can be unplugged between two messages.
    const connected = workspace && fs.existsSync(workspace.path);
    // Every step of the turn goes into the progress log, a step repeated right away only once.
    const who = this.whoIs(agent.id);
    let lastStep = null;
    const step = (what, params) => {
      const key = `${what}:${JSON.stringify(params)}`;
      if (key === lastStep || turns.get(agent.id) !== removed) return;
      lastStep = key;
      this.log(id, who, what, params, [], 'activity');
    };
    const STEPS = { read: 'read', edit: 'edit', command: 'run' };
    const work = connected ? new WorkTurn({
      root: workspace.path, access: workspace.access, topicId: id, agentId: agent.id, sandbox: await this.sandbox(), port: this.port(), hidden: this.hidden, background: this.background,
      ask: (request) => this.ask(id, agent.id, request),
      onActivity: (activity, detail) => {
        if (turns.get(agent.id) !== removed) return;
        this.setTyping(id, agent.id, activity, detail ? String(detail).replace(/\s+/g, ' ').slice(0, 120) : null);
        if (STEPS[activity] && detail) step(STEPS[activity], { detail: String(detail).replace(/\s+/g, ' ').slice(0, 500) });
      },
    }) : null;
    const ended = AbortSignal.any([signal, removed.signal]);
    if (work) {
      works.add(work);
      ended.addEventListener('abort', () => work.close(), { once: true });
    }
    const token = this.toolbox.open({
      dir: this.store.path(id, 'files'), agentName: agent.name,
      saved: { roots: [...(connected ? [workspace.path] : []), view.dir, os.tmpdir(), '/tmp'], hidden: this.hidden, allowed: view.dir }, lang: topic.lang ?? uiLang, roots: agent.provider === 'codex' ? [view.dir, ...skillDirs] : null, work,
      learn: (args) => this.learn(id, agent, member, args),
    });
    let output;
    let attachments;
    let done = null;
    let used = null;
    try {
      output = await this.run({
        ...this.book.engine(agent), cwd: view.dir, addDirs: skillDirs,
        system: systemPrompt(agent, this.members(id).filter((a) => a !== agent), this.library, connected ? { ...workspace, learned: learnedFor(workspace.path, agent) } : null, { own: this.lessons.forPrompt(agent.id), general: this.lessons.forPrompt(null) }),
        prompt: turnPrompt({ topic, people, view, agent, mode, by, together, task, uiLang, digest }),
        schema: TURN_SCHEMA, files: true, web: true, mcpUrl: `http://127.0.0.1:${this.port()}/mcp/${token}`, mcp: agent.mcp, ...(work ? { minutes: WORK_MINUTES } : {}),
        // Work in the folder reports itself, with the file or command.
        onUsage: (u) => { used = u; this.spend(id, agent.id, u); },
        onTool: (name) => {
          if (turns.get(agent.id) !== removed || WORK_TOOLS.has(name.replace('mcp__council__', ''))) return;
          this.setTyping(id, agent.id, activityOf(name));
          if (name !== 'StructuredOutput') step('tool', { name: name.replace(/^mcp__/, '') });
        },
        signal: ended,
      });
    } catch (error) {
      // What was already changed must stay visible, also when the turn did not reach its end.
      done = await this.finishWork(id, work, signal);
      if (done) this.post(id, { author: agent.id, work: { ...done, unfinished: true } });
      // Removed from the topic in the middle of a turn: nothing failed, the next member goes on.
      if (removed.signal.aborted && !signal.aborted) return null;
      throw error;
    } finally {
      turns.delete(agent.id);
      attachments = this.toolbox.close(token);
      this.setTyping(id, agent.id, null);
    }
    done = await this.finishWork(id, work, signal);
    if (!this.store.get(id) || signal.reason?.message === 'reset') return null;
    if (signal.aborted || !topic.members.includes(member)) {
      if (done) this.post(id, { author: agent.id, work: { ...done, unfinished: true } });
      return null;
    }

    const { visible } = view;
    const target = visible.some((m) => m.id === output.replyTo) ? output.replyTo : null;
    const text = output.action === 'message' ? stripEmDash(output.text).trim() : '';
    if (text || attachments.length || done) {
      const language = String(output.language ?? '').toLowerCase().slice(0, 2);
      if (/^[a-z]{2}$/.test(language)) topic.lang = language;
      const to = mentionedIds(text, [BOSS, ...this.members(id)]).filter((x) => x !== agent.id);
      // Quoting the message right above, or the one everybody is answering, is only noise.
      const spoken = messages.filter((m) => m.author !== 'system');
      const obvious = [visible.at(-1)?.id, spoken.at(-1)?.id, spoken.findLast((m) => m.author === BOSS.id)?.id].includes(target);
      return this.post(id, { author: agent.id, text, attachments, to: to.includes('all') ? ['all'] : to, replyTo: obvious ? null : target, ...(done ? { work: done } : {}), ...(used ? { usage: used } : {}) });
    }
    if (output.action === 'react' && target && REACTIONS.some((r) => r.id === output.reaction)) {
      const message = this.store.react(id, target, output.reaction, agent.id);
      if (message) {
        this.logReaction(id, agent.id, target, output.reaction);
        this.emit({ type: 'update', topicId: id, message });
        return null;
      }
    }
    this.log(id, who, 'pass');
    return null;
  }

  /** Closes the folder for a turn and returns what it did there. Nothing is kept for a topic that was reset or deleted. */
  async finishWork(id, work, signal) {
    if (!work) return null;
    const done = await work.finish(() => (this.store.get(id) && signal.reason?.message !== 'reset' ? this.store.path(id, 'changes') : null));
    this.room(id).works.delete(work);
    return done;
  }

  stop(id, reason = 'stopped') {
    const room = this.room(id);
    room.next = null;
    // Otherwise the facilitator would start the discussion again right away.
    if (reason === 'stopped') this.setGoal(id, { status: 'paused', reason }, 'active');
    room.controller?.abort(new Error(reason));
  }

  /** Starts the topic over with the same members. Whoever is answering is stopped first. */
  reset(id) {
    this.logBoss(id, 'reset');
    this.stop(id, 'reset');
    this.background.stop(id);
    this.room(id).retry = null;
    // Lessons stay: they were learned. Only open questions about them go.
    this.store.get(id).topic.lessonRequests = [];
    this.store.reset(id);
    this.emit({ type: 'reset', topicId: id, summary: this.store.summary(id), topic: this.store.get(id).topic });
  }

  remove(id) {
    this.logBoss(id, 'removed');
    this.stop(id, 'reset');
    this.background.stop(id);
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
