// Council: the folder the boss connects to a topic, and the tools agents work in it with.
// Every path is checked against the folder, files with secrets stay closed, and every change can be undone.
// Author: Vugar Safarzada
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { diffStats } from '../public/shared/diff.js';
import { CodedError } from './config.js';
import { GUARDED, Output, runCommand, startCommand, endCommand, isInside } from './sandbox.js';
import { writeJson } from './store.js';

const SKIP = new Set(['.council', 'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache', 'coverage', '.venv', 'venv', '__pycache__', '.mypy_cache', '.pytest_cache', '.gradle', 'Pods', 'DerivedData', '.DS_Store']);
const SECRET = /^(\.env(\..+)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|.+\.(pem|key|p12|pfx|keystore|jks))$/i;
const HARMLESS = /\.(example|sample|template|dist|pub)$/i;
const MAX_FILE = 2_000_000;
const MAX_WATCHED = 6000;
const MAX_CHANGES = 100;
/** Who wrote a file last through a tool. */
const writers = new Map();
const isSecret = (file) => SECRET.test(path.basename(file)) && !HARMLESS.test(file);
const hash = (data) => createHash('sha1').update(data).digest('hex');
const isBinary = (data) => Boolean(data?.subarray(0, 4000).includes(0));
const guarded = new RegExp(GUARDED, 'i');
/** The native version also corrects upper and lower case, which macOS ignores in names. */
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };

/** The real place of a path that may not exist yet, or null when it is not inside `root`. */
function locate(root, input) {
  const asked = path.resolve(root, input);
  let base = asked;
  while (!fs.lstatSync(base, { throwIfNoEntry: false }) && path.dirname(base) !== base) base = path.dirname(base);
  const start = real(base);
  const full = start && path.join(start, path.relative(base, asked));
  return full && isInside(root, full) ? full : null;
}

/** Checks a folder the boss wants to connect. The disk, the home folder and system folders are too much for anyone. */
export function checkFolder(raw, hidden) {
  const typed = String(raw ?? '').trim();
  const dir = typed && real(path.resolve(typed.replace(/^~(?=$|[\\/])/, os.homedir())));
  if (!dir || !fs.statSync(dir).isDirectory()) throw new CodedError('folder_missing');
  const home = real(os.homedir());
  const system = ['/System', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/var', '/private/var/db', '/Library', '/Applications', '/opt', 'C:\\Windows', 'C:\\Program Files'];
  if (isInside(dir, home) || dir === '/Volumes' || dir === path.parse(dir).root || system.some((p) => isInside(p, dir)) || isInside(path.join(home, 'Library'), dir) || isInside(hidden, dir)) throw new CodedError('folder_too_wide');
  return dir;
}

/** Folders for the picker. Hidden ones are left out. */
export function listFolders(raw) {
  const dir = real(path.resolve(String(raw || os.homedir()).replace(/^~(?=$|[\\/])/, os.homedir())));
  if (!dir || !fs.statSync(dir).isDirectory()) throw new CodedError('folder_missing');
  let folders = [];
  try {
    folders = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => !d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && fs.statSync(path.join(dir, d.name), { throwIfNoEntry: false })?.isDirectory()))).map((d) => d.name);
  } catch { /* a folder macOS does not let us look into */ }
  return { path: dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir), folders: folders.sort((a, b) => a.localeCompare(b)).slice(0, 500) };
}

const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });
const flag = (description) => ({ type: 'boolean', description });
const tool = (name, description, properties, required) => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });

