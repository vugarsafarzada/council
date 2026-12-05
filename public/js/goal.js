// Council: the goal of a topic. The bar above the chat, the dialog and the /goal commands.
// Author: Vugar Safarzada
import { h, icon, iconButton, openDialog, confirmDialog, toast } from './dom.js';
import { api } from './api.js';
import { t } from './i18n.js';

const COMMAND = /^\/goal(?:\s+([\s\S]*))?$/i;
const WORDS = {
  pause: ['dayandır', 'dayandir', 'stop', 'pause', 'стоп', 'пауза'],
  resume: ['davam', 'davam et', 'resume', 'continue', 'дальше', 'продолжить'],
  remove: ['sil', 'delete', 'clear', 'remove', 'удалить'],
};

/** Reads "/goal ..." and returns { action, text }, or null when the message is an ordinary one. */
export function goalCommand(value) {
  const match = value.trim().match(COMMAND);
  if (!match) return null;
  const text = (match[1] ?? '').trim();
  if (!text) return { action: 'open' };
  const word = text.toLocaleLowerCase('az');
  const action = Object.keys(WORDS).find((key) => WORDS[key].includes(word) || WORDS[key].includes(text.toLowerCase()));
  return action ? { action } : { action: 'set', text };
}

export async function goalAction(topic, action) {
  if (!topic.goal) return toast(t('err.goal_missing'), 'target');
  if (action === 'remove' && !(await confirmDialog({ title: t('goal_remove_title'), text: t('goal_remove_text'), action: t('goal_remove'), name: 'trash-2' }))) return;
  return (action === 'remove' ? api('DELETE', `/topics/${topic.id}/goal`) : api('POST', `/topics/${topic.id}/goal/${action}`)).catch((e) => toast(e.message));
}

/** Writes or changes the goal. It reaches the members as a message of the boss. */
export function goalDialog(topic) {
  const input = h('textarea', { class: 'field', rows: '5', maxlength: '8000', placeholder: t('goal_ph'), value: topic.goal?.text ?? '', 'aria-label': t('goal') });
  const submit = h('button', { class: 'btn btn-strong' }, icon('target'), t(topic.goal ? 'goal_change' : 'goal_set'));
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return input.focus();
    submit.disabled = true;
    try {
      await api('POST', `/topics/${topic.id}/messages`, { text: input.value, goal: true });
      dialog.close();
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } }, h('h2', {}, t('goal')), h('p', {}, t('goal_text')), input,
  h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), submit));
  const dialog = openDialog(form, { cls: 'wide goal-dialog', label: t('goal') });
  input.focus();
}

function stateOf(goal, steering) {
  if (goal.status === 'done') return ['check', t('goal_is_done'), goal.note];
  if (goal.status === 'waiting') return ['circle-question-mark', t('goal_waits'), goal.note];
  if (goal.status === 'paused') return ['pause', t(goal.reason === 'stopped' ? 'goal_paused' : `goal_paused.${goal.reason}`), ''];
  if (steering) return ['loader-circle', t('goal_checking'), ''];
  return ['target', goal.steps ? t('goal_step', { n: goal.steps }) : t('goal_started'), goal.note];
}

/** The bar above the conversation. `update(topic, steering)` redraws it. */
export function createGoalBar() {
  const el = h('section', { class: 'goal', hidden: true, 'aria-label': t('goal') });
  let open = false;
  return {
    el,
    update(topic, steering) {
      const { goal } = topic;
      el.hidden = !goal;
      if (!goal) { open = false; return; }
      const [name, label, note] = stateOf(goal, steering);
      el.dataset.status = goal.status;
      el.classList.toggle('open', open);
      el.replaceChildren(...[
        h('button', { type: 'button', class: 'goal-main', 'aria-expanded': String(open), title: t('goal_show'), onclick: () => { open = !open; el.classList.toggle('open', open); el.querySelector('.goal-main').setAttribute('aria-expanded', String(open)); } },
          h('span', { class: 'goal-icon' }, icon('target')),
          h('span', { class: 'goal-words' }, h('b', {}, goal.text), h('span', { class: 'goal-state', role: 'status' }, icon(name, name === 'loader-circle' ? 'spin' : ''), h('span', {}, note ? `${label}: ${note}` : label)))),
        goal.status === 'active' && iconButton('pause', t('goal_pause'), () => goalAction(topic, 'pause')),
        goal.status === 'paused' && iconButton('play', t('goal_resume'), () => goalAction(topic, 'resume')),
        goal.status === 'waiting' && iconButton('fast-forward', t('goal_without'), () => goalAction(topic, 'resume')),
        iconButton('pencil', t('goal_change'), () => goalDialog(topic)),
        iconButton('trash-2', t('goal_remove'), () => goalAction(topic, 'remove')),
      ].filter(Boolean));
    },
  };
}
