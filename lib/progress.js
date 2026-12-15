// Council: the progress log. Everything said and done in a topic is written, with date and time, to
// .council/logs/PROGRESS_LOG.log in the folder the topic works in, or in the folder Council was started from.
// The log only grows: deleting or resetting a topic leaves it, and agents cannot change it.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { STRINGS } from '../public/js/strings.js';
import { LANGS } from '../public/shared/catalog.js';
import { COUNCIL_DIR, prepareCouncil } from './learned.js';

const FILE = path.join('logs', 'PROGRESS_LOG.log');
const OUTPUT_LINES = 12;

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
  }

  get index() { return Math.max(0, LANGS.findIndex((l) => l.id === this.lang())); }
  /** A text of the log itself. */
  w(key, params = {}) { return fill(WORDS[key][this.index] ?? WORDS[key][1], params, LANGS[this.index].id); }
  /** A text of the interface, such as a system note or an error. */
  t(key, params = {}) { return fill(STRINGS[key]?.[this.index] ?? STRINGS[key]?.[0] ?? key, params, LANGS[this.index].id); }
  /** Picks the language from a { az, en, ru } label. */
  tr(value) { return value && typeof value === 'object' ? value[LANGS[this.index].id] ?? value.en ?? '' : value ?? ''; }

  /** The log of a topic: in its folder while the folder is there, otherwise next to Council. */
  fileFor(topic) {
    const folder = topic?.workspace?.path;
    return path.join(folder && fs.existsSync(folder) ? folder : this.home, COUNCIL_DIR, FILE);
  }

  /** `body` is a string or a list of lines, written indented under the line of the entry. */
  write(topic, who, what, body = []) {
    try {
      const file = this.fileFor(topic);
      if (!this.ready.has(file)) {
        // The log holds whole conversations, so the .gitignore of Council keeps it out of the project's git.
        prepareCouncil(path.dirname(path.dirname(path.dirname(file))));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        this.ready.add(file);
      }
      const lines = (Array.isArray(body) ? body : [body]).flatMap((b) => String(b ?? '').split('\n')).filter((l, i, all) => l.trim() || (i > 0 && i < all.length - 1));
      const head = [stamp(), oneLine(topic?.title, 120) || '-', who, what].join(' | ');
      fs.appendFileSync(file, `${[head, ...lines.map((l) => `    ${l}`)].join('\n')}\n`);
    } catch (error) {
      console.error('Progress log:', error.message);
    }
  }

  /** The lines that tell what a turn changed and ran in the folder. */
  workLines(work) {
    if (!work) return [];
    const lines = [];
    for (const c of work.changes ?? []) lines.push(this.w(c.kind, { path: c.path, added: c.added ?? 0, removed: c.removed ?? 0 }));
    for (const c of work.commands ?? []) {
      const flags = [c.outside && this.w('outside'), c.denied ? this.w('denied') : c.background ? this.w('background') : c.code !== null && this.w('code', { code: c.code, seconds: c.seconds ?? 0 })].filter(Boolean);
      lines.push(`${this.w('command', { command: oneLine(c.command, 500) })}${flags.length ? ` (${flags.join(', ')})` : ''}`);
      const output = String(c.output ?? '').trimEnd().split('\n').slice(-OUTPUT_LINES).filter((l) => l.trim());
      lines.push(...output.map((l) => `  > ${l.slice(0, 400)}`));
    }
    return lines;
  }

  oneLine(text, max) { return oneLine(text, max); }
}
