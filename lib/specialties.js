// Council: specialties the boss adds. From a name and a description the model writes the labels,
// picks an icon and equips the specialty with skills, so it can be chosen like the built-in ones.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SPECIALTIES, SPECIALTY_ICONS, LANGS } from '../public/shared/catalog.js';
import { stripEmDash } from '../public/shared/text.js';
import { CodedError } from './config.js';
import { writeJson } from './store.js';

const inEvery = (description) => ({
  type: 'object', additionalProperties: false, required: LANGS.map((l) => l.id),
  properties: Object.fromEntries(LANGS.map((l) => [l.id, { type: 'string', description: `${description}, in ${l.english}` }])),
});
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['label', 'focus', 'icon', 'queries'],
  properties: {
    label: inEvery('name of the specialty, one to four words, no job title like "expert"'),
    focus: inEvery('three or four keywords separated by commas, at most 60 characters'),
    icon: { type: 'string', enum: SPECIALTY_ICONS, description: 'the icon people would recognise the profession by' },
    queries: { type: 'array', items: { type: 'string' }, description: 'two or three short English search phrases for a catalogue of agent skills' },
  },
};
const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const fold = (value) => value.toLocaleLowerCase('az');
const tidy = (texts, max) => Object.fromEntries(LANGS.map((l) => [l.id, stripEmDash(texts[l.id]).replace(/\s+/g, ' ').trim().slice(0, max)]));
const everywhere = (text) => Object.fromEntries(LANGS.map((l) => [l.id, text]));

export class SpecialtyBook {
  constructor({ dir, library, run, emit }) {
    Object.assign(this, { file: path.join(dir, 'specialties.json'), library, run, emit });
    this.items = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    this.jobs = new Map();
    this.steps = {};
    // A restart cuts off the work, so the specialty asks for a retry instead of hanging.
    for (const item of this.items) if (item.status === 'preparing') Object.assign(item, { status: 'failed', error: { code: 'restarted', params: {} } });
  }

  /** Built-in or ready-made by the boss. Unfinished ones cannot be used yet. */
  get(id) { return SPECIALTIES.find((s) => s.id === id) ?? this.items.find((s) => s.id === id && s.status === 'ready'); }
  need(id) {
    const item = this.items.find((s) => s.id === id);
    if (!item) throw new CodedError('specialty_missing', { status: 404 });
    return item;
  }
  list() { return this.items.map(({ engine, queries, ...item }) => ({ ...item, step: this.steps[item.id] ?? null })); }
  announce() { this.emit({ type: 'specialties', specialties: this.list() }); }
  save() {
    writeJson(this.file, this.items);
    this.announce();
  }

  /** Checks what the boss typed. `self` is the specialty being edited, whose own name is of course taken by itself. */
  check({ name: rawName, description: rawDescription }, self = null) {
    const name = clip(rawName, 60).replace(/\s+/g, ' ');
    const description = clip(rawDescription, 3000);
    if (!name) throw new CodedError('specialty_name');
    if (!description) throw new CodedError('specialty_description');
    if ([...SPECIALTIES, ...this.items].some((s) => s !== self && Object.values(s.label).some((label) => fold(label) === fold(name)))) throw new CodedError('specialty_exists', { params: { name } });
    return { name, description };
  }

  create(body, engine, lang) {
    const { name, description } = this.check(body);
    const item = {
      id: `sp-${randomUUID().slice(0, 8)}`, createdAt: new Date().toISOString(), name, lang, description, engine,
      label: everywhere(name), focus: everywhere(description.replace(/\s+/g, ' ').slice(0, 80)), icon: 'sparkles', queries: null, skills: [], status: 'preparing', error: null,
    };
    this.items.unshift(item);
    this.save();
    return item;
  }

  /**
   * Saves an edit. With `ai` the model writes the summary, picks the icon and looks for skills again.
   * Without it only what the boss typed changes, and a text is then used in every language, because an old translation would say something else.
   */
  update(id, body, { engine, skills, lang }) {
    const item = this.need(id);
    if (item.status === 'preparing') throw new CodedError('specialty_busy', { status: 409 });
    const { name, description } = this.check(body, item);
    if (name !== item.name) Object.assign(item, { name, lang, label: everywhere(name) });
    item.description = description;
    if (body.ai === true) {
      Object.assign(item, { engine, queries: null, status: 'failed' });
      this.library.assign(id, []);
      return true;
    }
    const before = item.skills;
    const focus = stripEmDash(clip(body.focus, 90)).replace(/\s+/g, ' ');
    if (focus && focus !== item.focus[lang]) item.focus = everywhere(focus);
    if (SPECIALTY_ICONS.includes(body.icon)) item.icon = body.icon;
    if (skills) {
      item.skills = skills;
      this.library.assign(id, skills);
    }
    Object.assign(item, { status: 'ready', error: null });
    this.save();
    this.onReady?.(item, before);
    return false;
  }

  /** Does only what is still missing, so a retry continues where the last attempt stopped. */
  prepare(id) {
    const item = this.need(id);
    if (item.status === 'ready' || this.jobs.has(id)) return this.jobs.get(id)?.promise;
    const controller = new AbortController();
    const promise = this.work(item, controller.signal).finally(() => this.jobs.delete(id));
    this.jobs.set(id, { promise, controller });
    return promise;
  }

  async work(item, signal) {
    const step = (stage, detail = '') => {
      this.steps[item.id] = { stage, detail };
      this.announce();
    };
    Object.assign(item, { status: 'preparing', error: null });
    this.save();
    try {
      if (!item.queries) {
        step('design');
        const answer = await this.run({
          ...item.engine, cwd: this.library.dir, signal, schema: SCHEMA,
          system: 'You set up a professional specialty for a group chat of expert advisors. Labels are short, natural and correct in each language. Never use em dashes.',
          prompt: `Name given by the user: ${item.name}\nDescription given by the user:\n${item.description}\n\nFill in the specialty. Keep the meaning of the name, the description decides the details.`,
        });
        // The boss named it, so in that language the name stays exactly as it was typed.
        Object.assign(item, {
          label: { ...tidy(answer.label, 60), [item.lang]: item.name }, focus: tidy(answer.focus, 90),
          icon: SPECIALTY_ICONS.includes(answer.icon) ? answer.icon : 'sparkles', queries: answer.queries.slice(0, 3),
        });
        this.save();
      }
      const before = item.skills;
      item.skills = await this.library.prepare({ specialty: item.id, label: item.label.en || item.name, focus: item.description, queries: item.queries }, item.engine, { step, signal });
      item.status = 'ready';
      this.onReady?.(item, before);
    } catch (error) {
      if (signal.aborted) return;
      console.error(`Specialty (${item.name}):`, error.message);
      Object.assign(item, { status: 'failed', error: error instanceof CodedError ? { code: error.code, params: error.params } : { code: 'skills_failed', params: {} } });
    } finally {
      delete this.steps[item.id];
    }
    this.save();
  }

  /** Agents that already have the specialty keep it, and the skills stay in the library. */
  remove(id) {
    const item = this.need(id);
    this.jobs.get(id)?.controller.abort(new Error('removed'));
    this.items = this.items.filter((s) => s !== item);
    this.library.assign(id, []);
    this.save();
  }
}