const READ = [
  tool('list_files', 'List files and folders of the connected project. Dependencies, build output and version control are left out.', { path: str('Folder relative to the project, "." for all of it'), depth: int('How many levels to show, 1 to 6, default 3') }, ['path']),
  tool('search_files', 'Search the text of all project files. Returns file, line number and line.', { query: str('What to look for'), path: str('Folder or file to search in, default "."'), regex: flag('Treat the query as an extended regular expression'), files: str('Only files whose name matches, for example "*.ts"') }, ['query']),
  tool('read_file', 'Read a project file with line numbers. Images and PDF pages come back as pictures.', { path: str('File relative to the project'), start: int('First line, default 1'), lines: int('How many lines, default 400, at most 2000') }, ['path']),
];
const WRITE = [
  tool('edit_file', 'Replace one exact piece of text in a project file. Prefer this for changes to existing files.', { path: str('File relative to the project'), old_text: str('The exact current text including indentation, without line numbers. It must occur once unless all is true.'), new_text: str('The new text'), all: flag('Replace every occurrence') }, ['path', 'old_text', 'new_text']),
  tool('write_file', 'Create a project file or replace it completely. An existing file must have been read in this turn.', { path: str('File relative to the project'), content: str('The complete new content') }, ['path', 'content']),
  tool('delete_file', 'Delete one project file.', { path: str('File relative to the project') }, ['path']),
];
const RUN = [
  tool('run_command', 'Run a shell command in the project folder: tests, builds, linters, git, scripts. It runs in a sandbox without internet that can write only inside the project.', {
    command: str('The command line'), outside: flag('Run without the sandbox, for what needs the internet or other places, such as installing packages or git push. The boss is asked first.'),
    reason: str('One sentence for the boss, in the language of the chat: why this command is needed'), seconds: int('Time limit, default 120, at most 1800'), background: flag('For servers and watchers: returns at once and keeps running'),
  }, ['command', 'reason']),
  tool('background_command', 'Look at the output of a command that runs in the background, or stop it.', { id: str('Id from run_command'), stop: flag('Stop it') }, ['id']),
];
export const WORK_TOOLS = new Set([...READ, ...WRITE, ...RUN].map((t) => t.name));

/** The programs agents left running in the background, by topic. */
export class Background {
  /** `onEnd(item)` hears when a command ends by itself or is stopped. */
  constructor(onChange, onEnd = () => {}) {
    this.items = new Map();
    this.onChange = onChange;
    this.onEnd = onEnd;
  }
  list(topicId) { return [...this.items.values()].filter((p) => p.topicId === topicId).map(({ id, agentId, command, startedAt }) => ({ id, agentId, command, startedAt })); }
  add(topicId, agentId, command, child) {
    const item = { id: randomUUID().slice(0, 6), topicId, agentId, command, child, startedAt: new Date().toISOString(), output: new Output(16_000), code: null };
    child.stdout.setEncoding('utf8').on('data', (d) => item.output.add(d));
    child.stderr.setEncoding('utf8').on('data', (d) => item.output.add(d));
    child.on('close', (code) => {
      item.code = code ?? -1;
      // The last output stays readable for a while.
      setTimeout(() => this.ended.delete(item.id), 10 * 60_000).unref();
      this.ended.set(item.id, item);
      this.items.delete(item.id);
      this.onChange(topicId);
      this.onEnd(item);
    });
    this.items.set(item.id, item);
    this.onChange(topicId);
    return item;
  }
  ended = new Map();
  find(topicId, id) { return [this.items.get(id), this.ended.get(id)].find((p) => p?.topicId === topicId); }
  stop(topicId, id = null) { for (const p of this.items.values()) if (p.topicId === topicId && (!id || p.id === id)) endCommand(p.child); }
}

/** What one agent may do in the folder during one turn, and a record of what it did. */
export class WorkTurn {
  /** `ask({ command, reason })` resolves with true when the boss allows a command outside of the sandbox. */
  constructor({ root, access, topicId, agentId, sandbox, port, hidden, ask, background, onActivity = () => {} }) {
    Object.assign(this, { root, access, topicId, agentId, sandbox, port, hidden, ask, background, onActivity });
    this.controller = new AbortController();
    this.seen = new Map();
    this.touched = new Map();
    this.commands = [];
    this.pending = new Set();
    this.snapshot = null;
  }

