// Council: message box with attachments, replies, @mentions, #topics and the /goal command.
// Author: Vugar Safarzada
import { h, icon, iconButton, avatar, toast } from './dom.js';
import { api, upload, fileUrl } from './api.js';
import { fileIcon } from './messages.js';
import { t } from './i18n.js';
import { state, agentById, membersOf, labelOf } from './state.js';
import { goalCommand, goalAction, goalDialog } from './goal.js';
import { formatBytes } from '/shared/text.js';

const drafts = new Map();

/** Files in a paste. Some browsers only fill `items`, others only `files`. */
function pastedFiles(data) {
  const files = [...data.files];
  return files.length ? files : [...data.items].filter((x) => x.kind === 'file').map((x) => x.getAsFile()).filter(Boolean);
}

/** Text that came along with pasted files, without the file names and links the system adds by itself. */
function pastedText(data, files) {
  const names = new Set(files.map((f) => f.name));
  return data.getData('text/plain').split(/\r?\n/).filter((line) => !names.has(line.trim()) && !/^(https?|file):\/\/\S+$/.test(line.trim())).join('\n').trim();
}

/** `getTopic` returns the current topic, because members can change while the box is open. */
export function createComposer({ getTopic, onSent }) {
  const { id } = getTopic();
  const linked = new Set();
  let files = [];
  let reply = null;
  let options = [];
  let picked = 0;
  let sending = false;
  let waiting = false;

  const input = h('textarea', { rows: '1', placeholder: t(matchMedia('(max-width: 720px)').matches ? 'message_ph_short' : 'message_ph'), 'aria-label': t('message'), value: drafts.get(id) ?? '' });
  const tray = h('div', { class: 'tray' });
  const replyBar = h('div', { class: 'reply-bar', hidden: true });
  const menu = h('div', { class: 'mention-menu', role: 'listbox', 'aria-label': t('suggestions'), hidden: true });
  const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { add(picker.files); picker.value = ''; focus(); } });
  const send = h('button', { type: 'submit', class: 'send', 'aria-label': t('send'), title: t('send') }, icon('send'));
  const stop = h('button', { type: 'button', class: 'stop', hidden: true, onclick: () => api('POST', `/topics/${id}/stop`).catch((e) => toast(e.message)) }, icon('square'), h('span', {}, t('stop')));
  const el = h('form', { class: 'composer' }, menu, replyBar, tray,
    h('div', { class: 'composer-row' },
      iconButton('paperclip', t('attach'), () => picker.click()),
      iconButton('at-sign', t('mention'), () => sign('@')),
      iconButton('hash', t('topic_link'), () => sign('#'), 'hash-btn'),
      iconButton('target', t('goal'), () => goalDialog(getTopic()), 'goal-btn'),
      input, stop, send, picker));

  /** The text of the message comes next, so the cursor goes back. On phones that would open the keyboard. */
  const focus = () => { if (matchMedia('(pointer: fine)').matches) input.focus(); };

  function paint() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
    const ready = (input.value.trim() || files.length) && !files.some((f) => !f.done);
    send.disabled = !ready || sending;
    send.classList.toggle('waiting', waiting);
    drafts.set(id, input.value);
  }

  function insert(text) {
    input.focus();
    input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input'));
  }

  function sign(char) {
    const before = input.value.slice(0, input.selectionStart);
    insert(before && !/\s$/.test(before) ? ` ${char}` : char);
  }

  // Suggestions for @people and #topics
  const query = () => input.value.slice(0, input.selectionStart).match(/(?:^|[\s(])([@#])([^\n@#]{0,60})$/u);
  /** What "/" offers at the beginning of a message. */
  function commands() {
    const match = input.value.match(/^\/(\w*)$/);
    if (!match || !'goal'.startsWith(match[1].toLowerCase())) return [];
    const { goal } = getTopic();
    const act = (action) => () => { input.value = ''; paint(); goalAction(getTopic(), action); };
    return [
      { icon: 'target', name: '/goal', label: t(goal ? 'goal_change' : 'goal_text_short'), run: () => { input.value = '/goal '; input.dispatchEvent(new Event('input')); input.focus(); } },
      goal?.status === 'active' && { icon: 'pause', name: `/goal ${t('goal_word_pause')}`, label: t('goal_pause'), run: act('pause') },
      ['paused', 'waiting'].includes(goal?.status) && { icon: 'play', name: `/goal ${t('goal_word_resume')}`, label: t('goal_resume'), run: act('resume') },
      goal && { icon: 'trash-2', name: `/goal ${t('goal_word_remove')}`, label: t('goal_remove'), run: act('remove') },
    ].filter(Boolean);
  }
  const fold = (value) => value.toLocaleLowerCase('az');
  function suggest() {
    const match = query();
    const term = match ? fold(match[2]) : '';
    if (!match) options = commands();
    else if (match[1] === '@') {
      options = [{ id: 'all', name: 'all', label: t('all_hint') }, ...membersOf(getTopic())].filter((a) => fold(a.name).startsWith(term));
    } else {
      options = [...state.topics.values()].filter((x) => x.id !== id && fold(x.title).includes(term) && fold(x.title) !== term.trim())
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 20).map((x) => ({ id: x.id, name: x.title, topic: true, label: t('members_n', { n: x.members.length }) }));
    }
    picked = Math.min(picked, Math.max(options.length - 1, 0));
    const head = match?.[1] === '#' && options.length ? [h('p', { class: 'mention-head' }, t('topic_link_hint'))] : [];
    menu.hidden = !options.length;
    menu.replaceChildren(...head, ...options.map((a, i) => h('button', {
      type: 'button', role: 'option', class: 'mention-option', 'aria-selected': String(i === picked),
      onpointerdown: (e) => { e.preventDefault(); choose(a); },
    }, a.run ? h('span', { class: 'avatar avatar-all' }, icon(a.icon)) : a.topic ? h('span', { class: 'avatar avatar-all' }, icon('hash')) : a.id === 'all' ? h('span', { class: 'avatar avatar-all' }, icon('users')) : avatar(a), h('b', {}, a.name), h('span', {}, a.run || a.topic || a.id === 'all' ? a.label : labelOf(a)))));
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }
  function choose(option) {
    if (option.run) {
      menu.hidden = true;
      return option.run();
    }
    const match = query();
    if (!match) return;
    if (option.topic) linked.add(option.id);
    const end = input.selectionStart;
    input.setRangeText(`${match[1]}${option.name} `, end - match[2].length - 1, end, 'end');
    input.dispatchEvent(new Event('input'));
    input.focus();
    // "#Coffee " also matches "Coffee brand", and Enter must send now instead of picking that one.
    menu.hidden = true;
  }

  // Attachments
  function add(list) {
    for (const file of list) {
      if (files.length >= 10) { toast(t('err.too_many_files'), 'paperclip'); break; }
      const item = { done: false, result: null };
      const fill = h('span', { class: 'chip-fill' });
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      const kind = file.type.split('/')[0];
      item.remove = () => {
        waiting = false;
        item.job.abort();
        files = files.filter((f) => f !== item);
        if (preview) URL.revokeObjectURL(preview);
        item.el.classList.add('leaving');
        setTimeout(() => item.el.remove(), 180);
        paint();
      };
      item.el = h('div', { class: 'chip' }, fill,
        preview ? h('img', { src: preview, alt: '' }) : h('span', { class: 'chip-icon' }, icon(fileIcon({ kind: file.type === 'application/pdf' ? 'pdf' : kind }))),
        h('span', { class: 'chip-text' }, h('b', {}, file.name || 'image.png'), h('small', {}, formatBytes(file.size))),
        iconButton('x', t('remove'), () => item.remove()));
      item.job = upload(`/topics/${id}/files`, file, (ratio) => { fill.style.width = `${ratio * 100}%`; });
      item.job.promise.then(({ attachment: result }) => {
        Object.assign(item, { done: true, result });
        item.el.classList.add('done');
        paint();
        if (waiting && files.every((f) => f.done)) submit();
      }, (error) => {
        if (error.message !== 'aborted') { toast(error.message); item.remove(); }
      });
      files.push(item);
      tray.append(item.el);
    }
    paint();
  }

  /** Puts files that are already on the server back into the tray, after a rewind. */
  function restoreFiles(list) {
    for (const result of list) {
      const item = { done: true, result };
      item.remove = () => {
        files = files.filter((f) => f !== item);
        item.el.classList.add('leaving');
        setTimeout(() => item.el.remove(), 180);
        paint();
      };
      item.el = h('div', { class: 'chip done' }, h('span', { class: 'chip-fill' }),
        result.kind === 'image' ? h('img', { src: fileUrl(id, result), alt: '' }) : h('span', { class: 'chip-icon' }, icon(fileIcon(result))),
        h('span', { class: 'chip-text' }, h('b', {}, result.name), h('small', {}, formatBytes(result.size))),
        iconButton('x', t('remove'), () => item.remove()));
      files.push(item);
      tray.append(item.el);
    }
  }

  function setReply(message) {
    reply = message;
    replyBar.hidden = !message;
    if (!message) return replyBar.replaceChildren();
    replyBar.replaceChildren(icon('reply'), h('span', { class: 'reply-text' }, h('b', {}, agentById(message.author).name), h('span', {}, message.text.slice(0, 160) || message.attachments[0]?.name)), iconButton('x', t('cancel'), () => setReply(null)));
    input.focus();
  }

  async function submit(e) {
    e?.preventDefault();
    if (sending) return;
    // Enter during an upload is not lost: the message leaves as soon as the last file is there.
    waiting = files.some((f) => !f.done);
    paint();
    if (send.disabled) return;
    const command = goalCommand(input.value);
    if (command && command.action !== 'set') {
      input.value = '';
      suggest();
      paint();
      if (command.action === 'open') goalDialog(getTopic());
      else goalAction(getTopic(), command.action);
      return;
    }
    sending = true;
    paint();
    try {
      await api('POST', `/topics/${id}/messages`, { ...(command ? { text: command.text, goal: true } : { text: input.value }), attachments: files.map((f) => f.result.file), replyTo: reply?.id, refs: [...linked] });
      input.value = '';
      files = [];
      tray.replaceChildren();
      setReply(null);
      linked.clear();
      send.classList.remove('flew');
      void send.offsetWidth;
      send.classList.add('flew');
      onSent?.();
    } catch (error) {
      toast(error.message);
    }
    sending = false;
    suggest();
    paint();
  }

  el.addEventListener('submit', submit);
  input.addEventListener('input', () => { picked = 0; waiting = false; suggest(); paint(); });
  input.addEventListener('click', suggest);
  input.addEventListener('blur', () => { menu.hidden = true; });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (!menu.hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        picked = (picked + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length;
        return suggest();
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return choose(options[picked]); }
      if (e.key === 'Escape') { e.preventDefault(); menu.hidden = true; return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) submit(e);
    if (e.key === 'Escape' && reply) setReply(null);
  });
  function paste(e) {
    const inside = e.target === input;
    if (!inside && e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const list = pastedFiles(e.clipboardData);
    const text = list.length ? pastedText(e.clipboardData, list) : e.clipboardData.getData('text/plain');
    if (!list.length && (inside || !text)) return;
    e.preventDefault();
    input.focus();
    if (text) insert(text);
    add(list);
  }

  requestAnimationFrame(() => { paint(); if (matchMedia('(pointer: fine)').matches) input.focus(); });
  return {
    el, setReply, paste,
    add(list) { add(list); focus(); },
    setRunning(running) { stop.hidden = !running; },
    /** Fills the box with a message that was taken back, replacing whatever was being written. */
    restore(message, find) {
      files.forEach((f) => f.remove());
      files = [];
      tray.replaceChildren();
      linked.clear();
      message.refs.forEach((r) => linked.add(r.topicId));
      input.value = `${message.goal ? '/goal ' : ''}${message.text}`;
      restoreFiles(message.attachments);
      setReply(message.replyTo ? find(message.replyTo) ?? null : null);
      input.dispatchEvent(new Event('input'));
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    },
    mention(person) { insert(`${input.value && !/\s$/.test(input.value) ? ' ' : ''}@${person.name} `); },
  };
}
