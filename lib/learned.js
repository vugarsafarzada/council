// Council: .council in a project folder. Council keeps its progress log there, members keep their temporary files
// there, and .council/learned holds what members learned about the project: one folder per specialty, plus files
// for everyone. Each member is shown only the part of it that concerns it, so nobody reads more than it needs.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';

export const COUNCIL_DIR = '.council';
export const LEARNED = 'learned';

const IGNORE = `# Written by Council. The progress log and temporary files stay out of git,
# the learned project knowledge in learned/ is kept. Delete this file to keep everything.
*
!.gitignore
!${LEARNED}/
!${LEARNED}/**
`;
/** What earlier versions wrote. Only exactly that is replaced, never a file the boss changed. */
const OLD_IGNORE = '# Written by Council. Delete this file to keep the logs in git.\n*\n';
const prepared = new Set();

/** Makes sure .council and .council/learned exist in `root`, with the .gitignore of Council. */
export function prepareCouncil(root) {
  const dir = path.join(root, COUNCIL_DIR);
  if (prepared.has(dir) && fs.existsSync(path.join(dir, LEARNED))) return dir;
  fs.mkdirSync(path.join(dir, LEARNED), { recursive: true });
  const ignore = path.join(dir, '.gitignore');
  const now = fs.existsSync(ignore) ? fs.readFileSync(ignore, 'utf8') : null;
  if (now === null || now === OLD_IGNORE) fs.writeFileSync(ignore, IGNORE);
  prepared.add(dir);
  return dir;
}

/** A short English folder name for a specialty: "UI/UX design" becomes "ui-ux-design". */
export const slugOf = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'general';

const english = (value) => (value && typeof value === 'object' ? value.en ?? Object.values(value)[0] : value) ?? '';

/**
 * What .council/learned holds for `agent`: the files for everyone, the other folders by name only, and the folder of
 * its specialty, if one of them clearly is. Returns null when the folder cannot be read.
 */
export function learnedFor(root, agent) {
  let entries;
  try {
    prepareCouncil(root);
    entries = fs.readdirSync(path.join(root, COUNCIL_DIR, LEARNED), { withFileTypes: true }).filter((e) => !e.name.startsWith('.'));
  } catch {
    return null;
  }
  const count = (dir) => {
    let n = 0;
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (!e.name.startsWith('.')) e.isDirectory() ? walk(path.join(d, e.name)) : n++; };
    try { walk(dir); } catch { /* unreadable */ }
    return n;
  };
  const base = path.join(root, COUNCIL_DIR, LEARNED);
  const general = entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  const areas = entries.filter((e) => e.isDirectory()).map((e) => ({ name: e.name, files: count(path.join(base, e.name)) })).sort((a, b) => a.name.localeCompare(b.name));
  const slug = slugOf(english(agent.label));
  // A folder is the agent's when its name is the name of the specialty or a word of it.
  const words = [agent.label, agent.focus].flatMap((v) => (v && typeof v === 'object' ? Object.values(v) : [v])).join(' ').toLowerCase();
  const mine = areas.find((a) => a.name.toLowerCase() === slug) ?? areas.find((a) => a.name.length > 1 && new RegExp(`(^|[^\\p{L}])${a.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '[^\\p{L}\\p{N}]*')}($|[^\\p{L}])`, 'u').test(words));
  const own = mine && mine.files > 0 ? mine : null;
  return { general, areas, slug: mine?.name ?? slug, own };
}
