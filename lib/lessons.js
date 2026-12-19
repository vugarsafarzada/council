// Council: what subagents learn. Every agent has its own LEARNING_LOGS.md, and GENERAL_LEARNING_LOGS.md is for all of
// them. Lessons come from the boss: criticism, praise, wishes. A mistake an agent only noticed itself is written down
// after the boss agreed. Every lesson goes into the instructions of its agent in every topic.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { stripEmDash } from '../public/shared/text.js';

export const KINDS = ['mistake', 'dislike', 'like', 'preference'];
export const LESSON_LENGTH = 600;
/** How much of a log goes into the instructions. The newest lessons win when there are more. */
const PROMPT_LESSONS = 60;
const PROMPT_CHARS = 12_000;
const LINE = /^- (\d{4}-\d\d-\d\d \d\d:\d\d) \| ([^|]*) \| (\w+) \| ([^|]*) \| (.+)$/;

const pad = (n) => String(n).padStart(2, '0');
const stamp = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
/** A field of a log line: one line, no column separator. */
const field = (value, max) => stripEmDash(String(value ?? '')).replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const idOf = (line) => createHash('sha1').update(line).digest('hex').slice(0, 10);

const HEADER = {
  agent: (name) => `# Learning log of ${field(name, 40)}

What this subagent has learned in its topics: from criticism and praise of the boss, from wishes, and from its own
mistakes that the boss agreed to. Newest at the bottom. Every lesson is part of its instructions in every topic.
Format: date and time | topic | kind | source | lesson

`,
  general: `# General learning log

Lessons for every subagent, in every topic. Newest at the bottom.
Format: date and time | topic | kind | source | lesson

`,
};

export class Lessons {
  constructor(dataDir, agentsDir) {
    Object.assign(this, { general: path.join(dataDir, 'GENERAL_LEARNING_LOGS.md'), agentsDir });
  }

  file(agentId) { return agentId ? path.join(this.agentsDir, agentId, 'LEARNING_LOGS.md') : this.general; }

  /** Lessons of an agent, or the general ones when `agentId` is null. Lines that are not lessons are left alone. */
  list(agentId) {
    const file = this.file(agentId);
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split('\n').map((line) => {
      const m = line.match(LINE);
      return m && { id: idOf(line), at: m[1], topic: m[2].trim(), kind: KINDS.includes(m[3]) ? m[3] : 'preference', source: m[4].trim(), text: m[5].trim() };
    }).filter(Boolean);
  }

  /** `entry` is { topic, kind, source, text }. Returns the saved lesson, or null when the same lesson is already there. */
  add(agent, entry) {
    const text = field(entry.text, LESSON_LENGTH);
    if (!text) return null;
    const file = this.file(agent?.id);
    const same = (a) => a.toLocaleLowerCase('az').replace(/[^\p{L}\p{N}]+/gu, '');
    if (this.list(agent?.id).some((l) => same(l.text) === same(text))) return null;
    const line = `- ${stamp()} | ${field(entry.topic, 80) || '-'} | ${KINDS.includes(entry.kind) ? entry.kind : 'preference'} | ${field(entry.source, 80) || '-'} | ${text}`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, agent ? HEADER.agent(agent.name) : HEADER.general);
    fs.appendFileSync(file, `${line}\n`);
    return this.list(agent?.id).find((l) => l.id === idOf(line));
  }

  /** Finds a lesson by id in the log of the agent or in the general log. Returns { lesson, agentId } or null. */
  find(agentId, id) {
    for (const owner of [agentId ?? null, null]) {
      const lesson = this.list(owner).find((l) => l.id === id);
      if (lesson) return { lesson, agentId: owner };
    }
    return null;
  }

  /** Copies the learning log of one agent to another, as it is, under the header of the new one. */
  copy(fromId, agent) {
    const from = this.file(fromId);
    if (!fromId || !fs.existsSync(from)) return 0;
    const lines = fs.readFileSync(from, 'utf8').split('\n').filter((line) => LINE.test(line));
    if (!lines.length) return 0;
    const file = this.file(agent.id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${HEADER.agent(agent.name)}${lines.join('\n')}\n`);
    return lines.length;
  }

  remove(agentId, id) {
    const file = this.file(agentId);
    if (!fs.existsSync(file)) return false;
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const kept = lines.filter((line) => !(LINE.test(line) && idOf(line) === id));
    if (kept.length === lines.length) return false;
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, kept.join('\n'));
    fs.renameSync(temp, file);
    return true;
  }

  /** Removes the lessons a rewound part of a topic produced: their source names a message from `fromId` on. */
  forget(agentIds, topicKey, fromId) {
    for (const agentId of [null, ...agentIds]) {
      for (const lesson of this.list(agentId)) {
        const m = lesson.source.match(/#(\d+) in ([0-9a-f]{8})/);
        if (m && m[2] === topicKey && Number(m[1]) >= fromId) this.remove(agentId, lesson.id);
      }
    }
  }

  /** The newest lessons that fit, oldest first, as lines for the instructions. */
  forPrompt(agentId) {
    const out = [];
    let size = 0;
    for (const l of this.list(agentId).reverse()) {
      const line = `- [id ${l.id}, ${l.at}, ${l.kind}${l.topic && l.topic !== '-' ? `, in "${l.topic}"` : ''}] ${l.text}`;
      if (out.length >= PROMPT_LESSONS || size + line.length > PROMPT_CHARS) break;
      out.unshift(line);
      size += line.length;
    }
    return out.join('\n');
  }
}
