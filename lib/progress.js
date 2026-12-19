// Council: the progress log. Everything said and done in a topic is written, with date and time, to .council/logs in
// the folder the topic works in, or in the folder Council was started from. Every topic has its own folder there, and
// in it what was said (conversation) is kept apart from what was done (activity: files read, commands and their
// output), one file a day, so a member searches the conversation without wading through command output.
//   .council/logs/INDEX.md                         which folder belongs to which topic
//   .council/logs/<topic>/conversation/YYYY-MM-DD.log
//   .council/logs/<topic>/activity/YYYY-MM-DD.log
// The log only grows: deleting or resetting a topic leaves it, and agents cannot change it. A single
// PROGRESS_LOG.log of older versions is split into this layout once and kept in .council/backup.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { STRINGS } from '../public/js/strings.js';
import { LANGS } from '../public/shared/catalog.js';
import { COUNCIL_DIR, prepareCouncil } from './learned.js';

const LOGS = 'logs';
const LEGACY = 'PROGRESS_LOG.log';
const INDEX = 'INDEX.md';
export const KINDS = ['conversation', 'activity'];
const OUTPUT_LINES = 12;
const ROW = /^- (\S+) \| (\S+) \| (.*)$/;
const HEAD = /^(\d{4}-\d\d-\d\d) \d\d:\d\d:\d\d \| (.*?) \| ([^|]*?) \| (.*)$/;

/** A folder name from a topic title: latin letters, digits and dashes. */
export const slug = (title) => String(title ?? '').toLocaleLowerCase('az')
  .replace(/ə/g, 'e').replace(/ı/g, 'i').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9а-яё]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'topic';

const indexText = (rows) => `# Council logs

Every topic has its own folder here. In it:
- conversation/YYYY-MM-DD.log: what was said, decided and asked, the changed files of every message. Search here first.
- activity/YYYY-MM-DD.log: what members read, ran and changed, commands with their output.
Search all topics at once: grep -rn "word" .council/logs/*/conversation

Folder | topic id | topic
${rows.map((r) => `- ${r.dir} | ${r.id} | ${r.title}`).join('\n')}
`;

