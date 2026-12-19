// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STRINGS } from '../public/js/strings.js';
import { LANGS } from '../public/shared/catalog.js';

const root = new URL('../', import.meta.url);
const read = (dir) => fs.readdirSync(new URL(dir, root)).filter((f) => f.endsWith('.js') && !f.startsWith('.') && f !== 'strings.js').map((f) => fs.readFileSync(new URL(dir + f, root), 'utf8')).join('\n');

test('every text exists in every language with the same placeholders', () => {
  const places = (s) => [...new Set([...s.matchAll(/\{(\w+)/g)].map((m) => m[1]))].sort().join();
  for (const [key, list] of Object.entries(STRINGS)) {
    assert.equal(list.length, LANGS.length, key);
    for (const text of list) {
      assert.ok(text, key);
      assert.equal(places(text), places(list[0]), key);
      assert.doesNotMatch(text, /[\u2014\u2015]/, key);
    }
  }
});

test('every key used in the code has a text, and no text is left over', () => {
  const browser = read('public/js/');
  const server = read('lib/') + fs.readFileSync(new URL('server.js', root), 'utf8');
  const used = new Set();
  for (const m of browser.matchAll(/\bt\(([^;\n]*)/g)) for (const k of m[1].matchAll(/'([a-z_.]+)'/g)) if (STRINGS[k[1]]) used.add(k[1]);
  for (const m of browser.matchAll(/\bt\('([^']+)'/g)) assert.ok(STRINGS[m[1]], `missing: ${m[1]}`);
  for (const m of server.matchAll(/(?:CodedError\(|refuse\(\d+, |fail\(|code: )'([a-z_]+)'/g)) { assert.ok(STRINGS[`err.${m[1]}`], `missing: err.${m[1]}`); used.add(`err.${m[1]}`); }
  for (const m of server.matchAll(/'(engine_\w+)'/g)) used.add(`err.${m[1]}`);
  const dynamic = /^(doing|stage|kind|note|cast|goal_paused|lesson|dup)\./;
  assert.deepEqual(Object.keys(STRINGS).filter((k) => !used.has(k) && !dynamic.test(k) && k !== 'err.server'), []);
});
