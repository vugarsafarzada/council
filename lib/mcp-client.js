// Council: connects to an MCP server once to check it and to learn which tools it has.
// Author: Vugar Safarzada
import { spawn } from 'node:child_process';
import { CodedError } from './config.js';
import { stripEmDash } from '../public/shared/text.js';

const INIT = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'council', version: '2.0.0' } };
const pairs = (list) => Object.fromEntries((list ?? []).filter((p) => p.key).map((p) => [p.key, p.value]));
const fail = (detail) => new CodedError('mcp_failed', { status: 502, params: { detail: stripEmDash(detail).trim().slice(0, 300) } });

async function overHttp(server, signal) {
  let session = {};
  let id = 0;
  const send = async (method, params, notification = false) => {
    const response = await fetch(server.url, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...pairs(server.headers), ...session },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(notification ? {} : { id: ++id }) }),
    });
    if (!response.ok) throw fail(`HTTP ${response.status}`);
    const sid = response.headers.get('mcp-session-id');
    if (sid) session = { ...session, 'mcp-session-id': sid };
    if (notification) return response.body?.cancel();
    if (!response.headers.get('content-type')?.includes('text/event-stream')) return (await response.json());
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop();
      for (const event of events) {
        const data = event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
        if (!data) continue;
        const message = JSON.parse(data);
        if (message.id === id) return message;
      }
    }
    throw fail('no answer');
  };
  return exchange(send, (version) => { session = { ...session, 'mcp-protocol-version': version }; });
}

function overStdio(server, signal) {
  const child = spawn(server.command, server.args, { env: { ...process.env, ...pairs(server.env) }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let buffer = '';
  let stderr = '';
  let id = 0;
  const end = (error) => { for (const { reject } of waiting.values()) reject(error); waiting.clear(); };
  signal.addEventListener('abort', () => end(fail(stderr.slice(-200) || 'timeout')));
  child.on('error', (error) => end(fail(error.message)));
  child.on('close', () => end(fail(stderr.slice(-300) || 'the server stopped')));
  child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      try {
        const message = JSON.parse(line);
        waiting.get(message.id)?.resolve(message);
        waiting.delete(message.id);
      } catch { /* servers sometimes print banners */ }
    }
  });
  const send = (method, params, notification = false) => new Promise((resolve, reject) => {
    const message = { jsonrpc: '2.0', method, params, ...(notification ? {} : { id: ++id }) };
    if (notification) resolve();
    else waiting.set(message.id, { resolve, reject });
    child.stdin.write(`${JSON.stringify(message)}\n`);
  });
  return exchange(send, () => {}).finally(() => {
    child.stdin.end();
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 2000).unref();
  });
}

async function exchange(send, onVersion) {
  const unwrap = (message) => { if (message.error) throw fail(message.error.message); return message.result; };
  const hello = unwrap(await send('initialize', INIT));
  onVersion(hello.protocolVersion);
  await send('notifications/initialized', {}, true);
  const tools = [];
  let cursor;
  do {
    const page = unwrap(await send('tools/list', cursor ? { cursor } : {}));
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor && tools.length < 500);
  return tools.map((t) => ({ name: t.name, description: stripEmDash(t.description ?? '').replace(/\s+/g, ' ').slice(0, 200) }));
}

/** Returns the server's tools as [{ name, description }], or throws a CodedError. */
export async function probeMcp(server) {
  const signal = AbortSignal.timeout(60_000);
  try {
    return await (server.type === 'http' ? overHttp : overStdio)(server, signal);
  } catch (error) {
    throw error instanceof CodedError ? error : fail(error.cause?.message ?? error.message);
  }
}
