// Council: runs the commands of agents. On macOS they run in a sandbox that can write only inside the
// connected folder, has no internet and cannot reach Council itself. Anything else needs the boss's yes.
// Author: Vugar Safarzada
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const TOOL = '/usr/bin/sandbox-exec';
const HOME = os.homedir();
const running = new Set();
process.on('exit', () => running.forEach((child) => kill(child, 'SIGKILL')));

/** Places that hold keys, passwords, histories and other people's letters. Sandboxed commands cannot read them. */
const PRIVATE = [
  '.ssh', '.aws', '.azure', '.kube', '.gnupg', '.docker', '.password-store', '.claude', '.claude.json', '.codex', '.netrc', '.npmrc', '.pypirc', '.git-credentials', '.zsh_history', '.bash_history', '.zsh_sessions',
  '.config/gh', '.config/gcloud', '.config/anthropic', 'Desktop', 'Documents', 'Downloads', 'Pictures', 'Movies', 'Music',
  'Library/Application Support', 'Library/Containers', 'Library/Group Containers', 'Library/Cookies', 'Library/Keychains', 'Library/Mail', 'Library/Messages', 'Library/Mobile Documents', 'Library/Safari',
].map((p) => path.join(HOME, p));

export const isInside = (dir, file) => file === dir || file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/**
 * Settings that start programs later, outside of the sandbox, and the progress log of Council. The rest of .council
 * is the place for temporary files of members. The folders themselves are included, because they could otherwise be
 * moved away, changed and moved back.
 */
export const GUARDED = String.raw`/\.(git|claude|codex)$|/\.git/((modules|worktrees)/.*/)?(hooks(/|$)|config$|config\.worktree$|commondir$)|/\.claude/(hooks(/|$)|settings[^/]*$)|/\.codex/|/\.council($|/logs(/|$)|/\.gitignore$)`;
/** Sandbox rules know no "ignore case", but a new .GIT is a .git for macOS. */
const anyCase = GUARDED.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);

/** The last rule that matches wins, so what is open inside a closed place comes after it. */
function profile(outer, inner, port) {
  return `(version 1)
(deny default)
(allow process-exec process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow sysctl-read)
(allow file-read* file-test-existence)
(allow file-write* (subpath (param "ROOT")) (subpath (param "TEMP")))
(allow file-write-data (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty"))
(allow file-ioctl (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+"))
(allow pseudo-tty)
(allow ipc-posix-sem ipc-posix-shm)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.opendirectoryd.membership") (global-name "com.apple.PowerManagement.control") (global-name "com.apple.logd") (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center") (global-name "com.apple.trustd.agent"))
(allow system-socket)
(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))
; Without "with no-log" this rule is dropped, because it repeats the default action.
(deny network-outbound (remote ip "localhost:${port}") (with no-log))
${outer.map((_, i) => `(deny file-read* (subpath (param "OUTER${i}")) (with no-log))`).join('\n')}
(allow file-read-metadata)
(allow file-read* (subpath (param "ROOT")) (subpath (param "TEMP")))
${inner.map((_, i) => `(deny file-read* file-write* (subpath (param "INNER${i}")) (with no-log))`).join('\n')}
(deny file-write* (require-all (subpath (param "ROOT")) (regex #"${anyCase}")) (with no-log))
`;
}

function kill(child, signal = 'SIGTERM') {
  // Every command leads its own process group, so whatever it started ends with it.
  try { process.kill(-child.pid, signal); } catch { /* already gone */ }
}
export function endCommand(child) {
  kill(child);
  setTimeout(() => kill(child, 'SIGKILL'), 2000).unref();
}

function environment(temp, sandboxed) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(CLAUDE|CODEX|COUNCIL|ANTHROPIC|OPENAI|ORCA|AI_AGENT|npm_)|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|_KEY$/i.test(key)) continue;
    if (sandboxed && key === 'SSH_AUTH_SOCK') continue;
    env[key] = value;
  }
  return {
    ...env, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb', PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0',
    ...(sandboxed ? { TMPDIR: temp, npm_config_cache: path.join(temp, 'npm'), npm_config_userconfig: '/dev/null', npm_config_update_notifier: 'false', PYTHONDONTWRITEBYTECODE: '1' } : {}),
  };
}

