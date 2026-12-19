// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProgressLog, slug } from '../lib/progress.js';

const home = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-progress-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('topic folders have readable names', () => {
  assert.equal(slug('Şəhər çəkilişi: ÜÇ gün'), 'seher-cekilisi-uc-gun');
  assert.equal(slug('   '), 'topic');
});

test('an old single log is split into topic folders, conversation apart from activity, one file a day', (t) => {
  const dir = home(t);
  const logs = path.join(dir, '.council', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, 'PROGRESS_LOG.log'), [
    '2026-12-15 06:18:44 | AgroOne | Vugar (istifadəçi) | mesaj #1, kimə: @all',
    '    Salam',
    '2026-12-15 06:19:04 | AgroOne | BE1 (Backend) | oxuyur: .council/learned/backend',
    '2026-12-16 06:19:37 | AgroOne | BE1 (Backend) | mesaj #2',
    '    İcazə 4 addımla verilir.',
    '    Dəyişdi: a.md (+1 -0)',
    '    Əmr: ls (çıxış kodu 0, 0 san.)',
    '      > TASKS',
    '2026-12-16 07:00:00 | Başqa | Vugar (istifadəçi) | mesaj #1',
    '    Necəsən',
    '',
  ].join('\n'));
  const log = new ProgressLog({ home: dir, lang: () => 'az' });
  log.write({ id: '20a7cbf0aaaa', title: 'AgroOne', workspace: null }, 'Vugar (istifadəçi)', 'mesaj #3', ['Yenə salam']);

  const read = (...p) => fs.readFileSync(path.join(logs, ...p), 'utf8');
  assert.ok(!fs.existsSync(path.join(logs, 'PROGRESS_LOG.log')), 'the old log leaves the logs folder');
  assert.match(fs.readFileSync(path.join(dir, '.council', 'backup', 'PROGRESS_LOG.log'), 'utf8'), /Necəsən/, 'and is kept as a backup');
  assert.match(read('agroone', 'conversation', '2026-12-15.log'), /mesaj #1, kimə: @all\n    Salam\n$/);
  assert.match(read('agroone', 'activity', '2026-12-15.log'), /oxuyur: \.council\/learned\/backend/);
  const said = read('agroone', 'conversation', '2026-12-16.log');
  assert.match(said, /mesaj #2\n    İcazə 4 addımla verilir\.\n    Dəyişdi: a\.md \(\+1 -0\)\n$/);
  assert.match(read('agroone', 'activity', '2026-12-16.log'), /BE1 \(Backend\) \| mesaj #2\n    Əmr: ls \(çıxış kodu 0, 0 san\.\)\n      > TASKS\n$/);
  assert.match(read('basqa', 'conversation', '2026-12-16.log'), /Necəsən/);
  // The topic that writes now takes the folder of its title, and INDEX.md says so.
  const index = read('INDEX.md');
  assert.match(index, /^- agroone \| 20a7cbf0 \| AgroOne$/m);
  assert.match(index, /^- basqa \| - \| Başqa$/m);
  const today = new Date().toLocaleDateString('sv');
  assert.match(read('agroone', 'conversation', `${today}.log`), /mesaj #3\n    Yenə salam/);

  // Another topic with the same title gets a folder of its own.
  log.write({ id: 'ffffffff1111', title: 'AgroOne', workspace: null }, 'Vugar (istifadəçi)', 'mesaj #1', ['Başqa topic']);
  assert.match(read('INDEX.md'), /^- agroone-ffffffff \| ffffffff \| AgroOne$/m);
});
