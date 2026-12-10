// Council: runs one subagent turn through the locally installed Claude Code or Codex CLI.
// Every run is isolated: no shell of its own, no hooks, files limited to the given folders.
// Secrets of attached MCP servers travel in a private temp file or in the environment, never in the command line.
// Author: Vugar Safarzada
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CLAUDE_BIN, CODEX_BIN, CodedError } from './config.js';
import { EFFORTS, fitEffort } from '../public/shared/catalog.js';
import { stripEmDash } from '../public/shared/text.js';

const ENV_WRAPPER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mcp-env.js');
const PRODUCT = { claude: 'Claude Code', codex: 'Codex' };
const running = new Set();
process.on('exit', () => running.forEach((child) => child.kill('SIGKILL')));

function cleanEnv(extra = {}) {
  const keep = new Set(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CODEX_HOME', 'CODEX_API_KEY']);
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(CLAUDE|AI_AGENT|ORCA_|CODEX_|COUNCIL_)/.test(key) && !keep.has(key)) continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

function explain(raw, provider) {
  const detail = stripEmDash(raw || '').trim().slice(0, 300);
  const params = { product: PRODUCT[provider], command: provider, detail };
  if (/log ?in|authenticat|oauth|api key|\b401\b/i.test(detail)) return new CodedError('engine_login', { fatal: true, params });
  if (/usage limit|rate limit|limit reached|credit|quota|\b429\b/i.test(detail)) return new CodedError('engine_limit', { fatal: true, params });
  return new CodedError(detail ? 'engine_other' : 'engine_empty', { params });
}

/** Starts a CLI that prints one JSON event per line and resolves with whatever `result()` returns at the end. */
function runJsonl({ bin, provider, args, cwd, env, input, onEvent, result, spent, onUsage, signal, timeout }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    running.add(child);
    let buffer = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const stop = () => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    };
    const onAbort = () => { stop(); finish(reject, signal.reason); };
    const timer = setTimeout(() => { stop(); finish(reject, new CodedError('engine_timeout', { params: { product: PRODUCT[provider] } })); }, timeout);
    signal?.addEventListener('abort', onAbort, { once: true });
    const handle = (line) => {
      if (!line.trim()) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      onEvent(event);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(handle);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', (error) => {
      running.delete(child);
      finish(reject, error.code === 'ENOENT'
        ? new CodedError('engine_missing', { fatal: true, params: { product: PRODUCT[provider], command: provider } })
        : explain(error.message, provider));
    });
    child.on('close', () => {
      running.delete(child);
      handle(buffer);
      // Tokens are spent also when the answer is unusable or the turn was stopped.
      const usage = spent?.();
      if (usage) try { onUsage?.(usage); } catch (error) { console.error('Usage:', error.message); }
      const { value, error } = result();
      if (value) finish(resolve, value);
      else finish(reject, explain(error || stderr, provider));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const pairs = (list) => Object.fromEntries((list ?? []).filter((p) => p.key).map((p) => [p.key, p.value]));
const enabled = (servers) => (servers ?? []).filter((s) => s.enabled);

function runClaude(o, work) {
  const tools = o.web || o.files ? [o.files && 'Read', o.web && 'WebSearch', o.web && 'WebFetch'].filter(Boolean) : [];
  const servers = {};
  const allowed = tools.filter((t) => t !== 'Read');
  if (o.mcpUrl) servers.council = { type: 'http', url: o.mcpUrl };
  for (const s of enabled(o.mcp)) {
    servers[s.name] = s.type === 'http'
      ? { type: 'http', url: s.url, headers: pairs(s.headers) }
      : { type: 'stdio', command: s.command, args: s.args, env: pairs(s.env) };
  }
  const args = [
    '-p', '--output-format', 'stream-json', '--verbose', '--model', o.model, '--effort', o.effort,
    '--restricted', '--strict-mcp-config', '--setting-sources', '',
    '--permission-mode', 'dontAsk', '--no-session-persistence', '--disable-slash-commands', '--no-chrome',
    '--tools', tools.join(','), '--system-prompt', o.system, '--json-schema', JSON.stringify(o.schema),
  ];
  if (Object.keys(servers).length) {
    const file = path.join(work, 'mcp.json');
    fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
    args.push('--mcp-config', file);
    allowed.push(...Object.keys(servers).map((name) => `mcp__${name}`));
  }
  if (allowed.length) args.push('--allowedTools', allowed.join(','));
  for (const dir of o.addDirs ?? []) args.push('--add-dir', dir);
  let last = null;
  return runJsonl({
    spent: () => last?.usage && { input: (last.usage.input_tokens ?? 0) + (last.usage.cache_creation_input_tokens ?? 0) + (last.usage.cache_read_input_tokens ?? 0), cached: last.usage.cache_read_input_tokens ?? 0, output: last.usage.output_tokens ?? 0 },
    onUsage: o.onUsage,
    bin: CLAUDE_BIN, provider: 'claude', args, cwd: o.cwd, env: cleanEnv({ MCP_TIMEOUT: '60000', MCP_TOOL_TIMEOUT: String(o.timeout), MAX_MCP_OUTPUT_TOKENS: '60000' }), input: o.prompt, signal: o.signal, timeout: o.timeout,
    onEvent(event) {
      if (event.type === 'result') last = event;
      if (event.type !== 'assistant') return;
      for (const block of event.message?.content ?? []) if (block.type === 'tool_use') o.onTool?.(block.name);
    },
    result: () => ({ value: !last?.is_error && last?.structured_output, error: last?.result || last?.errors?.join(' ') }),
  });
}

const CODEX_OFF = [
  'shell_tool', 'unified_exec', 'apps', 'plugins', 'remote_plugin', 'multi_agent', 'hooks', 'image_generation', 'computer_use', 'browser_use', 'in_app_browser',
  'goals', 'skill_search', 'tool_suggest', 'view_image', 'sleep_tool', 'shell_snapshot', 'workspace_dependencies', 'memories',
];
/** JSON strings, numbers, booleans and arrays are valid TOML. Only objects need another spelling. */
const toml = (v) => {
  if (Array.isArray(v)) return `[${v.map(toml).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}=${toml(x)}`).join(',')}}`;
  return JSON.stringify(v);
};

/** Codex gets no shell and no disk access at all. It opens chat files through the council server instead. */
function runCodex(o, work) {
  const system = path.join(work, 'system.md');
  const schema = path.join(work, 'schema.json');
  fs.writeFileSync(system, o.system);
  fs.writeFileSync(schema, JSON.stringify(o.schema));
  const secrets = {};
  const config = {
    project_doc_max_bytes: 0, web_search: o.web ? 'live' : 'disabled', model_reasoning_effort: o.effort, approval_policy: 'never',
    'agents.enabled': false, 'skills.include_instructions': false, 'skills.bundled.enabled': false,
    include_permissions_instructions: false, include_environment_context: false, include_collaboration_mode_instructions: false, include_apps_instructions: false,
    default_permissions: 'council', 'permissions.council.filesystem': { ':minimal': 'read' }, model_instructions_file: system, tool_output_token_limit: 30_000,
  };
  const direct = [];
  const attach = (name, value) => {
    config[`mcp_servers.${name}`] = { ...value, default_tools_approval_mode: 'approve', startup_timeout_sec: 60, tool_timeout_sec: o.timeout / 1000 };
    direct.push(`mcp__${name}`);
  };
  if (o.mcpUrl) attach('council', { url: o.mcpUrl });
  enabled(o.mcp).forEach((s, i) => {
    const names = {};
    for (const [key, value] of Object.entries(pairs(s.type === 'http' ? s.headers : s.env))) {
      const variable = `COUNCIL_MCP${i}_${Object.keys(names).length}`;
      names[key] = variable;
      secrets[variable] = value;
    }
    if (s.type === 'http') attach(s.name, { url: s.url, env_http_headers: names });
    else attach(s.name, { command: process.execPath, args: [ENV_WRAPPER, JSON.stringify(names), s.command, ...s.args], env_vars: Object.values(names) });
  });
  if (direct.length) config['code_mode.direct_only_tool_namespaces'] = direct;
  const args = [
    'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-C', o.cwd, '-m', o.model, '--output-schema', schema,
    ...CODEX_OFF.flatMap((name) => ['--disable', name]),
    ...Object.entries(config).flatMap(([key, value]) => ['-c', `${key}=${toml(value)}`]), '-',
  ];
  let answer = null;
  let error = '';
  let usage = null;
  return runJsonl({
    spent: () => usage,
    onUsage: o.onUsage,
    bin: CODEX_BIN, provider: 'codex', args, cwd: o.cwd, env: cleanEnv(secrets), input: o.prompt, signal: o.signal, timeout: o.timeout,
    onEvent(event) {
      const item = event.item;
      if (event.type === 'item.started' || event.type === 'item.completed') {
        if (item.type === 'mcp_tool_call' && event.type === 'item.started') o.onTool?.(`mcp__${item.server}__${item.tool}`);
        if (item.type === 'web_search') o.onTool?.('WebSearch');
        if (item.type === 'agent_message' && event.type === 'item.completed') {
          // Comments between tool calls are plain text, the final answer is the one that matches the schema.
          try {
            const value = JSON.parse(item.text);
            if (o.schema.required.every((key) => key in value)) answer = value;
          } catch { /* not the final answer */ }
        }
      } else if (event.type === 'turn.completed' && event.usage) {
        const u = event.usage;
        usage = { input: (usage?.input ?? 0) + (u.input_tokens ?? 0), cached: (usage?.cached ?? 0) + (u.cached_input_tokens ?? 0), output: (usage?.output ?? 0) + (u.output_tokens ?? 0) };
      } else if (event.type === 'turn.failed' || event.type === 'error') {
        error = event.error?.message ?? event.message ?? error;
        try { error = JSON.parse(error).error?.message ?? error; } catch { /* already plain text */ }
      }
    },
    result: () => ({ value: answer, error }),
  });
}

const PATIENCE = { high: 10, xhigh: 15, max: 25 };

/** Finds the model "latest:sol" stands for. Its newest version may know fewer efforts than the one the agent was set up with. */
async function newestCodex(o) {
  if (!o.model.startsWith('latest:')) return;
  const model = (await checkEngines()).codex.models.find((m) => m.id === o.model);
  if (!model) throw explain(`There is no ${o.model.slice(7)} model in the Codex catalogue now.`, 'codex');
  Object.assign(o, { model: model.runs, effort: fitEffort(o.effort, model.efforts) });
}

/**
 * Runs an agent and returns the object that matches `schema`.
 * Options: provider, model, effort, cwd, addDirs, system, prompt, schema, files, web, mcpUrl, mcp, minutes, onTool(name),
 * onUsage({ input, cached, output }), signal. `input` counts every token read, `cached` the part read from the cache.
 */
export async function runAgent(options) {
  const o = { provider: 'claude', effort: 'low', ...options };
  if (o.provider === 'codex') await newestCodex(o);
  o.timeout = (o.minutes ?? PATIENCE[o.effort] ?? 5) * 60_000;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'council-run-'));
  try {
    return await (o.provider === 'codex' ? runCodex : runClaude)(o, work);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

const capture = (bin, args, input = '') => new Promise((resolve) => {
  const child = spawn(bin, args, { env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  const chunks = [];
  const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
  child.stdout.on('data', (d) => chunks.push(d));
  child.on('error', () => { clearTimeout(timer); resolve(null); });
  child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? Buffer.concat(chunks).toString('utf8') : null); });
});

/** Asks Claude Code what it offers. This is a question to the program itself, no model is called. */
const askClaude = () => capture(CLAUDE_BIN, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--restricted', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--tools', ''],
  `${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`);

/**
 * Turns that answer into [{ id, label, family, version, latest, efforts }]. Names such as "opus" follow the newest
 * version, full names such as "claude-opus-4-8" stay where they are. Returns [] when the answer cannot be used.
 */
export function claudeModels(output) {
  let list = [];
  for (const line of String(output ?? '').split('\n')) {
    try { list = JSON.parse(line).response?.response?.models ?? list; } catch { /* not an event */ }
  }
  const models = [];
  for (const m of Array.isArray(list) ? list : []) {
    const [, family, version] = String(m.displayName).match(/^([A-Z][a-z]+) (\d+(?:\.\d+)*)$/) ?? [];
    const full = String(m.resolvedModel ?? m.value);
    if (!family || !full.startsWith(`claude-${family.toLowerCase()}-`)) continue;
    const common = { label: m.displayName, family, version, efforts: (m.supportedEffortLevels ?? []).filter((e) => e in EFFORTS) };
    const latest = m.value === family.toLowerCase();
    if (!latest && m.value !== full) continue;
    models.push({ id: m.value, ...common, latest });
    // The newest version can also be kept for good.
    if (latest) models.push({ id: full, ...common, latest: false });
  }
  const unique = models.filter((m, i) => models.findIndex((x) => x.id === m.id) === i);
  return unique.some((m) => m.latest) ? unique : [];
}

/**
 * Reads the catalogue of Codex into the same form. Codex has no names that follow the newest version, so "latest:sol"
 * is Council's own and `runs` says which model it stands for now. Models outside of the pattern keep only their label.
 */
export function codexModels(output) {
  let list = [];
  try { list = JSON.parse(output).models.filter((m) => m.visibility === 'list'); } catch { /* Codex is missing or too old to list models */ }
  const models = list.map((m) => {
    const efforts = (m.supported_reasoning_levels ?? []).map((r) => r.effort).filter((e) => e in EFFORTS);
    const [, version, family] = m.slug.match(/^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/) ?? [];
    if (!version) return { id: m.slug, label: m.display_name, efforts };
    const name = family[0].toUpperCase() + family.slice(1);
    return { id: m.slug, label: `GPT-${version} ${name}`, family: name, version, latest: false, efforts };
  });
  return models.flatMap((m) => {
    const same = models.filter((x) => m.family && x.family === m.family);
    if (same[0] !== m) return [m];
    const newest = same.reduce((a, b) => (b.version.localeCompare(a.version, 'en', { numeric: true }) > 0 ? b : a));
    return [{ ...newest, id: `latest:${m.family.toLowerCase()}`, latest: true, runs: newest.id }, m];
  });
}

/** For a Claude Code that does not answer the question above. */
const CLAUDE_MODELS = [['opus', 'Opus'], ['fable', 'Fable'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']]
  .map(([id, label]) => ({ id, label, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }));

let engines = null;
/** Which CLIs are installed and what they offer. Both list their own models, so new ones appear by themselves. */
export function checkEngines() {
  if (engines && Date.now() - engines.at < 10 * 60_000) return engines.value;
  const value = (async () => {
    const [claude, offer, codex, catalogue] = await Promise.all([capture(CLAUDE_BIN, ['--version']), askClaude(), capture(CODEX_BIN, ['--version']), capture(CODEX_BIN, ['debug', 'models'])]);
    const own = claudeModels(offer);
    const models = codexModels(catalogue);
    const result = {
      claude: { ok: Boolean(claude), version: claude?.trim() ?? null, models: own.length ? own : CLAUDE_MODELS },
      codex: { ok: Boolean(codex) && models.length > 0, version: codex?.trim() ?? null, models },
    };
    if (!result.claude.ok || !result.codex.ok) engines = null;
    return result;
  })();
  engines = { at: Date.now(), value };
  return value;
}
