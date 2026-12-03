// Council: the specialties to choose from, and the window that creates a new one with AI.
// Author: Vugar Safarzada
import { h, icon, iconButton, openDialog, confirmDialog, toast, storage } from './dom.js';
import { api } from './api.js';
import { t, tr, errorText } from './i18n.js';
import { state, fitEngine } from './state.js';
import { skillsDialog } from './skills.js';
import { SPECIALTIES, SPECIALTY_ICONS } from '/shared/catalog.js';

/** Tells open lists that the boss's own specialties have changed. */
const changes = new EventTarget();
export function setSpecialties(list) {
  state.specialties = list;
  changes.dispatchEvent(new Event('change'));
}
export function onSpecialties(run) {
  changes.addEventListener('change', run);
  return () => changes.removeEventListener('change', run);
}

const fold = (s) => s.toLocaleLowerCase('az');
export const matches = (s, term) => [s.label, s.focus].flatMap((v) => Object.values(v)).some((v) => fold(v).includes(term));
/** The boss's own ones come first, whatever state they are in. */
export const ownSpecialties = () => state.specialties;
export const builtInSpecialties = () => SPECIALTIES;

const STAGE = { design: 'wand-sparkles', search: 'package-search', choose: 'sliders-horizontal', install: 'package-plus', write: 'pen-line', reuse: 'layers' };
/** What a row shows instead of keywords while AI is still working on the specialty, or null when it is ready. */
export function progressOf(s) {
  if (s.status === 'failed') return { icon: 'triangle-alert', text: errorText(s.error) };
  if (s.status === 'preparing') return { icon: STAGE[s.step?.stage] ?? 'loader-circle', text: `${t('specialty_working')}: ${t(`stage.${s.step?.stage ?? 'design'}`)}`, busy: true };
  return null;
}

/** Retry, edit and delete buttons of the boss's own specialties. */
export const specialtyTools = (s) => h('span', { class: 'spec-tools' },
  s.status === 'failed' && iconButton('rotate-ccw', t('retry'), (e) => { e.preventDefault(); e.stopPropagation(); api('POST', `/specialties/${s.id}/prepare`).catch((x) => toast(x.message)); }),
  s.status !== 'preparing' && iconButton('pencil', t('specialty_edit_name', { name: tr(s.label) }), (e) => { e.preventDefault(); e.stopPropagation(); editSpecialtyDialog(s.id); }),
  iconButton('trash-2', t('remove_name', { name: tr(s.label) }), async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (await confirmDialog({ title: t('specialty_delete_title', { name: tr(s.label) }), text: t('specialty_delete_text'), action: t('specialty_delete'), name: 'trash-2' })) api('DELETE', `/specialties/${s.id}`).catch((x) => toast(x.message));
  }));

/** `onCreated(id)` is called as soon as the work has started. The specialty appears in every list by itself. */
export function specialtyDialog({ engine, name: suggested = '', onCreated }) {
  const name = h('input', { class: 'field', id: 'specialty-name', maxlength: '60', value: suggested, placeholder: t('specialty_name_ph'), autocomplete: 'off' });
  const description = h('textarea', { class: 'field', id: 'specialty-description', rows: '6', maxlength: '3000', placeholder: t('specialty_description_ph') });
  const submit = h('button', { class: 'btn btn-strong' }, icon('wand-sparkles'), t('specialty_create'));
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    if (!name.value.trim()) { name.focus(); return toast(t('err.specialty_name'), 'pen-line'); }
    if (!description.value.trim()) { description.focus(); return toast(t('err.specialty_description'), 'pen-line'); }
    submit.disabled = true;
    try {
      const { id, specialties } = await api('POST', '/specialties', { name: name.value, description: description.value, provider: engine.provider, model: engine.model, effort: engine.effort });
      dialog.close();
      onCreated(id);
      if (!state.specialties.some((s) => s.id === id)) setSpecialties(specialties);
      else changes.dispatchEvent(new Event('change'));
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } }, h('h2', {}, t('specialty_new')), h('p', { class: 'hint-text' }, t('specialty_new_hint')),
  h('label', { class: 'field-name', for: 'specialty-name' }, t('name')), name,
  h('label', { class: 'field-name', for: 'specialty-description' }, t('description')), description,
  h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), submit));
  const dialog = openDialog(form, { label: t('specialty_new'), cls: 'wide' });
  (suggested ? description : name).focus();
}