/** The words of the log, in the order of LANGS. */
const WORDS = {
  boss: ['istifadəçi', 'user', 'пользователь'],
  facilitator: ['fasilitator', 'facilitator', 'фасилитатор'],
  message: ['mesaj #{id}', 'message #{id}', 'сообщение #{id}'],
  reply: ['#{id} mesajına cavab', 'reply to #{id}', 'ответ на #{id}'],
  to: ['kimə: {names}', 'to: {names}', 'кому: {names}'],
  goal_set: ['goal qoydu', 'set a goal', 'поставил цель'],
  attached: ['Fayl: {name}', 'File: {name}', 'Файл: {name}'],
  unfinished: ['növbə yarımçıq qaldı, görülən iş:', 'the turn ended early, work done:', 'ход прерван, сделано:'],
  created: ['Yaratdı: {path} (+{added})', 'Created: {path} (+{added})', 'Создал: {path} (+{added})'],
  edited: ['Dəyişdi: {path} (+{added} -{removed})', 'Changed: {path} (+{added} -{removed})', 'Изменил: {path} (+{added} -{removed})'],
  deleted: ['Sildi: {path}', 'Deleted: {path}', 'Удалил: {path}'],
  command: ['Əmr: {command}', 'Command: {command}', 'Команда: {command}'],
  code: ['çıxış kodu {code}, {seconds} san.', 'exit code {code}, {seconds} s', 'код {code}, {seconds} с'],
  denied: ['icazə verilmədi', 'not allowed', 'не разрешено'],
  background: ['arxa planda', 'in the background', 'в фоне'],
  outside: ['sandbox-dan kənarda', 'outside the sandbox', 'вне песочницы'],
  read: ['oxuyur: {detail}', 'reads: {detail}', 'читает: {detail}'],
  edit: ['dəyişir: {detail}', 'changes: {detail}', 'меняет: {detail}'],
  run: ['əmr işlədir: {detail}', 'runs: {detail}', 'запускает: {detail}'],
  approval: ['icazə istəyir: {detail}', 'asks permission for: {detail}', 'просит разрешения: {detail}'],
  tool: ['alətdən istifadə edir: {name}', 'uses a tool: {name}', 'использует инструмент: {name}'],
  pass: ['söz almadı', 'passed', 'промолчал'],
  react: ['reaksiya: {reaction}, mesaj #{id}', 'reacted {reaction} to #{id}', 'реакция {reaction} на #{id}'],
  unreact: ['reaksiyanı götürdü: {reaction}, mesaj #{id}', 'took back {reaction} on #{id}', 'убрал реакцию {reaction} с #{id}'],
  chose: ['söz verildi: {names}', 'gave the floor to: {names}', 'слово дано: {names}'],
  digest: ['#{id} mesajına qədər söhbətin xülasəsini yazdı', 'summarised the conversation up to #{id}', 'написал сводку беседы до #{id}'],
  next_step: ['növbəti addım', 'next step', 'следующий шаг'],
  goal_wait: ['goal sizin cavabınızı gözləyir', 'the goal waits for the user', 'цель ждёт ответа пользователя'],
  goal_ask: ['istifadəçiyə sual verilir', 'the user is asked', 'вопрос пользователю'],
  allowed: ['icazə verdi ({name}): {command}', 'allowed ({name}): {command}', 'разрешил ({name}): {command}'],
  allowed_always: ['bu topic üçün bütün əmrlərə həmişəlik icazə verdi ({name}): {command}', 'allowed every command in this topic from now on ({name}): {command}', 'разрешил все команды в этой теме ({name}): {command}'],
  refused: ['icazə vermədi ({name}): {command}', 'refused ({name}): {command}', 'не разрешил ({name}): {command}'],
  reason: ['Səbəb: {text}', 'Reason: {text}', 'Причина: {text}'],
  undo: ['dəyişikliyi geri qaytardı: {path}', 'undid the change: {path}', 'отменил изменение: {path}'],
  rewind: ['#{id} mesajına qayıtdı: o və ondan sonrakı hər şey silindi', 'went back to #{id}: it and everything after it were removed', 'вернулся к #{id}: оно и всё после удалено'],
  rewind_files: ['layihədəki dəyişikliklər də geri qaytarıldı', 'changes in the project were undone too', 'изменения в проекте тоже отменены'],
  rewind_failed: ['geri qaytarıla bilmədi: {paths}', 'could not be undone: {paths}', 'не удалось отменить: {paths}'],
  reset: ['topici sıfırladı', 'reset the topic', 'сбросил тему'],
  removed: ['topici sildi', 'deleted the topic', 'удалил тему'],
  stopped: ['müzakirəni dayandırdı', 'stopped the discussion', 'остановил обсуждение'],
  resumed: ['müzakirəni davam etdirdi', 'let the discussion go on', 'продолжил обсуждение'],
  goal_paused: ['goalı dayandırdı', 'paused the goal', 'приостановил цель'],
  goal_resumed: ['goalı davam etdirdi', 'resumed the goal', 'продолжил цель'],
  goal_removed: ['goalı sildi', 'deleted the goal', 'удалил цель'],
  renamed: ['topicin adını dəyişdi: {from} → {to}', 'renamed the topic: {from} → {to}', 'переименовал тему: {from} → {to}'],
  setting: ['ayarı dəyişdi: {name} = {value}', 'changed a setting: {name} = {value}', 'изменил настройку: {name} = {value}'],
  created_topic: ['topic yaradıldı', 'the topic was created', 'тема создана'],
  members: ['Üzvlər: {names}', 'Members: {names}', 'Участники: {names}'],
  folder: ['Qovluq: {path} ({access})', 'Folder: {path} ({access})', 'Папка: {path} ({access})'],
  brief: ['Açılış: {text}', 'Opening: {text}', 'Вступление: {text}'],
  lesson_proposed: ['dərs təklif etdi, istifadəçinin qərarını gözləyir: {text}', 'proposed a lesson, waiting for the user: {text}', 'предложил урок, ждёт решения: {text}'],
  lesson_replaced: ['istifadəçinin dediyi ilə dərsi dəyişdi: "{old}" yerinə "{text}"', 'changed a lesson as the user said: "{text}" instead of "{old}"', 'изменил урок по слову пользователя: «{text}» вместо «{old}»'],
  lesson_kept: ['{name} üçün dərsi qəbul etdi: {text}', 'kept the lesson of {name}: {text}', 'принял урок для {name}: {text}'],
  lesson_dropped: ['{name} üçün dərsi rədd etdi: {text}', 'dropped the lesson of {name}: {text}', 'отклонил урок для {name}: {text}'],
  process_stopped: ['arxa plan əmrini dayandırdı: {command}', 'stopped a background command: {command}', 'остановил фоновую команду: {command}'],
  process_ended: ['arxa plan əmri bitdi ({code}): {command}', 'a background command ended ({code}): {command}', 'фоновая команда завершилась ({code}): {command}'],
  error: ['xəta: {text}', 'error: {text}', 'ошибка: {text}'],
};

