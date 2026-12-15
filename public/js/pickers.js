// Council: choosing an engine, creating an agent and adding agents to topics.
// Author: Vugar Safarzada
import { h, icon, avatar, segmented, choices, openDialog, toast, storage } from './dom.js';
import { api } from './api.js';
import { t, tr } from './i18n.js';
import { state, putAgent, activeAgents, labelOf, engineLabel, fitEngine, modelOf } from './state.js';
import { skillsDialog } from './skills.js';
import { ownSpecialties, builtInSpecialties, matches, progressOf, specialtyTools, specialtyDialog, onSpecialties } from './specialties.js';
import { NAMES, TEMPERS, TEMPER_LENGTH, PROVIDERS, EFFORTS, DEPTHS, TURNS, SPEAKERS, WINDOWS, DEFAULT_WINDOW, WINDOW_MAX, fitWindow } from '/shared/catalog.js';

export const depthChoices = (current, onChange) =>
  choices(DEPTHS.map((d) => ({ id: d.id, icon: d.icon, label: tr(d.label), hint: tr(d.hint) })), current, onChange, t('depth'));

export const speakersChoices = (current, onChange) =>
  choices(SPEAKERS.map((x) => ({ id: x.id, icon: x.icon, label: tr(x.label), hint: tr(x.hint) })), current ?? SPEAKERS[0].id, onChange, t('speakers'), 'two');

