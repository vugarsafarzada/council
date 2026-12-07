// Council: the new topic screen. Every chosen specialty takes a seat at the table.
// Author: Vugar Safarzada
import { h, icon, iconButton, avatar, toast, storage } from './dom.js';
import { api } from './api.js';
import { t, tr } from './i18n.js';
import { state, activeAgents, labelOf, engineLabel } from './state.js';
import { createTable } from './table.js';
import { folderDialog } from './folder.js';
import { engineDialog, temperDialog, temperLabel, depthChoices, turnsChoices, freeName, lastEngine } from './pickers.js';
import { ownSpecialties, builtInSpecialties, matches, progressOf, specialtyTools, specialtyDialog, onSpecialties } from './specialties.js';
import { skillsDialog, skillsLabel } from './skills.js';
import { GROUPS, TEMPERS, DEPTHS, TURNS, MAX_AGENTS } from '/shared/catalog.js';

/** New members get one of the written characters. "Other" needs a text, so the boss chooses it. */
const READY_TEMPERS = TEMPERS.filter((x) => x.id !== 'custom');

/** The form survives leaving the screen and switching the language. It is cleared once the topic exists. */
const empty = () => ({ title: '', brief: '', members: [], counter: 0, depth: null, turns: null });
let form = empty();

export function createView({ onCreated }) {
  form.depth ??= DEPTHS.find((d) => d.id === storage.get('council.depth', 'normal'))?.id ?? 'normal';
  form.turns ??= TURNS.find((x) => x.id === storage.get('council.turns', null))?.id ?? TURNS[0].id;
  // An agent may have been deleted or renamed since it was seated here.
  form.members = form.members.map((m) => (m.existing ? state.agents.get(m.id) && { ...state.agents.get(m.id), existing: true } : m)).filter((m) => m && !m.deleted);

  const table = createTable(state.boss);
  const title = h('input', { class: 'field field-title', maxlength: '120', placeholder: t('topic_title_ph'), id: 'topic-title', autocomplete: 'off', value: form.title, oninput: (e) => { form.title = e.target.value; } });
  const brief = h('textarea', { class: 'field', rows: '3', maxlength: '20000', placeholder: t('topic_brief_ph'), id: 'topic-brief', value: form.brief, oninput: (e) => { form.brief = e.target.value; } });
  const filter = h('input', { type: 'search', placeholder: t('specialty_search'), 'aria-label': t('specialty_search'), autocomplete: 'off' });
  const grid = h('div', { class: 'spec-groups' });
  const custom = h('div', { class: 'spec-custom' });
  const list = h('ul', { class: 'members-edit' });
  const submit = h('button', { class: 'btn btn-strong btn-big' }, icon('users'), h('span', {}, t('gather')));

  function add(member) {
    if (form.members.length >= MAX_AGENTS) return toast(t('err.too_many_members', { max: MAX_AGENTS }), 'armchair');
    form.members.push(member);
    refresh();
  }
  const addNew = (fields) => {
    const n = form.counter++;
    add({ id: `new-${n}`, tone: state.agents.size + n, name: freeName(form.members.map((m) => m.name)), temper: READY_TEMPERS[n % READY_TEMPERS.length].id, ...lastEngine(), ...fields });
  };
  function remove(id) {
    form.members = form.members.filter((m) => m.id !== id);
    refresh();
  }

  const buttons = new Map();
  const groups = [];
  let awaited = null;
  const tile = (key, face, name, sub, isOn, onclick, extra = {}) => {
    const button = h('button', { type: 'button', class: 'spec', onclick, ...extra }, face, h('span', { class: 'spec-text' }, h('b', {}, name), h('small', {}, sub)), icon('check', 'spec-check'));
    buttons.set(key, { button, isOn });
    return button;
  };
  const seatedAs = (id) => form.members.find((m) => !m.existing && m.specialty === id);
  const seat = (s) => addNew({ specialty: s.id, label: s.label, icon: s.icon });
  const specialtyTile = (s) => {
    const progress = s.status ? progressOf(s) : null;
    const button = tile(s.id, icon(progress?.icon ?? s.icon), tr(s.label), progress?.text ?? tr(s.focus), () => Boolean(seatedAs(s.id)), () => (seatedAs(s.id) ? remove(seatedAs(s.id).id) : seat(s)), { disabled: Boolean(progress), dataset: { busy: progress?.busy ?? false } });
    return s.status ? h('div', { class: 'spec-own' }, button, specialtyTools(s)) : button;
  };
  /** Built again whenever the boss's own specialties change, for example when AI has finished one. */
  function buildGrid() {
    buttons.clear();
    groups.length = 0;
    const group = (name, nodes, items) => groups.push({ el: h('section', { class: 'spec-group' }, h('h3', {}, name), h('div', { class: 'spec-grid' }, nodes)), items });
    const mine = ownSpecialties();
    const create = h('button', { type: 'button', class: 'spec spec-new', onclick: () => specialtyDialog({ engine: lastEngine(), name: filter.value.trim(), onCreated: (id) => { awaited = id; filter.value = ''; } }) },
      icon('plus'), h('span', { class: 'spec-text' }, h('b', {}, t('specialty_new')), h('small', {}, t('specialty_new_short'))));
    const agents = activeAgents();
    if (agents.length) {
      group(t('your_agents'), agents.map((a) => tile(a.id, avatar(a), a.name, labelOf(a), () => form.members.some((m) => m.id === a.id), () => (form.members.some((m) => m.id === a.id) ? remove(a.id) : add({ ...a, existing: true })))),
        agents.map((a) => [a.id, (term) => `${a.name} ${labelOf(a)}`.toLocaleLowerCase('az').includes(term)]));
    }
    group(t('your_specialties'), [create, ...mine.map(specialtyTile)], mine.map((s) => [s.id, (term) => matches(s, term)]));
    groups.at(-1).always = true;
    for (const [id, name] of Object.entries(GROUPS)) {
      const items = builtInSpecialties().filter((s) => s.group === id);
      group(tr(name), items.map(specialtyTile), items.map((s) => [s.id, (term) => matches(s, term)]));
    }
    grid.replaceChildren(...groups.map((g) => g.el));
  }
  const stopListening = onSpecialties(() => {
    buildGrid();
    const ready = ownSpecialties().find((s) => s.id === awaited && s.status === 'ready');
    if (ready) {
      awaited = null;
      seat(ready);
    }
    // A specialty deleted in the meantime can no longer be given to a new member.
    form.members = form.members.filter((m) => m.existing || !m.specialty.startsWith('sp-') || ownSpecialties().some((s) => s.id === m.specialty));
    // Members already seated here get the new name and icon of an edited specialty.
    for (const m of form.members) {
      const s = m.existing ? null : ownSpecialties().find((x) => x.id === m.specialty);
      if (!s || (tr(s.label) === tr(m.label) && s.icon === m.icon)) continue;
      Object.assign(m, { label: s.label, icon: s.icon });
      rows.get(m.id)?.remove();
      rows.delete(m.id);
    }
    refresh();
    search();
  });

  function addCustom() {
    const label = filter.value.trim().slice(0, 60);
    if (!label) return;
    addNew({ specialty: 'custom', label, icon: 'sparkles' });
    filter.value = '';
    search();
    filter.focus();
  }
  function search() {
    const term = filter.value.trim().toLocaleLowerCase('az');
    for (const { el, items, always } of groups) {
      let visible = 0;
      for (const [key, test] of items) {
        const hit = !term || test(term);
        buttons.get(key).button.hidden = !hit;
        visible += hit;
      }
      el.hidden = !visible && !always;
    }
    custom.replaceChildren(...(term ? [h('button', { type: 'button', class: 'spec spec-new', onclick: addCustom },
      icon('pen-line'), h('span', { class: 'spec-text' }, h('b', {}, t('custom_add', { name: filter.value.trim() })), h('small', {}, t('custom_hint'))), icon('plus'))] : []));
  }
  filter.addEventListener('input', search);
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addCustom(); }
  });

  const rows = new Map();
  function row(member) {
    if (rows.has(member.id)) return rows.get(member.id);
    const temper = h('button', { type: 'button', class: 'mini' });
    const engine = h('button', { type: 'button', class: 'mini', title: t('engine') });
    const skills = h('button', { type: 'button', class: 'mini', title: t('skills_pick'), onclick: () => skillsDialog({ chosen: member.skills, auto: true, onSave: (list) => { member.skills = list; paint(); } }) });
    const paint = () => {
      skills.replaceChildren(icon('library'), skillsLabel(member.skills));
      const label = temperLabel(member);
      temper.replaceChildren(icon('brain'), label);
      temper.setAttribute('aria-label', t('temper_change', { name: label }));
      engine.replaceChildren(icon(member.provider === 'codex' ? 'code' : 'sparkles'), engineLabel(member));
    };
    temper.addEventListener('click', () => temperDialog(member, (value) => { Object.assign(member, value); paint(); }));
    engine.addEventListener('click', () => engineDialog(member, (value) => { Object.assign(member, value); paint(); }));
    paint();
    const label = labelOf(member);
    const node = h('li', { class: 'member-edit' }, avatar(member),
      h('div', { class: 'member-fields' },
        member.existing ? h('b', {}, member.name) : h('input', { class: 'name-input', value: member.name, maxlength: '24', 'aria-label': t('name_of', { name: label }), oninput: (e) => { member.name = e.target.value; paintTable(); } }),
        h('span', { class: 'member-label' }, label)),
      iconButton('x', t('remove_name', { name: label }), () => remove(member.id)),
      !member.existing && h('div', { class: 'minis' }, temper, engine, skills));
    rows.set(member.id, node);
    return node;
  }

  const paintTable = () => table.update({ people: form.members, text: form.members.length ? t('members_n', { n: form.members.length }) : t('table_empty') });
  function refresh() {
    for (const { button, isOn } of buttons.values()) button.setAttribute('aria-pressed', String(isOn()));
    for (const [id, node] of rows) if (!form.members.some((m) => m.id === id)) { node.remove(); rows.delete(id); }
    form.members.forEach((m, i) => { const node = row(m); if (list.children[i] !== node) list.insertBefore(node, list.children[i] ?? null); });
    paintTable();
  }

  async function send(e) {
    e.preventDefault();
    if (!form.title.trim()) { title.focus(); return toast(t('err.title_required'), 'pen-line'); }
    if (!form.members.length) { filter.focus(); return toast(t('err.members_required'), 'users'); }
    submit.disabled = true;
    submit.classList.add('busy');
    storage.set('council.depth', form.depth);
    storage.set('council.turns', form.turns);
    try {
      const { topic } = await api('POST', '/topics', {
        title: form.title, brief: form.brief, depth: form.depth, turns: form.turns,
        workspace: form.workspace,
        agentIds: form.members.filter((m) => m.existing).map((m) => m.id), agents: form.members.filter((m) => !m.existing),
      });
      form = empty();
      onCreated(topic);
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
      submit.classList.remove('busy');
    }
  }

  const folder = h('div', { class: 'folder-pick' });
  const paintFolder = () => folder.replaceChildren(...(form.workspace
    ? [h('button', { type: 'button', class: 'btn', title: form.workspace.path, onclick: pickFolder }, icon('folder-open'), h('span', {}, form.workspace.path)), iconButton('x', t('folder_disconnect'), () => { form.workspace = null; paintFolder(); })]
    : [h('button', { type: 'button', class: 'btn', onclick: pickFolder }, icon('folder-plus'), t('folder_connect'))]));
  const pickFolder = () => folderDialog({ value: form.workspace, onSave: (value) => { form.workspace = value; paintFolder(); } });
  paintFolder();
  buildGrid();
  refresh();
  search();
  const el = h('form', { class: 'create', onsubmit: send, novalidate: true },
    h('header', { class: 'bar' }, h('a', { class: 'icon-btn back', href: '#/', 'aria-label': t('back') }, icon('arrow-left')), h('h1', {}, t('topic_new'))),
    h('div', { class: 'create-scroll' }, h('div', { class: 'create-body' },
      h('div', { class: 'create-main' },
        h('label', { class: 'label', for: 'topic-title' }, icon('hash'), t('topic_title')), title,
        h('label', { class: 'label', for: 'topic-brief' }, icon('scroll-text'), t('topic_brief')), brief,
        h('div', { class: 'label' }, icon('folder-code'), t('folder_optional')), folder,
        h('div', { class: 'label' }, icon('briefcase'), t('who_sits')),
        h('div', { class: 'search search-spec' }, icon('search'), filter), custom, grid),
      h('aside', { class: 'create-side' },
        table.el, list,
        h('div', { class: 'label' }, icon('messages-square'), t('depth')), depthChoices(form.depth, (v) => { form.depth = v; }),
        h('div', { class: 'label' }, icon('users'), t('turns')), turnsChoices(form.turns, (v) => { form.turns = v; }),
        h('div', { class: 'create-submit' }, submit)))));
  if (matchMedia('(pointer: fine)').matches) requestAnimationFrame(() => title.focus());
  return { el, destroy: stopListening };
}
