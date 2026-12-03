// Council: turns a link the boss pastes into skill files. Understands skills.sh, GitHub, the
// "npx skills add" line and direct links to a Markdown file. Nothing is ever executed.
// Author: Vugar Safarzada
import path from 'node:path';
import { CodedError } from './config.js';
import { fetchText } from './files.js';
import { stripEmDash } from '../public/shared/text.js';

const TEXT = /\.(md|mdx|txt|csv|json|ya?ml)$/i;
const MAX_CHOICES = 100;
const fail = (code, params) => new CodedError(code, { params });

/** Recognises what was pasted. Returns { type: 'catalog' | 'github' | 'file', ... } or null. */
export function parseSkillLink(input) {
  let text = String(input ?? '').trim().replace(/^["'<]+|["'>]+$/g, '');
  let name = null;
  const command = text.match(/\bskills(?:@\S+)?\s+(?:add|install|i)\s+(\S+)/);
  if (command) {
    name = text.match(/(?:--skill|-s)[ =]["']?([\w.-]+)/)?.[1] ?? null;
    text = command[1].replace(/^["']|["']$/g, '');
  }
  const short = text.match(/^([\w.-]+)\/([\w.-]+?)(?:@([\w.-]+))?$/);
  if (short && !/^(www\.)?(github\.com|skills\.sh)$/i.test(short[1])) return { type: 'github', owner: short[1], repo: short[2], rest: [], name: short[3] ?? name };
  if (/^(www\.)?(github\.com|gist\.github\.com|raw\.githubusercontent\.com|skills\.sh)\//i.test(text)) text = `https://${text}`;
  const url = URL.parse(text);
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  let parts;
  try { parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '');
  const [owner, rawRepo, ...rest] = parts;
  const repo = rawRepo?.replace(/\.git$/, '');
  if (host === 'skills.sh') {
    if (!repo) return null;
    return rest.length ? { type: 'catalog', id: `${owner}/${repo}/${rest[0]}`, name: rest[0] } : { type: 'github', owner, repo, rest: [], name };
  }
  if (host === 'github.com') {
    if (!repo) return null;
    return { type: 'github', owner, repo, rest: ['tree', 'blob', 'raw'].includes(rest[0]) ? rest.slice(1) : [], name };
  }
  if (host === 'raw.githubusercontent.com' && rest.length) return { type: 'github', owner, repo, rest: rest[0] === 'refs' ? rest.slice(2) : rest, name };
  if (host === 'gist.github.com' && !parts.includes('raw')) url.pathname = `${url.pathname.replace(/\/$/, '')}/raw`;
  return { type: 'file', url: url.href };
}

async function getJson(url) {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'council', accept: 'application/json' } });
  } catch (error) {
    throw fail('skill_unreachable', { detail: error.cause?.code ?? error.name });
  }
  if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) throw fail('skill_github_limit');
  if (!response.ok) return null;
  return response.json();
}

const web = {
  json: getJson,
  async text(url) {
    try { return await fetchText(url); } catch (error) { throw fail('skill_unreachable', { detail: error.message }); }
  },
};

/** Runs `job` over the list, a few at a time. */
async function pool(list, size, job) {
  const results = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => {
    while (next < list.length) { const i = next++; results[i] = await job(list[i]); }
  }));
  return results;
}