/** The presets, "all" and a number of one's own. `onChange` receives "all" or a whole number. */
export function windowPicker(current, onChange) {
  const value = fitWindow(current) ?? DEFAULT_WINDOW;
  const preset = WINDOWS.some((x) => x.id === value);
  const input = h('input', { class: 'field window-input', type: 'number', min: '1', max: String(WINDOW_MAX), step: '1', inputmode: 'numeric',
    value: String(typeof value === 'number' ? value : DEFAULT_WINDOW), 'aria-label': t('window_custom') });
  const commit = () => {
    const n = Math.round(Number(input.value));
    const fitted = Number.isFinite(n) && input.value.trim() ? Math.min(WINDOW_MAX, Math.max(1, n)) : DEFAULT_WINDOW;
    input.value = String(fitted);
    onChange(fitted);
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  const row = h('label', { class: 'window-custom' }, input, h('span', { class: 'hint-text' }, t('window_custom_hint', { max: WINDOW_MAX })));
  row.hidden = preset;
  const grid = choices(WINDOWS.map((x) => ({ id: x.id, icon: x.icon, label: tr(x.label), hint: tr(x.hint) })), preset ? value : 'custom', (id) => {
    row.hidden = id !== 'custom';
    if (id !== 'custom') return onChange(id);
    commit();
    requestAnimationFrame(() => { input.focus(); input.select(); });
  }, t('window'));
  return h('div', { class: 'window-pick' }, grid, row);
}

export const turnsChoices = (current, onChange) =>
  choices(TURNS.map((x) => ({ id: x.id, icon: x.icon, label: tr(x.label), hint: tr(x.hint) })), current ?? TURNS[0].id, onChange, t('turns'), 'two');

export const lastEngine = () => fitEngine(storage.get('council.engine', {}));

/** Provider, model and effort. `onChange` receives a complete, valid choice. */
export function enginePicker(value, onChange) {
  let engine = { ...value };
  const el = h('div', { class: 'engine' });
  const change = (patch) => {
    engine = fitEngine({ ...engine, ...patch });
    storage.set('council.engine', engine);
    paint();
    onChange(engine);
  };
  function paint() {
    const { models } = state.engines[engine.provider];
    const own = modelOf(engine);
    // Models with versions are chosen by family first. The button of the chosen family carries the chosen version.
    const families = models.filter((m) => m.latest);
    const options = families.length
      ? models.filter((m) => m.latest || !m.family).map((m) => (m.family && m.family === own.family ? { id: own.id, label: own.label } : { id: m.id, label: m.label }))
      : models.map((m) => ({ id: m.id, label: m.label }));
    // A model that has since disappeared from the list is still shown, so nothing changes silently.
    if (!options.some((o) => o.id === own.id)) options.unshift({ id: own.id, label: own.label });
    const versions = families.length && own.family ? models.filter((m) => m.family === own.family).sort((a, b) => b.latest - a.latest || b.version.localeCompare(a.version, 'en', { numeric: true })) : [];
    const keep = document.activeElement?.closest('.engine') === el ? document.activeElement.value : null;
    el.replaceChildren(
      segmented(t('provider'), PROVIDERS.map((p) => ({ ...p, disabled: !state.engines[p.id].ok, title: state.engines[p.id].ok ? p.label : t('not_installed', { name: p.label }) })), engine.provider, (provider) => change({ provider, model: null })),
      h('div', { class: 'field-name' }, t('model')),
      segmented(t('model'), options, engine.model, (model) => change({ model }), 'wrap'),
      ...(versions.length > 1 ? [
        h('div', { class: 'field-name' }, t('version')),
        segmented(t('version'), versions.map((m) => (m.latest ? { id: m.id, icon: 'refresh-cw', label: t('version_latest', { name: m.version }) } : { id: m.id, label: m.version })), engine.model, (model) => change({ model }), 'wrap'),
        h('p', { class: 'hint-text' }, t(own.latest ? 'version_latest_hint' : 'version_fixed_hint', { name: own.label }))] : []),
      ...(own.efforts.length ? [
        h('div', { class: 'field-name' }, t('effort')),
        segmented(t('effort'), own.efforts.map((e) => ({ id: e, label: tr(EFFORTS[e]) })), engine.effort, (effort) => change({ effort }), 'wrap'),
        h('p', { class: 'hint-text' }, t('effort_hint'))] : []));
    if (keep) [...el.querySelectorAll('input')].find((i) => i.value === keep)?.focus();
  }
  paint();
  return el;
}

/** The label of a character. A written one is shortened to its first words. */
export function temperLabel(agent) {
  const text = agent.temper === 'custom' ? String(agent.temperText ?? '').trim().replace(/\s+/g, ' ') : '';
  if (!text) return tr(TEMPERS.find((x) => x.id === agent.temper)?.label ?? TEMPERS[0].label);
  return text.length > 28 ? `${text.slice(0, 27).trim()}\u2026` : text;
}

/**
 * The character of an agent: a list, and a text box for "Other". `onChange({ temper, temperText })` is called when the
 * choice changes and, for the text, after typing stops or the box is left.
 */
export function temperPicker(value, onChange) {
  let temper = value.temper;
  let text = value.temperText ?? '';
  let timer = null;
  const select = h('select', { class: 'field select', 'aria-label': t('temper') }, TEMPERS.map((x) => h('option', { value: x.id, selected: x.id === temper }, tr(x.label))));
  const hint = h('p', { class: 'hint-text' });
  const box = h('textarea', { class: 'field temper-text', rows: '5', maxlength: String(TEMPER_LENGTH), placeholder: t('temper_ph'), 'aria-label': t('temper_text'), value: text });
  const count = h('span', { class: 'temper-count' });
  const custom = h('div', { class: 'temper-custom' }, box, h('div', { class: 'temper-foot' }, h('span', { class: 'hint-text' }, t('temper_text_hint')), count));
  const send = () => { clearTimeout(timer); onChange({ temper, temperText: text }); };
  const paint = () => {
    const own = temper === 'custom';
    custom.hidden = !own;
    hint.textContent = own && !text.trim() ? t('temper_empty') : tr(TEMPERS.find((x) => x.id === temper).hint);
    hint.classList.toggle('warn', own && !text.trim());
    count.textContent = `${text.length}/${TEMPER_LENGTH}`;
  };
  select.addEventListener('change', () => {
    temper = select.value;
    paint();
    send();
    if (temper === 'custom') requestAnimationFrame(() => box.focus());
  });
  box.addEventListener('input', () => {
    text = box.value;
    paint();
    clearTimeout(timer);
    timer = setTimeout(send, 900);
  });
  box.addEventListener('blur', () => { if (timer) send(); timer = null; });
  paint();
  return h('div', { class: 'temper' }, select, hint, custom);
}

export function temperDialog(value, onChange) {
  const draft = { temper: value.temper, temperText: value.temperText ?? '' };
  const done = h('button', { type: 'button', class: 'btn btn-strong', onclick: () => {
    if (draft.temper === 'custom' && !draft.temperText.trim()) return dialog.querySelector('textarea').focus();
    onChange(draft);
    dialog.close();
  } }, icon('check'), t('done'));
  const dialog = openDialog([h('h2', {}, t('temper')), temperPicker(draft, (next) => Object.assign(draft, next)),
    h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), done)], { cls: 'wide', label: t('temper') });
  // The text is taken as it is when the dialog closes, also before the pause after typing.
  dialog.querySelector('textarea').addEventListener('input', (e) => { draft.temperText = e.target.value; });
}