  get tools() { return [...READ, ...(this.access !== 'read' ? WRITE : []), ...(this.access === 'full' ? RUN : [])]; }

  /** Turns a path from the model into a real one inside the folder. Links that lead outside are refused. */
  find(input, { exists = true, write = false } = {}) {
    const full = locate(this.root, String(input ?? '.'));
    if (!full || isInside(this.hidden, full)) throw new Error('That path is outside of the connected folder.');
    const inside = path.relative(this.root, full);
    if (isSecret(full)) throw new Error('This file holds secrets, so it stays closed for agents. Ask the boss about the one value you need to know, for example whether a variable is set.');
    if (write && /^\.council([\\/](logs([\\/]|$)|\.gitignore$)|$)/i.test(inside)) throw new Error('The progress log in .council/logs is written only by Council. Temporary files can go anywhere else in .council.');
    if (write && (/(^|[\\/])\.git([\\/]|$)/i.test(inside) || guarded.test(`/${inside}`))) throw new Error('Files of git itself and settings that start programs cannot be changed here.');
    // Older notes and lessons still name the single log of earlier versions.
    if (exists && !fs.existsSync(full) && /^\.council[\\/]logs[\\/]PROGRESS_LOG\.log$/i.test(inside)) throw new Error('PROGRESS_LOG.log is now the folder .council/logs: every topic has its own folder there (see .council/logs/INDEX.md) with conversation/ and activity/, one file a day. Search .council/logs/*/conversation first.');
    if (exists && !fs.existsSync(full)) throw new Error(`There is no ${inside || 'such folder'} in the project.`);
    return { full, name: inside.split(path.sep).join('/') || '.' };
  }

  async call(name, args) {
    if (!this.tools.some((t) => t.name === name)) throw new Error('The boss has not allowed this for the connected folder.');
    this.controller.signal.throwIfAborted();
    this.onActivity(...(name === 'run_command' ? ['command', args.command] : [WRITE.some((t) => t.name === name) ? 'edit' : 'read', args.path ?? null]));
    const job = (async () => this[name](args))();
    this.pending.add(job);
    try { return await job; } finally {
      this.pending.delete(job);
      if (!this.controller.signal.aborted) this.onActivity('think');
    }
  }

  /** Ends whatever is going on. Later calls fail with `message`. */
  close(message = 'The turn is over.') { this.controller.abort(new Error(message)); }