const pad = (n) => String(n).padStart(2, '0');
export const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const plural = { ru: new Intl.PluralRules('ru'), en: new Intl.PluralRules('en') };
/** Fills {name} places like the interface does, with "{n|one|few|many}" for Russian and "{n|one|many}" for English. */
const fill = (text, params, lang) => text.replace(/\{(\w+)(?:\|([^}]+))?\}/g, (_, name, forms) => {
  const value = params[name] ?? '';
  if (!forms) return String(value);
  const options = forms.split('|');
  const rule = plural[lang]?.select(Number(value)) ?? 'other';
  return options[options.length === 3 ? { one: 0, few: 1 }[rule] ?? 2 : rule === 'one' ? 0 : 1];
});
const oneLine = (text, max = 300) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export class ProgressLog {
  /** `home` takes the log of topics without a folder. `lang()` is the language of the interface. */
  constructor({ home, lang }) {
    Object.assign(this, { home, lang });
    this.ready = new Set();
    this.indexes = new Map();
  }

  get index() { return Math.max(0, LANGS.findIndex((l) => l.id === this.lang())); }
  /** A text of the log itself. */
  w(key, params = {}) { return fill(WORDS[key][this.index] ?? WORDS[key][1], params, LANGS[this.index].id); }
  /** A text of the interface, such as a system note or an error. */
  t(key, params = {}) { return fill(STRINGS[key]?.[this.index] ?? STRINGS[key]?.[0] ?? key, params, LANGS[this.index].id); }
  /** Picks the language from a { az, en, ru } label. */
  tr(value) { return value && typeof value === 'object' ? value[LANGS[this.index].id] ?? value.en ?? '' : value ?? ''; }

  /** The .council folder of a topic: in its folder while the folder is there, otherwise next to Council. */
  councilFor(topic) {
    const folder = topic?.workspace?.path;
    return path.join(folder && fs.existsSync(folder) ? folder : this.home, COUNCIL_DIR);
  }

  /** The folder of a topic inside .council/logs, chosen once and kept in INDEX.md. */
  topicDir(logs, topic) {
    const rows = this.rows(logs);
    const id = String(topic?.id ?? '').slice(0, 8) || '-';
    const title = oneLine(topic?.title, 120) || '-';
    const base = slug(topic?.title);
    let row = id !== '-' ? rows.find((r) => r.id === id) : rows.find((r) => r.dir === base && r.id === '-');
    if (!row) {
      // A folder split from an old single log has no topic id yet: the first topic of that title takes it.
      row = rows.find((r) => r.dir === base && r.id === '-' && id !== '-');
      if (row) row.id = id;
      else {
        row = { dir: rows.some((r) => r.dir === base) ? `${base}-${id}` : base, id, title };
        rows.push(row);
      }
    }
    if (row.title !== title && title !== '-') row.title = title;
    this.saveIndex(logs, rows);
    return row.dir;
  }

  rows(logs) {
    if (!this.indexes.has(logs)) {
      const file = path.join(logs, INDEX);
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      this.indexes.set(logs, text.split('\n').map((l) => l.match(ROW)).filter(Boolean).map((m) => ({ dir: m[1], id: m[2], title: m[3] })));
    }
    return this.indexes.get(logs);
  }

  saveIndex(logs, rows) {
    const text = indexText(rows);
    if (this.saved?.get(logs) === text) return;
    fs.writeFileSync(path.join(logs, INDEX), text);
    (this.saved ??= new Map()).set(logs, text);
  }

  /** The file an entry of a topic goes to. `kind` is conversation or activity. */
  fileFor(topic, kind = 'conversation', date = new Date()) {
    const logs = path.join(this.councilFor(topic), LOGS);
    this.prepare(logs);
    return path.join(logs, this.topicDir(logs, topic), KINDS.includes(kind) ? kind : 'conversation', `${stamp(date).slice(0, 10)}.log`);
  }

  /** Makes .council/logs once, and splits a single log of an older version into the layout above. */
  prepare(logs) {
    if (this.ready.has(logs)) return;
    // The log holds whole conversations, so the .gitignore of Council keeps it out of the project's git.
    prepareCouncil(path.dirname(path.dirname(logs)));
    fs.mkdirSync(logs, { recursive: true });
    this.ready.add(logs);
    const legacy = path.join(logs, LEGACY);
    if (fs.existsSync(legacy)) this.split(logs, legacy);
  }

  /** Words that start an activity entry, in every language of the log. */
  get steps() {
    return this._steps ??= ['read', 'edit', 'run', 'tool', 'approval', 'process_ended', 'process_stopped']
      .flatMap((k) => WORDS[k].map((w) => w.split('{')[0].trim()));
  }

  isCommandLine(line) { return WORDS.command.some((w) => line.startsWith(w.split('{')[0])); }

  /** Splits an old PROGRESS_LOG.log into topic folders, conversation and activity, one file a day. */
  split(logs, legacy) {
    const out = new Map();
    const add = (topic, kind, date, lines) => {
      const file = path.join(logs, this.topicDir(logs, { title: topic }), kind, `${date}.log`);
      if (!out.has(file)) out.set(file, []);
      out.get(file).push(...lines);
    };
    let entry = null;
    const flush = () => {
      if (!entry) return;
      const { date, topic, head, what, body } = entry;
      if (this.steps.some((w) => what.startsWith(w))) add(topic, 'activity', date, [head, ...body]);
      else {
        // Commands of a message and their output go to the activity, the rest stays in the conversation.
        const said = [];
        const done = [];
        let inCommand = false;
        for (const line of body) {
          const text = line.replace(/^ {4}/, '');
          if (this.isCommandLine(text)) inCommand = true;
          else if (!text.startsWith('  > ')) inCommand = false;
          (inCommand ? done : said).push(line);
        }
        add(topic, 'conversation', date, [head, ...said]);
        if (done.length) add(topic, 'activity', date, [head, ...done]);
      }
    };
    for (const line of fs.readFileSync(legacy, 'utf8').split('\n')) {
      const m = line.match(HEAD);
      if (m) {
        flush();
        entry = { date: m[1], topic: m[2], head: line, what: m[4], body: [] };
      } else if (entry && line) entry.body.push(line);
    }
    flush();
    for (const [file, lines] of out) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${lines.join('\n')}\n`);
    }
    const backup = path.join(path.dirname(logs), 'backup');
    fs.mkdirSync(backup, { recursive: true });
    fs.renameSync(legacy, path.join(backup, LEGACY));
  }

  /** `body` is a string or a list of lines, written indented under the line of the entry. */
  write(topic, who, what, body = [], kind = 'conversation') {
    try {
      const file = this.fileFor(topic, kind);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const lines = (Array.isArray(body) ? body : [body]).flatMap((b) => String(b ?? '').split('\n')).filter((l, i, all) => l.trim() || (i > 0 && i < all.length - 1));
      const head = [stamp(), oneLine(topic?.title, 120) || '-', who, what].join(' | ');
      fs.appendFileSync(file, `${[head, ...lines.map((l) => `    ${l}`)].join('\n')}\n`);
    } catch (error) {
      console.error('Progress log:', error.message);
    }
  }

  /** The lines that tell what a turn changed and ran in the folder. */
  workLines(work) { return [...this.changeLines(work), ...this.commandLines(work)]; }

  changeLines(work) {
    return (work?.changes ?? []).map((c) => this.w(c.kind, { path: c.path, added: c.added ?? 0, removed: c.removed ?? 0 }));
  }

  commandLines(work) {
    const lines = [];
    for (const c of work?.commands ?? []) {
      const flags = [c.outside && this.w('outside'), c.denied ? this.w('denied') : c.background ? this.w('background') : c.code !== null && this.w('code', { code: c.code, seconds: c.seconds ?? 0 })].filter(Boolean);
      lines.push(`${this.w('command', { command: oneLine(c.command, 500) })}${flags.length ? ` (${flags.join(', ')})` : ''}`);
      const output = String(c.output ?? '').trimEnd().split('\n').slice(-OUTPUT_LINES).filter((l) => l.trim());
      lines.push(...output.map((l) => `  > ${l.slice(0, 400)}`));
    }
    return lines;
  }

  oneLine(text, max) { return oneLine(text, max); }
}