export function engineDialog(value, onChange) {
  const dialog = openDialog([h('h2', {}, t('engine')), enginePicker(value, onChange), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn btn-strong', onclick: () => dialog.close() }, icon('check'), t('done')))], { label: t('engine') });
}

const fold = (s) => s.toLocaleLowerCase('az');
export const freeName = (taken = []) => {
  const used = new Set([state.boss.name, ...activeAgents().map((a) => a.name), ...taken].map(fold));
  return NAMES.find((n) => !used.has(fold(n))) ?? `Agent ${used.size}`;
};

/** Creates one agent outside of any topic and opens its page. */
export function newAgentDialog() {
  const draft = { name: freeName(), temper: TEMPERS[Math.floor(Math.random() * (TEMPERS.length - 1))].id, skills: [], ...lastEngine() };
  let chosen = null;
  let awaited = null;
  const list = h('div', { class: 'pick-list compact' });
  const search = h('input', { type: 'search', placeholder: t('specialty_search'), 'aria-label': t('specialty_search'), autocomplete: 'off' });
  const option = (s) => {
    const progress = s.status ? progressOf(s) : null;
    return h('label', { class: 'pick', dataset: s.status ? { busy: progress?.busy ?? false } : {} },
      h('input', { type: 'radio', name: 'specialty', value: s.id, checked: chosen?.id === s.id, disabled: Boolean(progress), onchange: () => { chosen = s; } }),
      h('span', { class: 'pick-icon' }, icon(progress?.icon ?? s.icon)), h('span', { class: 'pick-text' }, h('b', {}, s.text), h('small', {}, progress?.text ?? s.sub)), icon('check', 'pick-check'), s.status && specialtyTools(s));
  };
  function paint() {
    const term = fold(search.value.trim());
    // A specialty that was just created here is chosen as soon as AI has finished it.
    const mine = ownSpecialties();
    if (awaited && mine.find((s) => s.id === awaited)?.status === 'ready') {
      chosen = { id: awaited };
      awaited = null;
    }
    if (chosen?.id.startsWith('sp-') && !mine.some((s) => s.id === chosen.id)) chosen = null;
    const options = [...mine, ...builtInSpecialties()].filter((s) => !term || matches(s, term)).map((s) => ({ ...s, text: tr(s.label), sub: tr(s.focus) }));
    if (term) options.push({ id: 'custom', icon: 'pen-line', text: search.value.trim(), sub: t('custom_hint') });
    // A chosen custom specialty follows the text while it is being typed.
    if (chosen?.id === 'custom') chosen = options.find((s) => s.id === 'custom') ?? null;
    const top = list.scrollTop;
    list.replaceChildren(h('button', { type: 'button', class: 'pick pick-new', onclick: () => specialtyDialog({ engine: draft, name: search.value.trim(), onCreated: (id) => { awaited = id; search.value = ''; list.scrollTop = 0; } }) },
      h('span', { class: 'pick-icon' }, icon('plus')), h('span', { class: 'pick-text' }, h('b', {}, t('specialty_new')), h('small', {}, t('specialty_new_short')))), ...options.map(option));
    list.scrollTop = top;
  }
  search.addEventListener('input', paint);
  paint();
  const skills = h('button', { type: 'button', class: 'btn pick-button', onclick: () => skillsDialog({ chosen: draft.skills, auto: true, onSave: (list) => { draft.skills = list; paintSkills(); } }) });
  const paintSkills = () => {
    const names = state.skills.filter((s) => draft.skills.includes(s.slug)).map((s) => s.name).join(', ');
    skills.replaceChildren(icon('library'), h('span', {}, names || t('skills_auto')), icon('chevron-right'));
  };
  paintSkills();
  const submit = h('button', { class: 'btn btn-strong' }, icon('user-plus'), t('agent_create'));
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    if (!chosen) return toast(t('err.specialty_required'), 'briefcase');
    submit.disabled = true;
    try {
      const { agent } = await api('POST', '/agents', { ...draft, specialty: chosen.id, label: chosen.text });
      putAgent(agent);
      dialog.close();
      location.hash = `#/a/${agent.id}`;
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } },
  h('h2', {}, t('agent_new')),
  h('label', { class: 'field-name', for: 'new-agent-name' }, t('name')),
  h('input', { class: 'field', id: 'new-agent-name', value: draft.name, maxlength: '24', oninput: (e) => { draft.name = e.target.value; } }),
  h('div', { class: 'field-name' }, t('specialty')), h('div', { class: 'search search-spec' }, icon('search'), search), list,
  h('div', { class: 'field-name' }, t('skills_pick')), skills,
  h('div', { class: 'field-name' }, t('engine')), enginePicker(draft, (engine) => Object.assign(draft, engine)),
  h('div', { class: 'dialog-actions sticky' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), submit));
  const dialog = openDialog(form, { label: t('agent_new'), cls: 'wide' });
  dialog.addEventListener('close', onSpecialties(paint));
}

