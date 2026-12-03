// Council: the connected project folder. Choosing it, approving commands, and showing what members did in it.
// Author: Vugar Safarzada
import { h, icon, iconButton, avatar, choices, segmented, openDialog, confirmDialog, toast } from './dom.js';
import { api } from './api.js';
import { t, tr } from './i18n.js';
import { state, agentById } from './state.js';
import { FOLDER_ACCESS } from '/shared/catalog.js';

const KIND = { created: 'file-plus', edited: 'file-pen', deleted: 'file-x' };
const baseName = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const accessOf = (id) => FOLDER_ACCESS.find((x) => x.id === id);

/** Opens the folder picker. `onSave({ path, access, commands })` may throw, and then the dialog stays open. */
export function folderDialog({ value = null, onSave }) {
  const draft = { path: value?.path ?? '', access: value?.access ?? 'full', commands: value?.commands ?? 'ask' };
  const input = h('input', { class: 'field', value: draft.path, spellcheck: 'false', autocapitalize: 'off', placeholder: '~/Projects', 'aria-label': t('folder_path') });
  const list = h('div', { class: 'folder-list' });
  const commands = h('div', {});
  const submit = h('button', { class: 'btn btn-strong' }, icon('folder-open'), t(value ? 'save' : 'folder_connect'));
  let turn = 0;

  async function browse(path) {
    const mine = ++turn;
    try {
      const data = await api('GET', `/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`);
      if (mine !== turn) return;
      draft.path = data.path;
      input.value = data.path;
      const sep = data.path.includes('\\') ? '\\' : '/';
      list.replaceChildren(
        ...(data.parent ? [h('button', { type: 'button', class: 'folder-row', onclick: () => browse(data.parent) }, icon('corner-left-up'), h('span', {}, t('folder_up')))] : []),
        ...data.folders.map((name) => h('button', { type: 'button', class: 'folder-row', onclick: () => browse(`${data.path.replace(/[\\/]$/, '')}${sep}${name}`) }, icon('folder'), h('span', {}, name), icon('chevron-right'))),
        ...(data.folders.length ? [] : [h('p', { class: 'hint-text' }, t('folder_no_more'))]));
      list.scrollTop = 0;
    } catch (error) {
      if (mine === turn) toast(error.message);
    }
  }
  function paintCommands() {
    commands.replaceChildren(...(draft.access === 'full' ? [
      h('div', { class: 'field-name' }, t('commands_outside')),
      segmented(t('commands_outside'), [{ id: 'ask', icon: 'shield-question-mark', label: t('commands_ask') }, { id: 'auto', icon: 'zap', label: t('commands_auto') }], draft.commands, (v) => { draft.commands = v; paintCommands(); }),
      h('p', { class: 'hint-text' }, t(draft.commands === 'auto' ? 'commands_auto_hint' : state.sandbox ? 'commands_ask_hint' : 'commands_no_sandbox'))] : []));
  }
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); browse(input.value); } });

  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      await onSave({ ...draft, path: input.value.trim() });
      dialog.close();
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } },
    h('h2', {}, t('folder_title')), h('p', {}, t('folder_text')),
    h('div', { class: 'field-name' }, t('folder_path')),
    h('div', { class: 'folder-path' }, input, iconButton('arrow-left', t('folder_go'), () => browse(input.value), 'flip')), list,
    h('div', { class: 'field-name' }, t('folder_access')),
    choices(FOLDER_ACCESS.map((x) => ({ id: x.id, icon: x.icon, label: tr(x.label), hint: tr(x.hint) })), draft.access, (v) => { draft.access = v; paintCommands(); }, t('folder_access')),
    commands,
    h('div', { class: 'dialog-actions sticky' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), submit));
  const dialog = openDialog(form, { cls: 'wide', label: t('folder_title') });
  paintCommands();
  browse(draft.path);
}

const saveFolder = (topicId) => (value) => api('PUT', `/topics/${topicId}/workspace`, value);
export const connectFolder = (topic) => folderDialog({ value: topic.workspace, onSave: saveFolder(topic.id) });

