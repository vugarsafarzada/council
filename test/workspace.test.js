// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { wait, say, pass, setup } from './app.js';
import { sandboxWorks } from '../lib/sandbox.js';
import { checkFolder } from '../lib/workspace.js';
import { lineDiff, hunks, diffStats } from '../public/shared/diff.js';

const boxed = await sandboxWorks();
const needsBox = { skip: !boxed && 'this computer has no sandbox' };

/** Calls a council tool the way a CLI does. */
const tool = (options) => async (name, args = {}) => {
  const res = await fetch(options.mcpUrl, { method: 'POST', headers: { accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  if (res.status !== 200) return { status: res.status, error: true, text: '' };
  assert.match(res.headers.get('content-type'), /event-stream/);
  const { result } = JSON.parse((await res.text()).match(/^data: (.*)$/m)[1]);
  return { error: Boolean(result.isError), text: result.content[0].text ?? '', content: result.content };
};

/** `work(tool, name, options)` is what the agents do in the folder. */
async function project(t, work, { access = 'full', commands = 'ask' } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'council-proj-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'shop');
  const put = (name, body) => { fs.mkdirSync(path.dirname(path.join(base, name)), { recursive: true }); fs.writeFileSync(path.join(base, name), body); };
  put('outside.txt', 'PRIVATE');
  put('shop/src/price.js', 'export const tax = 18;\nexport const price = (n) => n * tax;\n');
  put('shop/.env', 'PASSWORD=hunter2\n');
  put('shop/.env.example', 'PASSWORD=\n');
  put('shop/node_modules/x/index.js', 'const tax = 1;');
  const c = await setup(t, async (name, prompt, options) => (await work(tool(options), name, options, prompt)) ?? pass);
  const connect = (extra = {}) => c.api('PUT', `/api/topics/${c.id}/workspace`, { path: root, access, commands, ...extra });
  assert.equal((await connect()).status, 200);
  const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
  return { ...c, root, base, connect, read };
}

test('members read the project, and nothing outside of it or secret', async (t) => {
  let r;
  const c = await project(t, async (call, name, options) => {
    r = {
      tools: options.system.includes('"shop"'), list: await call('list_files', { path: '.' }), search: await call('search_files', { query: 'tax' }), file: await call('read_file', { path: 'src/price.js' }),
      up: await call('read_file', { path: '../outside.txt' }), root: await call('read_file', { path: '/etc/hosts' }), link: await call('read_file', { path: 'link.txt' }), env: await call('read_file', { path: '.env' }),
      example: await call('read_file', { path: '.env.example' }), hidden: await call('search_files', { query: 'hunter2' }), write: await call('write_file', { path: 'a.txt', content: 'x' }), run: await call('run_command', { command: 'ls', reason: 'x' }),
    };
    return say('Baxdım');
  }, { access: 'read' });
  fs.symlinkSync(path.join(c.base, 'outside.txt'), path.join(c.root, 'link.txt'));
  await c.send('@Aysel layihəyə bax');
  assert.ok(r.tools);
  assert.match(r.list.text, /src\/\n\s+price\.js/);
  assert.doesNotMatch(r.list.text, /node_modules/);
  assert.match(r.search.text, /^src\/price\.js:1:/m);
  assert.doesNotMatch(r.search.text, /node_modules/);
  assert.match(r.file.text, /1\texport const tax = 18;/);
  for (const key of ['up', 'root', 'link', 'env', 'write', 'run']) assert.ok(r[key].error, key);
  assert.equal(r.example.error, false);
  assert.equal(r.hidden.text, 'Nothing found.');
  assert.equal(c.messages().at(-1).work, undefined);
  assert.ok(!fs.existsSync(path.join(c.root, 'a.txt')));
});

test('changes are made, shown with the message, told to the others and undone', async (t) => {
  const results = [];
  let seen = '';
  const c = await project(t, async (call, name, options, prompt) => {
    if (name === 'Tural') { seen = prompt; return say('Gördüm'); }
    results.push(await call('write_file', { path: 'src/price.js', content: 'blind' }));
    results.push(await call('edit_file', { path: 'src/price.js', old_text: 'tax', new_text: 'vat' }));
    results.push(await call('edit_file', { path: 'src/price.js', old_text: 'tax = 18', new_text: 'tax = 0.18' }));
    results.push(await call('write_file', { path: 'docs/new.md', content: 'a \u2014 b\n' }));
    results.push(await call('delete_file', { path: '.env.example' }));
    results.push(await call('write_file', { path: '.git/hooks/pre-commit', content: 'evil' }));
    results.push(await call('write_file', { path: '.GIT/config', content: 'evil' }));
    results.push(await call('write_file', { path: '.claude/settings.json', content: 'evil' }));
    return say('Düzəltdim');
  }, { access: 'write' });
  await c.send('@Aysel vergini düzəlt');
  assert.deepEqual(results.map((r) => r.error), [true, true, false, false, false, true, true, true]);
  const { work } = c.messages().at(-1);
  assert.deepEqual(work.changes.map((x) => [x.path, x.kind, x.added, x.removed]), [['src/price.js', 'edited', 1, 1], ['docs/new.md', 'created', 1, 0], ['.env.example', 'deleted', 0, 1]]);
  assert.equal(c.read('docs/new.md'), 'a \u2014 b\n', 'file contents are never touched');

  await c.send('@Tural nə dəyişib?');
  assert.match(seen, /project files changed: src\/price\.js \(\+1 -1\), docs\/new\.md \(created\)/);

  const diff = await c.api('GET', `/api/topics/${c.id}/changes/${work.changes[0].id}`);
  assert.deepEqual(diff.hunks[0].lines.map((l) => l.type).join(''), '-+ ');
  const undo = (i) => c.api('POST', `/api/topics/${c.id}/changes/${work.changes[i].id}/undo`);
  assert.equal((await undo(0)).status, 200);
  assert.match(c.read('src/price.js'), /tax = 18;/);
  assert.equal((await undo(0)).status, 409, 'only once');
  assert.equal((await undo(2)).status, 200);
  assert.equal(c.read('.env.example'), 'PASSWORD=\n');
  fs.writeFileSync(path.join(c.root, 'docs/new.md'), 'mine');
  assert.equal((await undo(1)).error.code, 'change_outdated');
  assert.equal(c.read('docs/new.md'), 'mine');
});

test('a link to a place that does not exist yet cannot be used to write outside', async (t) => {
  let r;
  const c = await project(t, async (call) => { r = await call('write_file', { path: 'door', content: 'x' }); });
  fs.symlinkSync(path.join(c.base, 'created.txt'), path.join(c.root, 'door'));
  await c.send('@Aysel yaz');
  assert.ok(r.error);
  assert.ok(!fs.existsSync(path.join(c.base, 'created.txt')));
});

test('commands run in the sandbox: the project is open, the rest of the computer, the internet and Council are not', needsBox, async (t) => {
  const r = {};
  const c = await project(t, async (call) => {
    const run = (command) => call('run_command', { command, reason: 'test' });
    r.ok = await run('echo hello > made.txt && sed -i "" s/18/20/ src/price.js && node -p "1+1"');
    r.out = await run('echo x > ../leak.txt');
    r.hook = await run('mkdir -p .GIT/hooks; mkdir -p g/hooks; echo x > g/hooks/pre-commit; mv g .git; rm -r g; mkdir .claude');
    r.api = await run(`curl -s -m 3 ${c.base2}/api/state; curl -s -m 3 http://localhost:${c.base2.split(':').pop()}/api/state`);
    r.data = await run(`cat "${path.join(c.dir, 'data', 'settings.json')}" "${path.join(c.dir, 'data', 'agents.json')}"; ls "${path.join(c.dir, 'data', 'topics')}"`);
    r.local = await run('node -e "const s=require(\'http\').createServer((q,a)=>a.end(\'local\')).listen(0,\'127.0.0.1\',async()=>{console.log(await (await fetch(\'http://127.0.0.1:\'+s.address().port)).text());s.close()})"');
    r.fail = await run('echo broken >&2; exit 3');
    r.slow = await call('run_command', { command: 'sleep 30', reason: 'x', seconds: 1 });
    r.left = await run('sleep 60 & echo started');
    return say('Oldu');
  });
  c.base2 = `http://127.0.0.1:${c.server.address().port}`;
  await c.send('@Aysel işlət');
  assert.match(r.ok.text, /Exit code 0[^]*2/);
  assert.equal(c.read('made.txt'), 'hello\n');
  assert.ok(!fs.existsSync(path.join(c.base, 'leak.txt')));
  assert.match(r.out.text, /not permitted[^]*outside set to true/);
  assert.ok(!fs.existsSync(path.join(c.root, '.git')) && !fs.existsSync(path.join(c.root, '.claude')), r.hook.text);
  assert.match(r.api.text, /\(no output\)/);
  assert.doesNotMatch(r.data.text, /lang|Aysel|[0-9a-f]{8}-/);
  assert.match(r.local.text, /local/);
  assert.match(r.fail.text, /Exit code 3[^]*broken/);
  assert.match(r.slow.text, /Stopped after 1 seconds/);
  assert.match(r.left.text, /started/);
  const { work } = c.messages().at(-1);
  assert.equal(work.commands.length, 9);
  assert.deepEqual(work.changes.map((x) => [x.path, x.kind]).sort(), [['made.txt', 'created'], ['src/price.js', 'edited']], 'what commands change is shown too');
});

test('a command outside of the sandbox waits for the boss', async (t) => {
  const r = [];
  const c = await project(t, async (call) => {
    r.push(await call('run_command', { command: 'echo one > ../one.txt', outside: true, reason: 'Lazımdır \u2014 bəli' }));
    r.push(await call('run_command', { command: 'echo two > ../two.txt', outside: true, reason: 'x' }));
    r.push(await call('run_command', { command: 'echo three > ../three.txt', outside: true, reason: 'x' }));
    return say('Bitdi');
  });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel quraşdır' });
  const next = (command) => wait(() => c.council.live(c.id).approvals.find((a) => a.command.includes(command)), command);
  const answer = async (command, body) => c.api('POST', `/api/topics/${c.id}/approvals/${(await next(command)).id}`, body);
  const first = await next('one');
  assert.equal(first.reason, 'Lazımdır, bəli');
  assert.equal(first.answer, undefined);
  assert.deepEqual((await c.api('GET', '/api/state')).waiting, [c.id]);
  assert.ok(!fs.existsSync(path.join(c.base, 'one.txt')));
  await answer('one', { allow: false });
  await answer('two', { allow: true, always: true });
  await c.idle();
  assert.match(r[0].text, /did not allow/);
  assert.deepEqual(['one', 'two', 'three'].map((n) => fs.existsSync(path.join(c.base, `${n}.txt`))), [false, true, true]);
  assert.equal(c.store.get(c.id).topic.workspace.commands, 'auto');
  assert.deepEqual(c.messages().at(-1).work.commands.map((x) => Boolean(x.denied)), [true, false, false]);
  assert.equal((await c.api('POST', `/api/topics/${c.id}/approvals/${first.id}`, { allow: true })).status, 404);
});

test('without a sandbox every command waits for the boss', async (t) => {
  const c = await project(t, async (call) => { await call('run_command', { command: 'echo a > a.txt', reason: 'x' }); return say('Bitdi'); });
  c.council.sandbox = async () => false;
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel işlət' });
  const item = await wait(() => c.council.live(c.id).approvals[0], 'approval');
  assert.ok(!fs.existsSync(path.join(c.root, 'a.txt')));
  await c.api('POST', `/api/topics/${c.id}/approvals/${item.id}`, { allow: true });
  await c.idle();
  assert.equal(c.read('a.txt'), 'a\n');
});

test('stop ends a running command, and what was changed before stays visible', needsBox, async (t) => {
  const c = await project(t, async (call) => {
    await call('write_file', { path: 'half.txt', content: 'half\n' });
    await call('run_command', { command: 'echo $$ > pid; sleep 60', reason: 'x' });
    return say('Olmamalıdır');
  });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel başla' });
  const pid = Number(await wait(() => fs.existsSync(path.join(c.root, 'pid')) && c.read('pid').trim(), 'command'));
  await c.api('POST', `/api/topics/${c.id}/stop`);
  await c.idle();
  const last = c.messages().at(-1);
  assert.equal(last.text, '');
  assert.ok(last.work.unfinished);
  assert.ok(last.work.changes.some((x) => x.path === 'half.txt'));
  await wait(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 'process gone');
});

test('a stopped request for approval disappears, and a reset topic keeps nothing', async (t) => {
  const c = await project(t, async (call) => {
    await call('write_file', { path: 'kept.txt', content: 'x' });
    await call('run_command', { command: 'touch never.txt', outside: true, reason: 'x' });
    return say('Olmamalıdır');
  });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel başla' });
  await wait(() => c.council.live(c.id).approvals[0], 'approval');
  await c.api('POST', `/api/topics/${c.id}/reset`);
  await c.idle();
  assert.equal(c.council.live(c.id).approvals.length, 0);
  assert.equal(c.messages().length, 0);
  assert.ok(!fs.existsSync(c.store.path(c.id, 'changes')));
  assert.equal(c.store.get(c.id).topic.workspace.path, c.root, 'the folder stays connected');
  assert.ok(!fs.existsSync(path.join(c.root, 'never.txt')));
});

test('a background command keeps running after the turn and can be stopped', needsBox, async (t) => {
  let first;
  const c = await project(t, async (call) => { first = await call('run_command', { command: 'echo up; sleep 60', background: true, reason: 'x' }); return say('İşləyir'); });
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel serveri qaldır' });
  await wait(() => c.council.live(c.id).processes.length, 'process');
  await new Promise((r) => setTimeout(r, 4200));
  await c.idle();
  assert.match(first.text, /id \w{6}\.\nup/);
  const [item] = c.council.live(c.id).processes;
  await c.api('POST', `/api/topics/${c.id}/processes/${item.id}/stop`);
  await wait(() => !c.council.live(c.id).processes.length, 'stopped');
});

test('two members cannot overwrite each other without noticing', async (t) => {
  let both = 0;
  const gate = async () => { both++; await wait(() => both >= 2, 'both'); };
  const results = {};
  const c = await project(t, async (call, name) => {
    await call('read_file', { path: 'src/price.js' });
    await gate();
    results[name] = await call('write_file', { path: 'src/price.js', content: `${name}\n` });
    return say('Yazdım');
  });
  await c.api('PATCH', `/api/topics/${c.id}`, { turns: 'parallel' });
  await c.send('@Aysel @Tural yazın');
  assert.deepEqual(Object.values(results).map((r) => r.error).sort(), [false, true]);
});

test('taking the folder away ends the access in the middle of a turn', async (t) => {
  let after;
  const c = await project(t, async (call) => {
    await c.api('DELETE', `/api/topics/${c.id}/workspace`);
    after = await call('read_file', { path: 'src/price.js' });
    return say('Bağlandı');
  });
  await c.send('@Aysel bax');
  assert.match(after.text, /changed the access/);
  assert.equal(c.store.get(c.id).topic.workspace, null);
  assert.deepEqual(c.messages().filter((m) => m.note).map((m) => m.note.key), ['folder_full', 'folder_off']);
});

test('folders that are too wide, hidden or missing are refused', async (t) => {
  const c = await setup(t, () => pass);
  const data = path.join(c.dir, 'data');
  for (const p of ['/', '~', path.dirname(os.homedir()), '/etc', '/usr/bin', data, path.join(data, 'topics')]) assert.throws(() => checkFolder(p, fs.realpathSync(data)), /folder_too_wide/, p);
  for (const p of ['', '/nope/nope', path.join(data, 'settings.json')]) assert.throws(() => checkFolder(p, fs.realpathSync(data)), /folder_missing/, p);
  const put = (body) => c.api('PUT', `/api/topics/${c.id}/workspace`, body);
  assert.equal((await put({ path: '/', access: 'full' })).error.code, 'folder_too_wide');
  assert.equal((await put({ path: c.dir, access: 'root' })).status, 400);
  const list = await c.api('GET', `/api/folders?path=${encodeURIComponent(c.dir)}`);
  assert.deepEqual(list.folders, ['data', 'skills']);
});

test('the data of Council stays closed when the connected folder contains it', needsBox, async (t) => {
  let r;
  const c = await setup(t, async (name, prompt, options) => {
    const call = tool(options);
    r = { list: await call('list_files', { path: '.' }), file: await call('read_file', { path: 'data/settings.json' }), search: await call('search_files', { query: 'Aysel' }), run: await call('run_command', { command: 'cat data/agents/*/*.json data/*.json; echo x > data/x.txt', reason: 'x' }) };
    return say('Baxdım');
  });
  assert.equal((await c.api('PUT', `/api/topics/${c.id}/workspace`, { path: c.dir, access: 'full' })).status, 200);
  await c.send('@Aysel bax');
  assert.doesNotMatch(r.list.text, /data\//);
  assert.ok(r.file.error);
  assert.doesNotMatch(r.search.text, /^data/m);
  assert.doesNotMatch(r.run.text, /Aysel/);
  assert.ok(!fs.existsSync(path.join(c.dir, 'data/x.txt')));
});

test('git works in the sandbox', needsBox, async (t) => {
  let r;
  let moved;
  const c = await project(t, async (call) => {
    r = await call('run_command', { command: 'git add src && git commit -qm "Add price" && git checkout -qb next && git log --oneline | cat; cd $TMPDIR && git init -q inner && echo temp', reason: 'x' });
    moved = await call('run_command', { command: 'mv .git g && echo x > g/hooks/pre-commit && mv g .git', reason: 'x' });
    return say('Commit etdim');
  });
  const git = (...args) => execFileSync('git', ['-C', c.root, ...args]);
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('config', 'commit.gpgsign', 'false');
  await c.send('@Aysel commit et');
  assert.match(r.text, /Exit code 0[^]*Add price[^]*temp/);
  assert.match(moved.text, /not permitted/);
});

test('a folder can be connected while the topic is created', async (t) => {
  const c = await project(t, () => pass);
  const ok = await c.open({ title: 'Layihə', agentIds: [c.agentId('Aysel')], workspace: { path: c.root, access: 'write' } });
  assert.deepEqual(c.store.get(ok).topic.workspace, { path: c.root, access: 'write', commands: 'ask' });
  assert.equal((await c.api('POST', '/api/topics', { title: 'X', agentIds: [c.agentId('Aysel')], workspace: { path: '/', access: 'write' } })).error.code, 'folder_too_wide');
});

test('differences are found line by line', () => {
  const show = (a, b) => lineDiff(a, b).map((l) => l.type + l.text).join('|');
  assert.equal(show('a\nb\nc\n', 'a\nx\nc\n'), ' a|-b|+x| c');
  assert.equal(show('', 'a\nb'), '+a|+b');
  assert.equal(show('a\nb', ''), '-a|-b');
  assert.equal(show('a\nb\nc', 'b\nc\nd'), '-a| b| c|+d');
  assert.deepEqual(diffStats('a\n', 'a\n'), { added: 0, removed: 0 });
  const long = Array.from({ length: 40 }, (_, i) => `l${i}`);
  const groups = hunks(lineDiff(long.join('\n'), long.with(5, 'X').with(30, 'Y').join('\n')));
  assert.deepEqual(groups.map((g) => [g.from, g.to, g.lines.length]), [[3, 3, 8], [28, 28, 8]]);
});

test('everything said and done is written to the progress log of the folder, which outlives the topic', needsBox, async (t) => {
  let r;
  const c = await project(t, async (call, name) => {
    if (name !== 'Aysel') return pass;
    r = {
      read: await call('read_file', { path: 'src/price.js' }),
      edit: await call('edit_file', { path: 'src/price.js', old_text: 'tax = 18', new_text: 'tax = 20' }),
      run: await call('run_command', { command: 'echo salam', reason: 'yoxlama' }),
      log: await call('write_file', { path: '.council/logs/PROGRESS_LOG.log', content: 'boş' }),
      temp: await call('write_file', { path: '.council/tmp/qeyd.md', content: 'müvəqqəti' }),
      tempRun: await call('run_command', { command: 'mkdir -p .council/work && echo x > .council/work/a.txt && cat .council/work/a.txt', reason: 'x' }),
      wipe: await call('run_command', { command: 'rm -rf .council', reason: 'x' }),
    };
    return say('Vergini 20 etdim');
  });
  const logs = path.join(c.root, '.council', 'logs');
  await c.send('@Aysel vergini dəyiş');
  assert.equal(r.log.error, true, 'agents cannot write the log');
  assert.equal(r.temp.error, false, 'temporary files of members go into .council');
  assert.match(r.tempRun.text, /Exit code 0/);
  assert.ok(fs.existsSync(path.join(logs, 'INDEX.md')), 'a command can clear the temporary files, but not the log');
  assert.ok(!fs.existsSync(path.join(c.root, '.council', 'work')));
  assert.match(fs.readFileSync(path.join(c.root, '.council', '.gitignore'), 'utf8'), /^\*$/m);
  assert.doesNotMatch((await (async () => r.read)()).text, /PROGRESS_LOG/);

  const messageId = c.messages().findLast((m) => m.author === c.agentId('Aysel')).id;
  await c.api('POST', `/api/topics/${c.id}/reactions`, { messageId, reaction: 'agree' });
  await c.api('PATCH', `/api/topics/${c.id}`, { title: 'Mağaza', depth: 'deep' });
  await c.api('POST', `/api/topics/${c.id}/reset`);
  await c.api('DELETE', `/api/topics/${c.id}`);

  const day = new Date().toLocaleDateString('sv');
  const read = (dir, kind) => fs.readFileSync(path.join(dir, 'test', kind, `${day}.log`), 'utf8');
  // Every topic has its own folder, what was said is apart from what was done.
  assert.match(fs.readFileSync(path.join(logs, 'INDEX.md'), 'utf8'), /^- test \| [0-9a-f]{8} \| Mağaza$/m, 'the folder keeps its name when the topic is renamed');
  const log = read(logs, 'conversation');
  const activity = read(logs, 'activity');
  const line = (text) => new RegExp(`^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d \\| [^|]+ \\| ${text}`, 'm');
  assert.match(log, line('Council \\| shop qovluğu qoşuldu'));
  assert.match(log, line('Vugar \\(istifadəçi\\) \\| mesaj #\\d+, kimə: Aysel\\n    @Aysel vergini dəyiş'));
  assert.match(activity, line('Aysel \\([^)]+\\) \\| oxuyur: src/price\\.js'));
  assert.match(activity, line('Aysel \\([^)]+\\) \\| dəyişir: src/price\\.js'));
  assert.match(activity, line('Aysel \\([^)]+\\) \\| əmr işlədir: echo salam'));
  assert.doesNotMatch(log, /oxuyur: |əmr işlədir: |Əmr: /, 'reads and commands stay out of the conversation');
  assert.match(log, line('Aysel \\([^)]+\\) \\| mesaj #\\d+\\n    Vergini 20 etdim\\n    Dəyişdi: src/price\\.js \\(\\+1 -1\\)\\n(?!    Əmr)'));
  assert.match(activity, line('Aysel \\([^)]+\\) \\| mesaj #\\d+\\n    Əmr: echo salam \\(çıxış kodu 0, [\\d.]+ san\\.\\)\\n      > salam'));
  assert.match(log, line('Vugar \\(istifadəçi\\) \\| reaksiya: Razıyam, mesaj #\\d+'));
  assert.match(log, line('Vugar \\(istifadəçi\\) \\| topicin adını dəyişdi: Test → Mağaza'));
  assert.match(log, line('Vugar \\(istifadəçi\\) \\| ayarı dəyişdi: Müzakirə dərinliyi = Dərin'));
  assert.match(log, line('Vugar \\(istifadəçi\\) \\| topici sıfırladı'));
  assert.match(log, line('Vugar \\(istifadəçi\\) \\| topici sildi'));
  assert.doesNotMatch(log, /\u2014/);
  // What happened before the folder was connected is next to Council.
  assert.match(read(path.join(c.dir, '.council', 'logs'), 'conversation'), /Vugar \(istifadəçi\) \| topic yaradıldı\n    Üzvlər: Aysel/);
});

test('members read the project knowledge of their own specialty in .council/learned and grow it', async (t) => {
  const systems = {};
  let wrote;
  const c = await project(t, async (call, name, options) => {
    systems[name] = options.system;
    if (name === 'Tural') wrote = await call('write_file', { path: '.council/learned/finance/README.md', content: '# Finance\n' });
    return pass;
  }, { access: 'write' });
  const learned = path.join(c.root, '.council', 'learned');
  assert.ok(fs.existsSync(learned), 'connecting a folder makes .council/learned');
  const ignore = fs.readFileSync(path.join(c.root, '.council', '.gitignore'), 'utf8');
  assert.match(ignore, /^\*$/m);
  assert.match(ignore, /^!learned\/\*\*$/m, 'the learned knowledge can go into git');
  fs.writeFileSync(path.join(learned, 'GENERAL_RULES.md'), 'Hamı üçün');
  fs.mkdirSync(path.join(learned, 'marketing'));
  fs.writeFileSync(path.join(learned, 'marketing', 'README.md'), 'Marketinq');
  fs.writeFileSync(path.join(learned, 'marketing', '01-tone.md'), 'Ton');
  fs.mkdirSync(path.join(learned, 'backend'));
  fs.writeFileSync(path.join(learned, 'backend', 'README.md'), 'Backend');

  await c.send('@all başlayaq');
  const aysel = systems.Aysel;
  assert.match(aysel, /# Project knowledge: \.council\/learned/);
  assert.match(aysel, /# The progress log: \.council\/logs\n[^]*conversation\/[^]*search the log for whether it was already asked or answered/);
  assert.match(aysel, / - GENERAL_RULES\.md \(for everyone\)/);
  assert.match(aysel, / - marketing\/ \(2 files\) : yours/);
  assert.match(aysel, / - backend\/ \(1 file\)\n/);
  assert.match(aysel, /Your folder is \.council\/learned\/marketing\/\./);
  assert.doesNotMatch(aysel, /Nothing here is yours yet/);
  assert.doesNotMatch(aysel, /Marketinq|Ton\b/, 'only names are listed, the member opens what it needs');

  const tural = systems.Tural;
  assert.match(tural, /Nothing here is yours yet[^]*ask Vugar once, before you start/);
  assert.match(tural, /Your folder is \.council\/learned\/[\w-]+\/, unless one of the folders above clearly belongs/);
  assert.match(tural, /Learning the project, when Vugar asks for it/);
  assert.equal(wrote.error, false, 'a member writes into learned');
  assert.equal(fs.readFileSync(path.join(learned, 'finance', 'README.md'), 'utf8'), '# Finance\n');
});

test('with read access the knowledge is read but not written, and no learning is offered', async (t) => {
  let system;
  const c = await project(t, async (call, name, options) => { system = options.system; return pass; }, { access: 'read' });
  await c.send('@Aysel bax');
  assert.match(system, /You cannot write here with read access/);
  assert.doesNotMatch(system, /Nothing here is yours yet|Learning the project/);
});

test('a screenshot saved in .council/tmp of the folder reaches the chat by its relative path', async (t) => {
  let r;
  const c = await project(t, async (call, name, options) => {
    if (name !== 'Aysel') return pass;
    r = { outside: await call('share_saved', { path: '../outside.txt' }), shot: await call('share_saved', { path: '.council/tmp/ekran.gif' }) };
    return say('Budur');
  });
  fs.mkdirSync(path.join(c.root, '.council/tmp'), { recursive: true });
  fs.writeFileSync(path.join(c.root, '.council/tmp/ekran.gif'), Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'));
  await c.api('POST', `/api/topics/${c.id}/messages`, { text: '@Aysel göstər' });
  await c.idle();
  assert.equal(r.outside.error, true);
  assert.equal(r.shot.error, false, r.shot.text);
  assert.deepEqual(c.messages().at(-1).attachments.map((a) => [a.name, a.kind]), [['ekran.gif', 'image']]);
});