/** Adds an agent to a topic. Either the topic or the agent is already known, the other one is picked here. */
export function addMemberDialog({ topic = null, agent = null }) {
  const options = topic
    ? activeAgents().filter((a) => !topic.members.some((m) => m.agentId === a.id)).map((a) => ({ id: a.id, disabled: a.status !== 'ready', face: avatar(a), title: a.name, sub: a.status === 'ready' ? `${labelOf(a)}, ${engineLabel(a)}` : t('agent_preparing') }))
    : [...state.topics.values()].filter((x) => !x.members.some((m) => m.agentId === agent.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((x) => ({ id: x.id, disabled: x.status !== 'ready', face: h('span', { class: 'pick-icon' }, icon('hash')), title: x.title, sub: t('members_n', { n: x.members.length }) }));
  let picked = null;
  const hint = h('small', {});
  const share = h('input', { type: 'checkbox', onchange: () => paint() });
  const paint = () => { hint.textContent = t(share.checked ? 'share_on' : 'share_off'); };
  paint();
  const submit = h('button', { class: 'btn btn-strong', disabled: true }, icon('user-plus'), t('add'));
  const title = topic ? t('member_add') : t('topic_add', { name: agent.name });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const topicId = topic?.id ?? picked;
    submit.disabled = true;
    try {
      await api('POST', `/topics/${topicId}/members`, { agentId: agent?.id ?? picked, shareHistory: share.checked });
      dialog.close();
      toast(t('added'), 'check');
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } }, h('h2', {}, title),
  options.length
    ? h('div', { class: 'pick-list' }, options.map((o) => h('label', { class: 'pick' },
      h('input', { type: 'radio', name: 'pick', value: o.id, disabled: Boolean(o.disabled), onchange: () => { picked = o.id; submit.disabled = false; } }),
      o.face, h('span', { class: 'pick-text' }, h('b', {}, o.title), h('small', {}, o.sub)), icon('check', 'pick-check'))))
    : h('p', {}, t(topic ? 'no_agents_left' : 'no_topics_left')),
  options.length > 0 && h('label', { class: 'switch-row' }, share, h('span', { class: 'switch' }), h('span', { class: 'switch-text' }, h('b', {}, t('share_history')), hint)),
  h('div', { class: 'dialog-actions' },
    topic && h('button', { type: 'button', class: 'btn push-left', onclick: () => { dialog.close(); newAgentDialog(); } }, icon('plus'), t('agent_new')),
    h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), options.length > 0 && submit));
  const dialog = openDialog(form, { label: title });
}