  /** Every file of the project that is worth watching: [path, stat]. Gives up on very large projects. */
  scan() {
    const found = new Map();
    const walk = (dir) => {
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (found.size > MAX_WATCHED || SKIP.has(e.name) || isInside(this.hidden, full)) continue;
        if (e.isDirectory()) walk(full);
        else if (e.isFile()) {
          const stat = fs.statSync(full, { throwIfNoEntry: false });
          if (stat) found.set(full, stat);
        }
      }
    };
    walk(this.root);
    return found.size > MAX_WATCHED ? null : found;
  }

  /** Keeps the files as they are before the first command, because commands change files too. */
  watch() {
    if (this.snapshot) return;
    this.snapshot = new Map();
    let total = 0;
    for (const [full, stat] of this.scan() ?? []) {
      const keep = stat.size <= 500_000 && total + stat.size <= 40_000_000;
      if (keep) total += stat.size;
      try { this.snapshot.set(full, { at: stat.mtimeMs, size: stat.size, data: keep ? fs.readFileSync(full) : null }); } catch { /* gone or closed */ }
    }
  }

  /** Finds what a command changed, leaving out what other members wrote at the same time. */
  compare() {
    const now = this.snapshot.size ? this.scan() : null;
    if (!now) return;
    const mine = (full) => {
      const writer = writers.get(full);
      return !writer || writer.turn === this || writer.hash !== (fs.existsSync(full) ? hash(fs.readFileSync(full)) : null);
    };
    const nameOf = (full) => path.relative(this.root, full).split(path.sep).join('/');
    for (const [full, stat] of now) {
      const old = this.snapshot.get(full);
      if (old && old.at === stat.mtimeMs && old.size === stat.size) continue;
      if ((!old || old.data) && stat.size <= MAX_FILE && mine(full)) this.remember(full, nameOf(full), old?.data ?? null);
    }
    for (const [full, old] of this.snapshot) if (!now.has(full) && old.data && mine(full)) this.remember(full, nameOf(full), old.data);
  }

  list_files({ path: where, depth = 3 }) {
    const { full, name } = this.find(where);
    if (!fs.statSync(full).isDirectory()) throw new Error(`${name} is a file. Use read_file.`);
    const lines = [];
    const walk = (dir, level) => {
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      entries.sort((a, b) => b.isDirectory() - a.isDirectory() || a.name.localeCompare(b.name));
      for (const e of entries) {
        if (lines.length >= 800) return;
        const child = path.join(dir, e.name);
        if (SKIP.has(e.name) || isInside(this.hidden, child)) continue;
        lines.push(`${'  '.repeat(level)}${e.name}${e.isDirectory() ? '/' : ''}`);
        if (e.isDirectory() && level + 1 < Math.min(Math.max(depth, 1), 6)) walk(child, level + 1);
      }
    };
    walk(full, 0);
    return `${name === '.' ? path.basename(this.root) : name}/\n${lines.map((l) => `  ${l}`).join('\n') || '  (empty)'}${lines.length >= 800 ? '\n[More files exist. Look into one folder at a time.]' : ''}`;
  }

  search_files({ query, path: where = '.', regex = false, files }) {
    const { name } = this.find(where);
    if (!String(query ?? '').trim()) throw new Error('The query is empty.');
    const args = ['-rnHIi', regex ? '-E' : '-F', ...[...SKIP].flatMap((d) => [`--exclude-dir=${d}`]), ...['.env', '.env.*', '*.pem', '*.key', '.npmrc', 'id_rsa*'].map((f) => `--exclude=${f}`), ...(files ? [`--include=${files}`] : []), '-e', query, '--', name === '.' ? '.' : `./${name}`];
    return new Promise((resolve, reject) => {
      const child = spawn('grep', args, { cwd: this.root, signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(60_000)]), stdio: ['ignore', 'pipe', 'pipe'] });
      const lines = [];
      let rest = '';
      let error = '';
      child.stdout.setEncoding('utf8').on('data', (d) => {
        const parts = (rest + d).split('\n');
        rest = parts.pop().slice(0, 2000);
        for (const line of parts) {
          const clean = line.replace(/^\.\//, '');
          const [file] = clean.split(':');
          if (lines.length < 200 && !isSecret(file) && !isInside(this.hidden, path.join(this.root, file))) lines.push(clean.slice(0, 300));
        }
        if (lines.length >= 200) child.kill();
      });
      child.stderr.setEncoding('utf8').on('data', (d) => { error = (error + d).slice(0, 500); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 2 && !lines.length) reject(new Error(error || 'The search failed.'));
        else resolve(lines.length ? `${lines.join('\n')}${lines.length >= 200 ? '\n[Only the first 200 matches. Narrow the search.]' : ''}` : 'Nothing found.');
      });
    });
  }

  /** Returns text, or { file } for pictures and PDFs, which the caller turns into images. */
  read_file({ path: where, start = 1, lines = 400 }) {
    const { full, name } = this.find(where);
    if (fs.statSync(full).isDirectory()) throw new Error(`${name} is a folder. Use list_files.`);
    if (/\.(png|jpe?g|gif|webp|pdf)$/i.test(full)) return { file: full, page: start > 1 ? start : undefined };
    if (fs.statSync(full).size > 20_000_000) throw new Error('The file is too large to read.');
    const data = fs.readFileSync(full);
    if (isBinary(data)) throw new Error('This is a binary file.');
    this.seen.set(full, hash(data));
    const all = data.toString('utf8').split('\n');
    const first = Math.max(1, start);
    const out = [];
    let size = 0;
    for (let i = first; i <= all.length && out.length < Math.min(lines, 2000) && size < 60_000; i++) {
      const line = all[i - 1].replace(/\r$/, '').slice(0, 2000);
      size += line.length;
      out.push(`${i}\t${line}`);
    }
    const last = first + out.length - 1;
    return `${name}, lines ${first} to ${last} of ${all.length}\n${out.join('\n')}${last < all.length ? `\n[Continue with start ${last + 1}.]` : ''}`;
  }

  /** Remembers how a file looked before this turn touched it first. */
  remember(full, name, before) { if (!this.touched.has(full)) this.touched.set(full, { name, before }); }

  put(full, name, before, after) {
    if (Buffer.byteLength(after) > MAX_FILE) throw new Error('The file would be too large.');
    this.remember(full, name, before);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, after);
    this.seen.set(full, hash(after));
    writers.set(full, { turn: this, hash: hash(after) });
  }

  edit_file({ path: where, old_text: old, new_text: next, all = false }) {
    const { full, name } = this.find(where, { write: true });
    const before = fs.readFileSync(full);
    if (before.length > MAX_FILE || isBinary(before)) throw new Error('This file cannot be edited as text.');
    const text = before.toString('utf8');
    // Files with Windows line ends are read without them, so the model cannot know they are there.
    const crlf = text.includes('\r\n') && !text.includes(old);
    const [from, to] = crlf ? [old, next].map((s) => s.replace(/\r?\n/g, '\r\n')) : [old, next];
    if (!from) throw new Error('old_text is empty. Use write_file to create a file.');
    const count = text.split(from).length - 1;
    if (!count) throw new Error(`old_text was not found in ${name}. Read the file again and copy the text exactly.`);
    if (count > 1 && !all) throw new Error(`old_text occurs ${count} times in ${name}. Include more lines around it, or set all.`);
    this.put(full, name, before, all ? text.split(from).join(to) : text.replace(from, () => to));
    return `Changed ${name}${count > 1 ? ` in ${count} places` : ''}.`;
  }

  write_file({ path: where, content }) {
    const { full, name } = this.find(where, { exists: false, write: true });
    const before = fs.existsSync(full) ? fs.readFileSync(full) : null;
    if (before && this.seen.get(full) !== hash(before)) throw new Error(`${name} already exists and you have not read its current version. Read it first, then decide.`);
    this.put(full, name, before, String(content ?? ''));
    return `${before ? 'Replaced' : 'Created'} ${name}.`;
  }

  delete_file({ path: where }) {
    const { full, name } = this.find(where, { write: true });
    if (!fs.statSync(full).isFile()) throw new Error('Only single files can be deleted with this tool.');
    if (fs.statSync(full).size > MAX_FILE) throw new Error('The file is too large to be kept for undo, so it was not deleted.');
    this.remember(full, name, fs.readFileSync(full));
    fs.rmSync(full);
    writers.set(full, { turn: this, hash: null });
    return `Deleted ${name}.`;
  }

  async run_command({ command, outside = false, reason = '', seconds = 120, background = false }) {
    const line = String(command ?? '').trim();
    if (!line) throw new Error('The command is empty.');
    const sandboxed = this.sandbox && !outside;
    const record = { command: line.slice(0, 2000), outside: !sandboxed, code: null, seconds: 0, output: '' };
    if (!sandboxed) {
      this.onActivity('approval', line);
      if (!(await this.ask({ command: line, reason: String(reason).slice(0, 500), signal: this.controller.signal }))) {
        this.commands.push({ ...record, denied: true });
        return 'The boss did not allow this command. Do not try it in another way. Go on without it or explain what is missing.';
      }
    }
    this.controller.signal.throwIfAborted();
    this.onActivity('command', line);
    this.watch();
    const options = { command: line, root: this.root, sandboxed, port: this.port, hidden: this.hidden };
    if (background) {
      const item = this.background.add(this.topicId, this.agentId, line, startCommand(options));
      await new Promise((resolve) => setTimeout(resolve, 4000));
      this.compare();
      this.commands.push({ ...record, background: true, code: item.code, output: String(item.output).slice(-2000) });
      return `${item.code === null ? `Running in the background with id ${item.id}.` : `Ended at once with code ${item.code}.`}\n${item.output}`;
    }
    this.commands.push(record);
    try {
      const result = await runCommand({ ...options, signal: this.controller.signal, timeout: Math.min(Math.max(seconds, 1), 1800) * 1000 });
      Object.assign(record, { code: result.code, seconds: result.seconds, output: result.output.slice(-2000) });
      return this.describe(result, sandboxed, seconds);
    } finally {
      this.compare();
    }
  }

  describe(result, sandboxed, seconds) {
    const hint = sandboxed && result.code !== 0 && /operation not permitted|EPERM|EACCES|ENOTFOUND|could not resolve|getaddrinfo|network/i.test(result.output) ? '\n[This may be the sandbox. If the command really needs the internet or another place, run it again with outside set to true.]' : '';
    return `${result.timedOut ? `Stopped after ${seconds} seconds.` : `Exit code ${result.code}, ${result.seconds} s.`}\n${result.output || '(no output)'}${hint}`;
  }

  background_command({ id, stop = false }) {
    const item = this.background.find(this.topicId, id);
    if (!item) throw new Error('There is no such background command.');
    if (stop) this.background.stop(this.topicId, id);
    return `${item.code !== null ? `Ended with code ${item.code}.` : stop ? 'Stopping.' : 'Still running.'}\n${item.output}`;
  }

  /** Ends the turn and returns what it did, or null. Earlier versions of changed files go to the folder `where()` names. */
  async finish(where) {
    this.close();
    await Promise.allSettled([...this.pending]);
    for (const [full, writer] of writers) if (writer.turn === this) writers.set(full, { turn: null, hash: writer.hash });
    const store = where();
    if (!store) return null;
    const changes = [];
    let more = 0;
    for (const [full, { name, before }] of this.touched) {
      const after = fs.existsSync(full) ? fs.readFileSync(full) : null;
      if (before === null && after === null) continue;
      if (before && after && before.equals(after)) continue;
      if (changes.length >= MAX_CHANGES) { more++; continue; }
      const binary = isBinary(before) || isBinary(after);
      const text = (data) => (data === null || binary ? '' : data.toString('utf8'));
      const change = { id: randomUUID().slice(0, 13), path: name, kind: before === null ? 'created' : after === null ? 'deleted' : 'edited', ...diffStats(text(before), text(after)) };
      fs.mkdirSync(store, { recursive: true });
      const pack = (data) => (data === null ? null : data.toString('base64'));
      writeJson(path.join(store, `${change.id}.json`), { root: this.root, path: name, before: pack(before), after: pack(after) }, 0o600);
      changes.push(change);
    }
    return changes.length || this.commands.length ? { changes, more, commands: this.commands.slice(-30) } : null;
  }
}

const unpack = (data) => (data === null ? null : Buffer.from(data, 'base64'));

export function readChange(store, id) {
  const file = path.join(store, `${id}.json`);
  if (!/^[\w-]+$/.test(id) || !fs.existsSync(file)) throw new CodedError('change_missing', { status: 404 });
  const { before, after, ...rest } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { ...rest, before: unpack(before), after: unpack(after) };
}

/** Puts a file back as it was, but only if nobody has changed it since. */
export function undoChange(store, id) {
  const change = readChange(store, id);
  const full = fs.existsSync(change.root) ? locate(change.root, change.path) : null;
  const now = full && fs.existsSync(full) ? fs.readFileSync(full) : null;
  const same = now === null ? change.after === null : change.after !== null && now.equals(change.after);
  if (!full || !same) throw new CodedError('change_outdated', { status: 409, params: { name: change.path } });
  if (change.before === null) fs.rmSync(full);
  else {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, change.before);
  }
}
