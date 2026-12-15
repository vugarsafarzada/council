// Council: paths and settings.
// Author: Vugar Safarzada
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.COUNCIL_DATA || path.join(ROOT, 'data');
/** Topics without a folder keep their progress log in .council here: the folder Council was started from. */
export const HOME_DIR = process.env.COUNCIL_HOME || process.cwd();
export const SKILLS_DIR = process.env.COUNCIL_SKILLS || path.join(ROOT, 'skills');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PORT = Number(process.env.PORT ?? 4950);
export const CLAUDE_BIN = process.env.COUNCIL_CLAUDE || 'claude';
export const CODEX_BIN = process.env.COUNCIL_CODEX || 'codex';
/** The human at the table. Agents use the first name, documents carry the full one. */
export const BOSS = { id: 'user', name: 'Boss', fullName: 'Boss' };
export const DEFAULT_NAME = process.env.COUNCIL_USER || '';
export function nameBoss(fullName) {
  BOSS.fullName = fullName || 'Boss';
  [BOSS.name] = BOSS.fullName.split(' ');
}
nameBoss(DEFAULT_NAME);
export const MAX_UPLOAD = 100 * 1024 * 1024;

/** An error the interface translates: `code` is a key in public/js/strings.js under "err". */
export class CodedError extends Error {
  constructor(code, { status = 400, params = {}, fatal = false } = {}) {
    super(params.detail ? `${code}: ${params.detail}` : code);
    Object.assign(this, { code, status, params, fatal });
  }
}