/** A branch name may contain slashes, so the part of the link that is the branch has to be tried out. */
async function readTree(link, net) {
  const splits = link.rest.length ? link.rest.slice(0, 4).map((_, i) => [link.rest.slice(0, i + 1).join('/'), link.rest.slice(i + 1).join('/')]) : [['HEAD', '']];
  for (const [ref, inside] of splits) {
    const data = await net.json(`https://api.github.com/repos/${link.owner}/${link.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
    if (data?.tree) return { ref, inside, files: data.tree.filter((x) => x.type === 'blob' && x.mode !== '120000') };
  }
  throw fail('skill_unreachable', { detail: `${link.owner}/${link.repo}` });
}

async function fromGithub(link, pick, parse, net) {
  const { ref, inside, files } = await readTree(link, net);
  const raw = (file) => `https://raw.githubusercontent.com/${link.owner}/${link.repo}/${[...ref.split('/'), ...file.split('/')].map(encodeURIComponent).join('/')}`;
  const page = (kind, file) => `https://github.com/${link.owner}/${link.repo}/${kind}/${ref}${file ? `/${file}` : ''}`;
  const isMain = (file) => path.posix.basename(file).toLowerCase() === 'skill.md';
  const folder = (file) => (path.posix.dirname(file) === '.' ? '' : path.posix.dirname(file));

  const exact = files.find((f) => f.path === inside);
  if (exact && !isMain(exact.path)) {
    if (!/\.mdx?$/i.test(exact.path)) throw fail('skill_none');
    const own = path.posix.basename(exact.path).replace(/\.\w+$/, '');
    return { found: [{ name: /^readme$/i.test(own) ? link.repo : own, source: page('blob', exact.path), files: [{ path: 'SKILL.md', contents: await net.text(raw(exact.path)) }] }] };
  }

  const base = exact ? folder(exact.path) : inside;
  const mains = files.filter((f) => isMain(f.path) && (!base || f.path.startsWith(`${base}/`)));
  const title = (dir) => path.posix.basename(dir) || link.repo;
  // Repositories often repeat a skill in hidden folders for other tools. The visible copy wins.
  const visible = [...mains].sort((a, b) => /(^|\/)\./.test(a.path) - /(^|\/)\./.test(b.path));
  const own = mains.find((f) => folder(f.path) === base && (base || mains.length === 1));
  let dirs = own ? [own] : [...new Map(visible.map((f) => [title(folder(f.path)), f]).reverse()).values()].reverse();
  if (link.name) dirs = dirs.filter((f) => title(folder(f.path)) === link.name);
  if (pick) dirs = dirs.filter((f) => pick.includes(folder(f.path)));
  if (!dirs.length) throw fail('skill_none');

  if (dirs.length > 1 && !pick) {
    const shown = dirs.slice(0, MAX_CHOICES);
    const texts = await pool(shown, 10, (f) => net.text(raw(f.path)).catch(() => ''));
    return { choices: shown.map((f, i) => ({ id: folder(f.path), name: parse(texts[i]).name || title(folder(f.path)), description: stripEmDash(parse(texts[i]).description) })).sort((a, b) => a.name.localeCompare(b.name)) };
  }
  const found = [];
  for (const main of dirs) {
    const dir = folder(main.path);
    const nested = mains.map((f) => folder(f.path)).filter((d) => d !== dir && (!dir || d.startsWith(`${dir}/`)));
    let bytes = 0;
    const wanted = files.filter((f) => TEXT.test(f.path) && (!dir || f.path.startsWith(`${dir}/`)) && !nested.some((d) => f.path.startsWith(`${d}/`)) && !f.path.slice(dir ? dir.length + 1 : 0).split('/').some((p) => p.startsWith('.')))
      .sort((a, b) => (b === main) - (a === main)).filter((f) => (bytes += f.size ?? 0) <= 400_000).slice(0, 40);
    const contents = await pool(wanted, 8, (f) => net.text(raw(f.path)));
    found.push({ name: title(dir), source: page('tree', dir), files: wanted.map((f, i) => ({ path: f === main ? 'SKILL.md' : f.path.slice(dir ? dir.length + 1 : 0), contents: contents[i] })) });
  }
  return { found };
}

/**
 * Loads what the link points to: { found: [{ name, source, files, id?, catalog? }] },
 * or { choices: [{ id, name, description }] } when it holds several skills and `pick` does not say which.
 */
export async function loadSkillLink(input, { pick = null, parse, catalog, net = web }) {
  const link = parseSkillLink(input);
  if (!link) throw fail('skill_link');
  if (link.type === 'github') return fromGithub(link, pick, parse, net);
  if (link.type === 'catalog') {
    const files = await catalog.download(link.id).catch(() => []);
    if (files.some((f) => f.path === 'SKILL.md')) return { found: [{ name: link.name, source: link.id, catalog: true, files }] };
    const [owner, repo] = link.id.split('/');
    return fromGithub({ owner, repo, rest: [], name: link.name }, pick, parse, net);
  }
  const contents = await net.text(link.url);
  const meta = parse(contents);
  const file = path.posix.basename(new URL(link.url).pathname);
  // A normal web page is not a skill, even when somebody writes about one there.
  if (!contents.trim() || /^\s*<(!doctype|html|\?xml)/i.test(contents) || !(meta.name || /\.(md|mdx|txt)$/i.test(file))) throw fail('skill_none');
  return { found: [{ name: meta.name || file.replace(/\.\w+$/, ''), source: link.url, files: [{ path: 'SKILL.md', contents }] }] };
}