const temps = new Map();
function tempFor(root) {
  if (!temps.has(root)) temps.set(root, fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'council-work-'))));
  return temps.get(root);
}
process.on('exit', () => { for (const dir of temps.values()) fs.rmSync(dir, { recursive: true, force: true }); });

/** Starts a shell command in `root`. Returns the child process. `port` and the folder `hidden` are Council's own. */
export function startCommand({ command, root, sandboxed, port, hidden }) {
  const temp = tempFor(root);
  const shell = process.platform === 'win32' ? [process.env.ComSpec || 'cmd.exe', '/d', '/s', '/c', command] : ['/bin/bash', '-c', command];
  let line = shell;
  if (sandboxed) {
    const closed = [...PRIVATE, hidden].filter((p) => p && fs.existsSync(p)).map((p) => fs.realpathSync.native(p));
    const inner = closed.filter((p) => isInside(root, p));
    const outer = closed.filter((p) => !inner.includes(p));
    const named = (name, list) => list.flatMap((p, i) => ['-D', `${name}${i}=${p}`]);
    line = [TOOL, '-D', `ROOT=${root}`, '-D', `TEMP=${temp}`, ...named('OUTER', outer), ...named('INNER', inner), '-p', profile(outer, inner, port), ...shell];
  }
  const child = spawn(line[0], line.slice(1), { cwd: root, env: environment(temp, sandboxed), stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  running.add(child);
  child.on('error', () => running.delete(child));
  child.on('close', () => running.delete(child));
  return child;
}

/** Keeps the beginning and the end of long output, because errors are usually at one of them. */
export class Output {
  constructor(limit = 24_000) { Object.assign(this, { limit, head: '', tail: '', skipped: 0 }); }
  add(chunk) {
    let text = String(chunk);
    const room = this.limit / 2 - this.head.length;
    if (room > 0) { this.head += text.slice(0, room); text = text.slice(room); }
    this.tail += text;
    const over = this.tail.length - this.limit / 2;
    if (over > 0) { this.skipped += over; this.tail = this.tail.slice(over); }
  }
  toString() { return this.skipped ? `${this.head}\n[... ${this.skipped} characters left out ...]\n${this.tail}` : this.head + this.tail; }
}

/** Runs a command to its end. Resolves with { code, output, seconds, timedOut }. */
export function runCommand({ signal, timeout, ...options }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const started = Date.now();
    const output = new Output();
    const child = startCommand(options);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; endCommand(child); }, timeout);
    const onAbort = () => endCommand(child);
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = (fn, value) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fn(value); };
    child.stdout.setEncoding('utf8').on('data', (d) => output.add(d));
    child.stderr.setEncoding('utf8').on('data', (d) => output.add(d));
    child.on('error', (error) => done(reject, error));
    const end = (code) => (signal?.aborted ? done(reject, signal.reason) : done(resolve, { code: code ?? -1, output: String(output), seconds: Math.round((Date.now() - started) / 100) / 10, timedOut }));
    // Something the command left running with "&" would keep its output open forever.
    child.on('exit', (code) => { setTimeout(() => kill(child, 'SIGKILL'), 500).unref(); setTimeout(() => end(code), 2500).unref(); });
    child.on('close', end);
  });
}

let tested = null;
/** Tries the sandbox out for real. If it lets anything through, it is not used and every command needs approval. */
export function sandboxWorks() {
  tested ??= (async () => {
    if (process.platform !== 'darwin' || !fs.existsSync(TOOL)) return false;
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'council-test-')));
    const root = path.join(base, 'in');
    fs.mkdirSync(root);
    const server = http.createServer((req, res) => res.end('reached'));
    try {
      await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).on('error', reject));
      const { port } = server.address();
      const command = `echo a > ok.txt; echo b > ../leak.txt; curl -s -m 3 http://127.0.0.1:${port}/ > net.txt; curl -s -m 3 "http://[::ffff:127.0.0.1]:${port}/" >> net.txt; true`;
      await runCommand({ command, root, sandboxed: true, port, timeout: 15_000 });
      const read = (name) => (fs.existsSync(path.join(base, name)) ? fs.readFileSync(path.join(base, name), 'utf8') : null);
      return read('in/ok.txt') === 'a\n' && read('leak.txt') === null && read('in/net.txt') === '';
    } catch {
      return false;
    } finally {
      server.close();
      fs.rmSync(base, { recursive: true, force: true });
      temps.delete(root);
    }
  })();
  return tested;
}
