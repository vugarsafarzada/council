// Council: shared text helpers (browser and server).
// Author: Vugar Safarzada

/** Agents must never produce em dashes, so every agent text passes through here. */
export function stripEmDash(value) {
  return String(value ?? '')
    .replace(/^([ \t]*)[\u2014\u2015][ \t]*/gm, '$1- ')
    .replace(/[ \t]*[\u2014\u2015][ \t]*$/gm, '')
    .replace(/[ \t]*[\u2014\u2015][ \t]*/g, ', ');
}

const lower = (s) => s.toLocaleLowerCase('az');
const isWord = (c) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

/** Words that address the whole room. Azerbaijani forms take suffixes ("@hamıya"), the others must end there. */
const EVERYONE = [['all', true], ['everyone', true], ['все', true], ['всем', true], ['hamı', false], ['hər kəs', false]];
export const isReservedName = (name) => EVERYONE.some(([word]) => lower(name) === word);

function scan(text, sign, targets) {
  const source = String(text ?? '');
  const sorted = [...targets].sort((a, b) => b.key.length - a.key.length);
  const found = [];
  for (let i = source.indexOf(sign); i !== -1; i = source.indexOf(sign, i + 1)) {
    // "someone@example.com" and "page#part" are not references.
    if (i > 0 && /[\p{L}\p{N}._/-]/u.test(source[i - 1])) continue;
    const hit = sorted.find((t) => {
      const end = i + 1 + t.key.length;
      return lower(source.slice(i + 1, end)) === t.key && !(t.exact && isWord(source[end]));
    });
    if (hit) found.push({ start: i, end: i + 1 + hit.key.length, id: hit.id });
  }
  return found;
}

/**
 * Finds @mentions. `people` is [{ id, name }]. Suffixes such as "@Ayselin" are accepted
 * because Azerbaijani names are inflected. Returns [{ start, end, id }], id "all" for everyone.
 */
export const findMentions = (text, people) => scan(text, '@', [
  ...people.map((p) => ({ id: p.id, key: lower(p.name) })),
  ...EVERYONE.map(([key, exact]) => ({ id: 'all', key, exact })),
]);

/** Finds #Topic title references. `topics` is [{ id, title }], earlier entries win when titles are equal. */
export const findTopicRefs = (text, topics) => scan(text, '#', topics.map((t) => ({ id: t.id, key: lower(t.title) })));

export function mentionedIds(text, people) {
  return [...new Set(findMentions(text, people).map((m) => m.id))];
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Finds #20 style message numbers. `exists(id)` decides whether a number is a message, so colours and issue numbers mostly stay text. */
export function findMessageRefs(text, exists) {
  return [...text.matchAll(/(?<![\p{L}\p{N}_#&/])#(\d{1,6})(?![\p{L}\p{N}_])/gu)]
    .map((m) => ({ id: Number(m[1]), start: m.index, end: m.index + m[0].length })).filter((m) => exists(m.id));
}
