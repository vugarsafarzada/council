// Council: starts an MCP server for Codex with its own environment values.
// Usage: node mcp-env.js '{"API_KEY":"COUNCIL_MCP0_0"}' command ...args
// Author: Vugar Safarzada
import { spawn } from 'node:child_process';

const [names, command, ...args] = process.argv.slice(2);
const env = { ...process.env };
for (const [key, variable] of Object.entries(JSON.parse(names))) {
  env[key] = process.env[variable];
  delete env[variable];
}
const child = spawn(command, args, { env, stdio: 'inherit' });
child.on('error', (error) => { console.error(error.message); process.exit(1); });
child.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal));