/** The part of the panel that shows the folder and the programs running in it. */
export function folderSection(topic, processes) {
  const { workspace } = topic;
  if (!workspace) return [h('p', { class: 'hint-text' }, t('folder_none')), h('button', { type: 'button', class: 'btn btn-small', onclick: () => connectFolder(topic) }, icon('folder-plus'), t('folder_connect'))];
  const access = accessOf(workspace.access);
  return [
    h('div', { class: 'folder-card' },
      h('button', { type: 'button', class: 'folder-main', title: t('folder_change'), onclick: () => connectFolder(topic) },
        h('span', { class: 'pick-icon' }, icon('folder-open')),
        h('span', { class: 'pick-text' }, h('b', {}, baseName(workspace.path)), h('small', { title: workspace.path }, workspace.path))),
      iconButton('folder-x', t('folder_disconnect'), async () => {
        if (await confirmDialog({ title: t('folder_off_title', { name: baseName(workspace.path) }), text: t('folder_off_text'), action: t('folder_disconnect'), name: 'folder-x' })) api('DELETE', `/topics/${topic.id}/workspace`).catch((e) => toast(e.message));
      })),
    h('div', { class: 'minis' },
      h('button', { type: 'button', class: 'mini', onclick: () => connectFolder(topic) }, icon(access.icon), tr(access.label)),
      workspace.access === 'full' && h('button', { type: 'button', class: 'mini', onclick: () => connectFolder(topic) }, icon(workspace.commands === 'auto' ? 'zap' : 'shield-question-mark'), t(workspace.commands === 'auto' ? 'commands_auto' : 'commands_ask'))),
    ...processes.map((p) => h('div', { class: 'process' }, icon('square-terminal'),
      h('span', {}, h('code', { title: p.command }, p.command), h('small', {}, t('process_by', { name: agentById(p.agentId).name }))),
      iconButton('square', t('process_stop'), () => api('POST', `/topics/${topic.id}/processes/${p.id}/stop`).catch((e) => toast(e.message))))),
  ];
}

/** A command that waits for the boss. */
export function approvalCard(topicId, item) {
  const person = agentById(item.agentId);
  const card = h('section', { class: 'approval', role: 'group', 'aria-label': t('approval_title', { name: person.name }) });
  const answer = (body) => async () => {
    if (body.always && !(await confirmDialog({ title: t('approval_always_title'), text: t('approval_always_text'), action: t('approval_always'), name: 'zap' }))) return;
    card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    api('POST', `/topics/${topicId}/approvals/${item.id}`, body).catch((e) => { toast(e.message); card.querySelectorAll('button').forEach((b) => { b.disabled = false; }); });
  };
  card.append(
    h('header', {}, avatar(person), h('b', {}, t('approval_title', { name: person.name })), icon('shield-question-mark')),
    h('pre', {}, item.command), item.reason && h('p', {}, item.reason), h('p', { class: 'hint-text' }, t('approval_hint')),
    h('div', { class: 'approval-actions' },
      h('button', { type: 'button', class: 'btn btn-strong', onclick: answer({ allow: true }) }, icon('check'), t('approval_once')),
      h('button', { type: 'button', class: 'btn', onclick: answer({ allow: true, always: true }) }, icon('zap'), t('approval_always')),
      h('button', { type: 'button', class: 'btn', onclick: answer({ allow: false }) }, icon('x'), t('approval_deny'))));
  return card;
}

