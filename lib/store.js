// Council: topics, messages and settings, kept in memory and written to disk as JSON.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_NAME, nameBoss } from './config.js';

export function writeJson(file, value, mode = 0o644) {
  const temp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode });
  fs.renameSync(temp, file);
}

export class Settings {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.value = { lang: 'az' };
    /** True until something is chosen. The browser then suggests its own language. */
    this.fresh = !fs.existsSync(this.file);
    if (fs.existsSync(this.file)) Object.assign(this.value, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    nameBoss(this.value.name || DEFAULT_NAME);
  }
  set(patch) {
    Object.assign(this.value, patch);
    this.fresh = false;
    if (patch.name) nameBoss(patch.name);
    writeJson(this.file, this.value);
  }
}

/**
 * topic.members is [{ agentId, since, joinedAt }]. A member only ever sees messages with an id above `since`,
 * so 0 means the whole history is shared.
 */
export class Store {
  constructor(dir) {
    this.dir = path.join(dir, 'topics');
    this.topics = new Map();
    fs.mkdirSync(this.dir, { recursive: true });
    for (const id of fs.readdirSync(this.dir)) {
      if (id.startsWith('.')) continue;
      try {
        const topic = JSON.parse(fs.readFileSync(path.join(this.dir, id, 'topic.json'), 'utf8'));
        const messages = JSON.parse(fs.readFileSync(path.join(this.dir, id, 'messages.json'), 'utf8'));
        this.topics.set(id, { topic, messages });
        this.dropUnused(id, messages);
      } catch (error) {
        console.warn(`Could not read topic ${id}: ${error.message}`);
      }
    }
  }

  path(id, ...rest) { return path.join(this.dir, id, ...rest); }
  get(id) { return this.topics.get(id); }

  /** Uploads that were never sent belong to nobody once the server has restarted. */
  dropUnused(id, messages, keep = []) {
    const used = new Set([...messages.flatMap((m) => m.attachments).flatMap((a) => [a.file, a.frames]), ...keep]);
    const dir = this.path(id, 'files');
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!used.has(name)) fs.rmSync(path.join(dir, name), { force: true });
  }

  create(fields) {
    const id = randomUUID();
    const now = new Date().toISOString();
    const topic = { id, createdAt: now, updatedAt: now, ...fields };
    fs.mkdirSync(this.path(id, 'files'), { recursive: true });
    this.topics.set(id, { topic, messages: [] });
    this.saveTopic(id);
    this.saveMessages(id);
    return topic;
  }

  saveTopic(id) {
    const entry = this.get(id);
    if (entry) writeJson(this.path(id, 'topic.json'), entry.topic);
  }

  saveMessages(id) {
    const entry = this.get(id);
    if (entry) writeJson(this.path(id, 'messages.json'), entry.messages);
  }

  addMessage(id, fields) {
    const { topic, messages } = this.get(id);
    const message = {
      // Numbers go on after a reset. Other topics remember how far a # reference reached, and new messages must stay beyond it.
      id: Math.max(messages.at(-1)?.id ?? 0, topic.lastId ?? 0) + 1,
      at: new Date().toISOString(),
      text: '', to: [], refs: [], replyTo: null, attachments: [], reactions: {},
      ...fields,
    };
    messages.push(message);
    topic.updatedAt = message.at;
    this.saveMessages(id);
    this.saveTopic(id);
    return message;
  }

  /** Adds a reaction, or removes it when `toggle` is set and it is already there. */
  react(id, messageId, reaction, who, toggle = false) {
    const message = this.get(id)?.messages.find((m) => m.id === messageId);
    if (!message || message.author === 'system') return null;
    const current = message.reactions[reaction] ?? [];
    if (current.includes(who)) {
      if (!toggle) return null;
      message.reactions[reaction] = current.filter((x) => x !== who);
      if (!message.reactions[reaction].length) delete message.reactions[reaction];
    } else {
      message.reactions[reaction] = [...current, who];
    }
    this.saveMessages(id);
    return message;
  }

  /**
   * Removes the message `fromId` and everything after it. Files of the removed messages are deleted, except `keep`.
   * Numbers go on from the highest one used, like after a reset. Returns the removed messages.
   */
  rewind(id, fromId, keep = []) {
    const { topic, messages } = this.get(id);
    const at = messages.findIndex((m) => m.id === fromId);
    if (at < 0) return [];
    topic.lastId = Math.max(messages.at(-1)?.id ?? 0, topic.lastId ?? 0);
    const removed = messages.splice(at);
    topic.updatedAt = messages.at(-1)?.at ?? topic.createdAt;
    this.saveMessages(id);
    this.saveTopic(id);
    this.dropUnused(id, messages, keep);
    return removed;
  }

  /** Erases the conversation and its files. Members, title and settings stay. */
  reset(id) {
    const { topic, messages } = this.get(id);
    topic.lastId = Math.max(messages.at(-1)?.id ?? 0, topic.lastId ?? 0);
    topic.updatedAt = new Date().toISOString();
    topic.brief = '';
    topic.goal = null;
    // The bill of a topic stays: those tokens were spent. The summary goes with the conversation.
    delete topic.digest;
    delete topic.lang;
    for (const member of topic.members) member.since = 0;
    messages.length = 0;
    this.saveMessages(id);
    this.saveTopic(id);
    for (const name of ['views', 'files', 'changes']) fs.rmSync(this.path(id, name), { recursive: true, force: true });
    fs.mkdirSync(this.path(id, 'files'), { recursive: true });
    this.dropCopies(id);
  }

  remove(id) {
    this.topics.delete(id);
    fs.rmSync(this.path(id), { recursive: true, force: true });
    this.dropCopies(id);
  }

  /** Removes every copy of the topic that other topics were shown through a # reference. */
  dropCopies(id) {
    for (const other of this.topics.keys()) {
      const views = this.path(other, 'views');
      if (!fs.existsSync(views)) continue;
      for (const view of fs.readdirSync(views)) fs.rmSync(path.join(views, view, 'refs', id), { recursive: true, force: true });
    }
  }

  summary(id) {
    const { topic, messages } = this.get(id);
    const last = messages.findLast((m) => m.author !== 'system');
    return {
      id, title: topic.title, status: topic.status, updatedAt: topic.updatedAt, createdAt: topic.createdAt, members: topic.members,
      last: last ? { author: last.author, text: last.text.slice(0, 160), attachments: last.attachments.length, work: Boolean(last.work), at: last.at } : null,
      count: messages.length, goal: topic.goal?.status ?? null,
    };
  }

  list() {
    return [...this.topics.keys()].map((id) => this.summary(id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}
