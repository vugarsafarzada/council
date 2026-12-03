// Council: choosing skills for an agent and adding new ones from a link.
// Author: Vugar Safarzada
import { h, icon, openDialog, toast } from './dom.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { state } from './state.js';
import { MAX_SKILLS } from '/shared/catalog.js';

export const skillIcon = (s) => ({ council: 'feather', link: 'link', manual: 'book-open' })[s.origin] ?? 'package-check';
/** Where a skill came from, or null when it was written here. */
export function skillUrl(s) {
  if (s.origin === 'link' && /^https?:\/\//.test(s.source ?? '')) return s.source;
  return s.origin === 'catalog' && /^[\w.-]+\/[\w.-]+\//.test(s.source ?? '') ? `https://skills.sh/${s.source}` : null;
}
/** What a button says about a hand-made choice. No choice means the agent looks for skills itself. */
export const skillsLabel = (slugs) => (slugs?.length ? t('skills_n', { n: slugs.length }) : t('skills_auto'));

const row = (s, props, glyph) => h('label', { class: 'pick' }, h('input', { type: 'checkbox', ...props }),
  h('span', { class: 'pick-icon' }, icon(glyph)), h('span', { class: 'pick-text' }, h('b', {}, s.name), h('small', {}, s.description)), icon('check', 'pick-check'));

/** `auto` is set while the agent does not exist yet: an empty choice is then allowed and means "find them yourself". */
export function skillsDialog({ chosen: start, onSave, auto = false }) {
  const chosen = new Set(start ?? []);
  const link = h('input', { class: 'field', type: 'text', inputmode: 'url', placeholder: t('skills_link_ph'), 'aria-label': t('skills_link'), autocomplete: 'off', spellcheck: 'false' });
  const load = h('button', { type: 'button', class: 'btn', onclick: () => add() }, icon('download'), h('span', {}, t('skills_load')));
  const filter = h('input', { type: 'search', placeholder: t('skills_search'), 'aria-label': t('skills_search'), autocomplete: 'off', oninput: () => paint() });
  const list = h('div', { class: 'pick-list' });
  const body = h('div', {});
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const select = (slug) => {
    if (chosen.size >= MAX_SKILLS) { toast(t('err.too_many_skills', { max: MAX_SKILLS })); return false; }
    chosen.add(slug);
    return true;
  };

  function paint(fresh = []) {
    const term = filter.value.trim().toLocaleLowerCase('az');
    const order = (s) => (fresh.includes(s.slug) ? 0 : 1);
    const skills = state.skills.filter((s) => !term || `${s.name} ${s.description}`.toLocaleLowerCase('az').includes(term)).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
    list.replaceChildren(...(skills.length ? skills.map((s) => row(s, { checked: chosen.has(s.slug), onchange: (e) => {
      if (!e.target.checked) chosen.delete(s.slug);
      else if (!select(s.slug)) e.target.checked = false;
    } }, skillIcon(s))) : [h('p', { class: 'hint-text' }, t(term ? 'skills_not_found' : 'skills_none'))]));
    if (fresh.length) list.scrollTop = 0;
  }
  const showLibrary = (fresh) => {
    body.replaceChildren(...(state.skills.length > 6 ? [h('div', { class: 'search search-spec' }, icon('search'), filter)] : []), list);
    paint(fresh);
    actions.hidden = false;
  };

  /** A repository can hold many skills, so the boss says which ones are wanted. */
  function showChoices(url, choices) {
    const picked = new Set();
    const go = h('button', { type: 'button', class: 'btn btn-strong', disabled: true, onclick: () => add(url, [...picked]) }, icon('download'), t('skills_load'));
    body.replaceChildren(h('p', { class: 'field-name' }, t('skills_choices', { n: choices.length })),
      h('div', { class: 'pick-list' }, choices.map((s) => row(s, { onchange: (e) => { e.target.checked ? picked.add(s.id) : picked.delete(s.id); go.disabled = !picked.size; } }, 'library'))),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => showLibrary() }, t('back')), go));
    actions.hidden = true;
  }

  let busy = false;
  async function add(url = link.value.trim(), pick = null) {
    if (busy) return;
    if (!url) return link.focus();
    busy = true;
    error.hidden = true;
    load.disabled = true;
    load.classList.add('busy');
    load.querySelector('span').textContent = t('skills_loading');
    body.inert = true;
    try {
      const result = await api('POST', '/skills', { url, pick });
      state.skills = result.skills;
      if (result.choices) showChoices(url, result.choices);
      else {
        link.value = '';
        filter.value = '';
        const added = result.installed.filter(select);
        showLibrary(result.installed);
        if (added.length) toast(t('skills_loaded', { name: state.skills.filter((s) => added.includes(s.slug)).map((s) => s.name).join(', ') }), 'check');
      }
    } catch (problem) {
      error.replaceChildren(icon('triangle-alert'), h('span', {}, problem.message));
      error.hidden = false;
    }
    busy = false;
    body.inert = false;
    load.disabled = false;
    load.classList.remove('busy');
    load.querySelector('span').textContent = t('skills_load');
  }
  link.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } });
  link.addEventListener('input', () => { error.hidden = true; });

  const actions = h('div', { class: 'dialog-actions' },
    h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')),
    h('button', { type: 'button', class: 'btn btn-strong', onclick: () => { onSave([...chosen]); dialog.close(); } }, icon('check'), t(auto ? 'done' : 'save')));
  const dialog = openDialog([h('h2', {}, t('skills_pick')), auto && h('p', { class: 'hint-text' }, t('skills_auto_hint')),
    h('div', { class: 'field-name' }, t('skills_link')), h('div', { class: 'link-row' }, link, load), error, h('p', { class: 'hint-text' }, t('skills_link_hint')), body, actions], { label: t('skills_pick'), cls: 'wide' });
  showLibrary();
}