async function diffDialog(topicId, change) {
  let data;
  try { data = await api('GET', `/topics/${topicId}/changes/${change.id}`); } catch (error) { toast(error.message); return; }
  const rows = [];
  data.hunks.forEach((hunk, i) => {
    if (i) rows.push(h('div', { class: 'diff-gap' }, icon('ellipsis')));
    let { from, to } = hunk;
    for (const line of hunk.lines) {
      rows.push(h('div', { class: 'diff-line', dataset: { type: { '+': 'add', '-': 'del', ' ': 'same' }[line.type] } },
        h('span', { class: 'diff-n' }, line.type === '+' ? '' : String(from)), h('span', { class: 'diff-n' }, line.type === '-' ? '' : String(to)), h('span', { class: 'diff-sign' }, line.type), h('code', {}, line.text || ' ')));
      if (line.type !== '+') from++;
      if (line.type !== '-') to++;
    }
  });
  const undo = h('button', { type: 'button', class: 'btn', disabled: Boolean(change.undone), onclick: async () => {
    undo.disabled = true;
    try {
      await api('POST', `/topics/${topicId}/changes/${change.id}/undo`);
      dialog.close();
      toast(t('change_undone', { name: baseName(change.path) }), 'undo-2');
    } catch (error) {
      toast(error.message);
      undo.disabled = false;
    }
  } }, icon('undo-2'), t(change.undone ? 'undone' : 'undo'));
  const dialog = openDialog([
    h('header', { class: 'diff-head' }, icon(KIND[change.kind]), h('b', {}, change.path), counts(change), iconButton('x', t('close'), () => dialog.close())),
    h('div', { class: 'diff', tabindex: '0' }, h('div', {}, rows.length ? rows : h('p', { class: 'hint-text' }, t(data.binary ? 'diff_binary' : 'diff_empty')))),
    h('div', { class: 'dialog-actions' }, undo, h('button', { type: 'button', class: 'btn btn-strong', onclick: () => dialog.close() }, icon('check'), t('done')))], { cls: 'diff-dialog', label: change.path });
}

const counts = (c) => h('span', { class: 'counts' }, c.added > 0 && h('span', { class: 'plus' }, `+${c.added}`), c.removed > 0 && h('span', {}, `−${c.removed}`));

function commandState(c) {
  if (c.denied) return ['shield-question-mark', t('command_denied')];
  if (c.background) return ['square-terminal', t('command_background')];
  if (c.code === null) return ['square', t('command_stopped')];
  return c.code === 0 ? ['check', t('command_ok', { n: c.seconds })] : ['circle-alert', t('command_failed', { n: c.code })];
}

/** What a member did in the folder, shown inside the message. */
export function workNode(topicId, work) {
  const SHOWN = 6;
  const rows = work.changes.map((c) => {
    const name = baseName(c.path);
    return h('button', { type: 'button', class: 'work-row', dataset: { undone: c.undone ? '1' : '' }, title: c.path, onclick: () => diffDialog(topicId, c) },
      icon(KIND[c.kind]), h('span', { class: 'work-name' }, h('b', {}, name), h('small', {}, c.path.slice(0, -name.length).replace(/\/$/, ''))), c.undone ? h('span', { class: 'counts' }, t('undone')) : counts(c));
  });
  const commands = work.commands.map((c) => {
    const [name, label] = commandState(c);
    return h('details', { class: 'work-cmd', dataset: { failed: !c.denied && !c.background && c.code !== 0 ? '1' : '' } },
      h('summary', { class: 'work-row', title: c.command }, icon(name), h('code', {}, c.command), c.outside && !c.denied && h('span', { title: t('command_outside') }, icon('zap')), h('span', { class: 'counts' }, label)),
      h('pre', {}, `$ ${c.command}\n${c.output || t('command_silent')}`));
  });
  const fold = (list) => (list.length <= SHOWN ? list : [...list.slice(0, SHOWN - 1), h('details', { class: 'work-more' }, h('summary', { class: 'work-row' }, icon('chevron-down'), t('work_more', { n: list.length - SHOWN + 1 })), list.slice(SHOWN - 1))]);
  return h('div', { class: 'work' },
    work.unfinished && h('p', { class: 'work-note' }, icon('triangle-alert'), t('work_unfinished')),
    fold(rows), work.more > 0 && h('p', { class: 'work-note' }, t('work_hidden', { n: work.more })), fold(commands));
}
