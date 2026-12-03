// Council: what one member of one topic is allowed to see, as data and as a folder.
// The agent process runs inside this folder and cannot read outside it, so topics stay separate
// and a member without shared history cannot open older files either.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { formatMessage } from './prompts.js';

export function visibleMessages(messages, member) {
  const visible = messages.filter((m) => m.author !== 'system' && m.id > member.since);
  const ids = new Set(visible.map((m) => m.id));
  return visible.map((m) => (m.replyTo && !ids.has(m.replyTo) ? { ...m, replyTo: null } : m));
}

/** Topics the boss opened with #Title in messages this member can see, up to the moment of the latest reference. */
export function grantedRefs(store, messages) {
  const refs = new Map();
  for (const ref of messages.flatMap((m) => m.refs)) {
    if (store.get(ref.topicId)) refs.set(ref.topicId, Math.max(refs.get(ref.topicId) ?? 0, ref.upTo));
  }
  return [...refs].map(([topicId, upTo]) => {
    const source = store.get(topicId);
    return { topic: source.topic, messages: source.messages.filter((m) => m.author !== 'system' && m.id <= upTo) };
  });
}

function mirrorFiles(from, to, messages) {
  fs.mkdirSync(to, { recursive: true });
  const wanted = new Set(messages.flatMap((m) => m.attachments).flatMap((a) => [a.file, a.frames]).filter(Boolean));
  for (const name of fs.readdirSync(to)) if (!wanted.has(name)) fs.rmSync(path.join(to, name), { force: true });
  for (const name of wanted) {
    const target = path.join(to, name);
    const source = path.join(from, name);
    if (fs.existsSync(target) || !fs.existsSync(source)) continue;
    // Hard links cost nothing, but exFAT disks do not have them.
    try { fs.linkSync(source, target); } catch { fs.copyFileSync(source, target); }
  }
}

export function buildView(store, people, topicId, member) {
  const { messages } = store.get(topicId);
  const visible = visibleMessages(messages, member);
  const refs = grantedRefs(store, visible);
  const dir = store.path(topicId, 'views', member.agentId);
  mirrorFiles(store.path(topicId, 'files'), path.join(dir, 'files'), visible);
  fs.writeFileSync(path.join(dir, 'history.txt'), visible.map((m) => formatMessage(m, people)).join('\n\n'));
  const refsDir = path.join(dir, 'refs');
  fs.mkdirSync(refsDir, { recursive: true });
  for (const name of fs.readdirSync(refsDir)) if (!refs.some((r) => r.topic.id === name)) fs.rmSync(path.join(refsDir, name), { recursive: true, force: true });
  for (const ref of refs) {
    const base = `refs/${ref.topic.id}`;
    mirrorFiles(store.path(ref.topic.id, 'files'), path.join(dir, base, 'files'), ref.messages);
    fs.writeFileSync(path.join(dir, base, 'chat.txt'), ref.messages.map((m) => formatMessage(m, people, `${base}/files`)).join('\n\n'));
  }
  return { dir, visible, refs };
}
