// Council: small DOM helpers used by every view.
// Author: Vugar Safarzada
import { t, locale } from './i18n.js';

const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'html') el.innerHTML = value;
    else if (key === 'value') el.value = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function icon(name, extra = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', `i ${extra}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `/icons.svg#${name}`);
  svg.append(use);
  return svg;
}

export const iconButton = (name, label, onclick, extra = '') =>
  h('button', { type: 'button', class: `icon-btn ${extra}`.trim(), 'aria-label': label, title: label, onclick }, icon(name));

function face(person, fresh = false) {
  if (person.id === 'user') return icon('crown');
  if (!person.avatar) return icon(person.icon);
  return h('img', { class: fresh ? 'fresh' : null, src: `/avatars/${person.id}/${person.avatar.file}`, alt: '', draggable: 'false', onerror: (e) => e.target.replaceWith(icon(person.icon)) });
}

/** The palette is small, so members are told apart by portrait, shape and tone instead of colour. */
export function avatar(person, extra = '') {
  const el = h('span', { class: `avatar ${extra}`.trim(), title: person.name, dataset: person.id === 'user' ? { boss: '1' } : { tone: (person.tone ?? 0) % 8, person: person.id ?? '' } }, face(person));
  el.classList.toggle('drawing', Boolean(person.drawing));
  return el;
}

/** A portrait can arrive long after the avatar was drawn, so every copy on the page is updated in place. */
export function refreshAvatars(person) {
  for (const el of document.querySelectorAll(`.avatar[data-person="${CSS.escape(person.id)}"]`)) {
    el.classList.toggle('drawing', Boolean(person.drawing));
    el.title = person.name;
    const src = person.avatar ? `/avatars/${person.id}/${person.avatar.file}` : null;
    if ((el.querySelector('img')?.getAttribute('src') ?? null) !== src) el.replaceChildren(face(person, true));
  }
}

/** A row of mutually exclusive buttons. `options` is [{ id, label, icon, disabled }]. */
export function segmented(label, options, current, onChange, extra = '') {
  const name = `seg-${Math.random().toString(36).slice(2)}`;
  return h('div', { class: `segmented ${extra}`.trim(), role: 'radiogroup', 'aria-label': label }, options.map((o) =>
    h('label', { title: o.title ?? o.label }, h('input', { type: 'radio', name, value: o.id, checked: o.id === current, disabled: Boolean(o.disabled), 'aria-label': o.title ?? o.label, onchange: () => onChange(o.id) }),
      h('span', {}, o.icon && icon(o.icon), o.short ?? (o.iconOnly ? null : o.label)))));
}

export function choices(options, current, onChange, label, extra = '') {
  const name = `choice-${Math.random().toString(36).slice(2)}`;
  return h('div', { class: `choices ${extra}`.trim(), role: 'radiogroup', 'aria-label': label }, options.map((o) =>
    h('label', { class: 'choice' },
      h('input', { type: 'radio', name, value: o.id, checked: o.id === current, onchange: () => onChange(o.id) }),
      icon(o.icon), h('span', { class: 'choice-label' }, o.label), h('span', { class: 'choice-hint' }, o.hint))));
}

const format = (date, options) => new Intl.DateTimeFormat(locale(), options).format(date);
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export const clock = (iso) => format(new Date(iso), { hour: '2-digit', minute: '2-digit', hour12: false });
export const daysAgo = (iso) => Math.round((startOfDay(new Date()) - startOfDay(new Date(iso))) / 86_400_000);
export function dayLabel(iso) {
  const days = daysAgo(iso);
  if (days === 0) return t('today');
  if (days === 1) return t('yesterday');
  const date = new Date(iso);
  return format(date, { day: 'numeric', month: 'long', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}
export const shortWhen = (iso) => (daysAgo(iso) === 0 ? clock(iso) : dayLabel(iso));

export function toast(text, name = 'circle-alert') {
  const el = h('div', { class: 'toast' }, icon(name), h('span', {}, text));
  const box = document.getElementById('toasts');
  box.append(el);
  // Opened again every time, because only the newest layer is above an open dialog.
  if (box.showPopover) {
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
  }
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 250);
  }, 4200);
}

export function openDialog(content, { cls = '', label }) {
  const dialog = h('dialog', { class: `dialog ${cls}`.trim(), 'aria-label': label }, content);
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function confirmDialog({ title, text, action, name }) {
  return new Promise((resolve) => {
    let answer = false;
    const choose = (value) => () => { answer = value; dialog.close(); };
    const dialog = openDialog([
      h('span', { class: 'dialog-icon' }, icon(name)),
      h('h2', {}, title), h('p', {}, text),
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn', onclick: choose(false) }, t('cancel')),
        h('button', { type: 'button', class: 'btn btn-strong btn-ink', onclick: choose(true) }, icon(name), action)),
    ], { label: title });
    dialog.addEventListener('close', () => resolve(answer));
  });
}

export function promptDialog({ title, value, action, hint = '', maxlength = 120 }) {
  return new Promise((resolve) => {
    let answer = null;
    const input = h('input', { class: 'field', value, maxlength: String(maxlength), 'aria-label': title });
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); answer = input.value.trim() || null; dialog.close(); } },
      h('h2', {}, title), hint && h('p', {}, hint), input,
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')),
        h('button', { class: 'btn btn-strong' }, icon('check'), action)));
    const dialog = openDialog(form, { label: title });
    input.select();
    dialog.addEventListener('close', () => resolve(answer));
  });
}

export const storage = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be blocked */ } },
};
