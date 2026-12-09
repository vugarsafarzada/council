// Council: learning logs. The list on the page of an agent and on the page of all agents, and the question in the chat
// when an agent wants to keep a mistake it noticed itself.
// Author: Vugar Safarzada
import { h, icon, iconButton, avatar, toast, confirmDialog } from './dom.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { agentById } from './state.js';

const KIND_ICON = { mistake: 'circle-alert', dislike: 'thumbs-down', like: 'thumbs-up', preference: 'bookmark' };
const KINDS = Object.keys(KIND_ICON);

/** A live list of lessons. `agentId` null means the general log. Returns { el, refresh }. */
export function lessonsBlock(agentId) {
  const query = agentId ? `?agent=${agentId}` : '';
  const list = h('ol', { class: 'lessons', reversed: true });
  const count = h('span', { class: 'lessons-count' });
  const input = h('textarea', { class: 'field', rows: '2', maxlength: '600', placeholder: t(agentId ? 'lesson_add_ph' : 'lesson_add_all_ph'), 'aria-label': t('lesson_add') });
  const kind = h('select', { class: 'field select lesson-kind', 'aria-label': t('lesson_kind') }, KINDS.map((k) => h('option', { value: k, selected: k === 'preference' }, t(`lesson.${k}`))));
  const add = h('button', { class: 'btn btn-small' }, icon('plus'), t('lesson_add'));
  const form = h('form', { class: 'lesson-form', onsubmit: async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return input.focus();
    add.disabled = true;
    try {
      await api('POST', '/lessons', { agentId, text: input.value, kind: kind.value });
      input.value = '';
    } catch (error) { toast(error.message); }
    add.disabled = false;
  } }, input, h('div', { class: 'lesson-form-row' }, kind, add));
  let busy = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      const { lessons } = await api('GET', `/lessons${query}`);
      count.textContent = lessons.length ? String(lessons.length) : '';
      list.replaceChildren(...(lessons.length ? lessons.slice().reverse().map((l) => h('li', { class: 'lesson', dataset: { kind: l.kind } },
        h('span', { class: 'lesson-icon', title: t(`lesson.${l.kind}`) }, icon(KIND_ICON[l.kind])),
        h('div', { class: 'lesson-body' }, h('p', {}, l.text), h('small', {}, [l.at, l.topic !== '-' ? l.topic : null, t(`lesson.${l.kind}`), l.source.replace(/ in [0-9a-f]{8}$/, '').replace(/#(\d+)/, '#$1')].filter(Boolean).join(' · '))),
        iconButton('trash-2', t('lesson_remove'), async () => {
          if (await confirmDialog({ title: t('lesson_remove_title'), text: l.text, action: t('lesson_remove'), name: 'trash-2' })) api('DELETE', `/lessons/${l.id}${query}`).catch((e) => toast(e.message));
        })))
        : [h('li', { class: 'hint-text lessons-empty' }, t(agentId ? 'lessons_empty' : 'lessons_all_empty'))]));
    } catch (error) { toast(error.message); }
    busy = false;
  }
  refresh();
  return { el: h('div', { class: 'lessons-block' }, list, form), count, refresh };
}

/** The question in the chat: an agent noticed a mistake of its own and wants to keep the lesson. */
export function lessonRequestCard(topicId, request) {
  const person = agentById(request.agentId);
  const text = h('textarea', { class: 'field', rows: '2', maxlength: '600', value: request.text, 'aria-label': t('lesson_text') });
  const answer = (save) => async () => {
    card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try { await api('POST', `/topics/${topicId}/lessons/${request.id}`, { save, text: text.value }); }
    catch (error) { toast(error.message); card.querySelectorAll('button').forEach((b) => { b.disabled = false; }); }
  };
  const card = h('section', { class: 'approval lesson-request', role: 'group', 'aria-label': t('lesson_request', { name: person.name }) },
    h('header', {}, avatar(person), h('b', {}, t(request.scope === 'everyone' ? 'lesson_request_all' : 'lesson_request', { name: person.name })), icon('graduation-cap')),
    text, h('p', { class: 'hint-text' }, t('lesson_request_hint')),
    h('div', { class: 'approval-actions' },
      h('button', { type: 'button', class: 'btn btn-strong', onclick: answer(true) }, icon('check'), t('lesson_keep')),
      h('button', { type: 'button', class: 'btn', onclick: answer(false) }, icon('x'), t('lesson_drop'))));
  return card;
}