/** Changes one of the boss's own specialties, by hand or by letting AI work from the new description. */
export function editSpecialtyDialog(id) {
  const item = state.specialties.find((s) => s.id === id);
  if (!item) return;
  let skills = [...item.skills];
  let glyph = item.icon;
  const name = h('input', { class: 'field', id: 'specialty-name', maxlength: '60', value: item.name, autocomplete: 'off' });
  const description = h('textarea', { class: 'field', id: 'specialty-description', rows: '5', maxlength: '3000', value: item.description });
  const focus = h('input', { class: 'field', id: 'specialty-focus', maxlength: '90', value: tr(item.focus), autocomplete: 'off' });
  const icons = h('div', { class: 'icon-grid', role: 'radiogroup', 'aria-label': t('icon') }, SPECIALTY_ICONS.map((x) => h('label', { title: x }, h('input', { type: 'radio', name: 'specialty-icon', value: x, checked: x === glyph, 'aria-label': x, onchange: () => { glyph = x; } }), h('span', {}, icon(x)))));
  const skillButton = h('button', { type: 'button', class: 'btn pick-button', onclick: () => skillsDialog({ chosen: skills, auto: true, onSave: (list) => { skills = list; paintSkills(); } }) });
  const paintSkills = () => skillButton.replaceChildren(icon('library'), h('span', {}, state.skills.filter((x) => skills.includes(x.slug)).map((x) => x.name).join(', ') || t('skills_auto')), icon('chevron-right'));
  paintSkills();
  const manual = h('div', {}, h('div', { class: 'field-name' }, t('icon')), icons, h('label', { class: 'field-name', for: 'specialty-focus' }, t('summary')), focus, h('div', { class: 'field-name' }, t('skills_pick')), skillButton);
  const submit = h('button', { class: 'btn btn-strong' });
  const ai = h('input', { type: 'checkbox', onchange: () => { touched = true; paint(); } });
  let touched = false;
  const paint = () => {
    manual.hidden = ai.checked;
    submit.replaceChildren(icon(ai.checked ? 'wand-sparkles' : 'check'), t(ai.checked ? 'specialty_redo' : 'save'));
  };
  // A new description usually calls for a new icon and other skills, but the boss can switch that off.
  description.addEventListener('input', () => { if (!touched) { ai.checked = description.value.trim() !== item.description; paint(); } });
  paint();
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      const { specialties } = await api('PATCH', `/specialties/${id}`, { name: name.value, description: description.value, ai: ai.checked, focus: focus.value, icon: glyph, skills, ...fitEngine(storage.get('council.engine', {})) });
      setSpecialties(specialties);
      dialog.close();
      if (!ai.checked) toast(t('saved'), 'check');
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } }, h('h2', {}, t('specialty_edit')),
  h('label', { class: 'field-name', for: 'specialty-name' }, t('name')), name,
  h('label', { class: 'field-name', for: 'specialty-description' }, t('description')), description,
  h('label', { class: 'switch-row' }, ai, h('span', { class: 'switch' }), h('span', { class: 'switch-text' }, h('b', {}, t('specialty_ai')), h('small', {}, t('specialty_ai_hint')))),
  manual, h('p', { class: 'hint-text' }, t('specialty_edit_hint')),
  h('div', { class: 'dialog-actions sticky' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), submit));
  const dialog = openDialog(form, { label: t('specialty_edit'), cls: 'wide' });
  // The chosen icon may be far down the grid.
  const current = icons.querySelector(':checked')?.parentElement;
  if (current) icons.scrollTop = current.offsetTop - icons.offsetTop - icons.clientHeight / 2 + current.offsetHeight / 2;
  name.focus();
}
