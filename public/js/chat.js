// Council: the open topic. Preparation screen, conversation and member panel.
// Author: Vugar Safarzada
import { h, icon, iconButton, avatar, toast, confirmDialog, promptDialog, openDialog, storage } from './dom.js';
import { api } from './api.js';
import { t, tr, errorText } from './i18n.js';
import { state, membersOf, labelOf, engineLabel, agentById } from './state.js';
import { createTable } from './table.js';
import { createComposer } from './composer.js';
import { depthChoices, turnsChoices, speakersChoices, windowPicker, addMemberDialog } from './pickers.js';
import { shortTokens, DEPTHS, TURNS, SPEAKERS, WINDOWS, DEFAULT_WINDOW, fitWindow } from '/shared/catalog.js';
import { stageInfo } from './agents.js';
import { createGoalBar, goalDialog, goalAction } from './goal.js';
import { folderSection, approvalCard, connectFolder } from './folder.js';
import { lessonRequestCard } from './lessons.js';
import { messageNode, openFile, fileIcon } from './messages.js';

const ACTIVITY = { think: 'brain', search: 'globe', browse: 'eye', read: 'book-open', write: 'pen-line', pdf: 'file-text', draw: 'pen-tool', media: 'download', service: 'plug-zap', edit: 'file-pen', command: 'square-terminal', approval: 'shield-question-mark' };

export function chatView({ topic, messages, live }) {
  const { boss } = state;
  const openAgent = (a) => { location.hash = `#/a/${a.id}`; };
  const table = createTable(boss, openAgent);
  const big = createTable(boss);
  const byId = (id) => messages.find((m) => m.id === id);
  let members = membersOf(topic);
  let composer = null;
  let unseen = 0;

  const stack = h('button', { type: 'button', class: 'stack', 'aria-label': t('members_panel'), title: t('members_panel') });
  const heading = h('h1', {});
  const status = h('p', { class: 'bar-status' });
  const scroller = h('div', { class: 'scroller', tabindex: '-1' });
  const feed = h('div', { class: 'feed', role: 'log', 'aria-label': t('conversation') });
  const tail = h('div', { class: 'tail' });
  const jump = h('button', { type: 'button', class: 'jump', hidden: true, onclick: () => toBottom(true) });
  const body = h('div', { class: 'chat-body' });
  const panel = h('aside', { class: 'panel', 'aria-label': t('members_panel') });
  const shade = h('div', { class: 'shade', onclick: () => togglePanel(false) });
  const drop = h('div', { class: 'drop' }, icon('upload'), h('b', {}, t('drop_here')));
  const el = h('section', { class: 'chat' },
    h('div', { class: 'chat-main' },
      h('header', { class: 'bar' },
        h('a', { class: 'icon-btn back', href: '#/', 'aria-label': t('back') }, icon('arrow-left')),
        h('div', { class: 'bar-title' }, heading, status), stack,
        iconButton('panel-right', t('members_panel'), () => togglePanel())),
      body, drop),
    shade, panel);

  const wide = () => matchMedia('(min-width: 1120px)').matches;
  function togglePanel(open = !el.classList.contains('panel-open')) {
    el.classList.toggle('panel-open', open);
    if (wide()) storage.set('council.panel', open);
  }
  stack.addEventListener('click', () => togglePanel());
  el.classList.toggle('panel-open', wide() && storage.get('council.panel', true));
  const onKey = (e) => { if (e.key === 'Escape' && !wide() && !document.querySelector('dialog[open]')) togglePanel(false); };
  document.addEventListener('keydown', onKey);
  // Pasting works anywhere in the open chat, not only while the message box has the cursor.
  const onPaste = (e) => { if (!document.querySelector('dialog[open]')) composer?.paste(e); };
  document.addEventListener('paste', onPaste);

  const ctx = {
    get topic() { return topic; }, boss, find: byId,
    refs: () => messages.flatMap((m) => m.refs).map((r) => ({ id: r.topicId, title: r.title })),
    onReply: (m) => composer?.setReply(m),
    onReact: (messageId, reaction) => api('POST', `/topics/${topic.id}/reactions`, { messageId, reaction }).catch((e) => toast(e.message)),
    onRetry: () => resume(),
    onRewind: (message) => {
      const later = messages.filter((m) => m.id > message.id && m.author !== 'system').length;
      const changes = messages.filter((m) => m.id >= message.id).flatMap((m) => m.work?.changes ?? []).filter((c) => !c.undone).length;
      const files = h('input', { type: 'checkbox', checked: true });
      let answer = false;
      const dialog = openDialog([
        h('span', { class: 'dialog-icon' }, icon('rewind')),
        h('h2', {}, t('rewind_title')),
        h('p', {}, later ? t('rewind_text', { n: later }) : t('rewind_text_last')),
        changes > 0 && h('label', { class: 'switch-row' }, files, h('span', { class: 'switch' }), h('span', { class: 'switch-text' }, h('b', {}, t('rewind_files', { n: changes })), h('small', {}, t('rewind_files_hint')))),
        h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')),
          h('button', { type: 'button', class: 'btn btn-strong btn-ink', onclick: () => { answer = true; dialog.close(); } }, icon('rewind'), t('rewind'))),
      ], { label: t('rewind_title') });
      dialog.addEventListener('close', async () => {
        if (!answer) return;
        try {
          const result = await api('POST', `/topics/${topic.id}/rewind`, { messageId: message.id, files: changes > 0 && files.checked });
          composer?.restore(result.message, byId);
          if (result.failed.length) toast(t('rewind_failed', { name: result.failed.join(', ') }), 'triangle-alert');
        } catch (error) { toast(error.message); }
      });
    },
    onJump: (id) => {
      const node = feed.querySelector(`[data-id="${id}"]`);
      node?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      node?.classList.remove('flash');
      requestAnimationFrame(() => node?.classList.add('flash'));
    },
  };
  const resume = () => api('POST', `/topics/${topic.id}/continue`).catch((e) => toast(e.message));

  // Scrolling. The view follows new content until the reader scrolls up, and images that
  // load late or a growing message box do not break that.
  let follow = true;
  let lastTop = 0;
  const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 100;
  function toBottom(smooth) {
    follow = true;
    unseen = 0;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
    paintJump();
  }
  function paintJump() {
    jump.hidden = follow;
    jump.replaceChildren(icon('arrow-down'), unseen ? t('new_messages', { n: unseen }) : t('to_end'));
  }
  scroller.addEventListener('scroll', () => {
    const before = follow;
    if (nearBottom()) follow = true;
    else if (scroller.scrollTop < lastTop - 2) follow = false;
    lastTop = scroller.scrollTop;
    if (follow) unseen = 0;
    if (before !== follow) paintJump();
  }, { passive: true });
  const watcher = new ResizeObserver(() => { if (follow) scroller.scrollTop = scroller.scrollHeight; });
  watcher.observe(scroller);
  watcher.observe(feed);

  // Header and panel
  /** Everybody who is answering right now, as [agent, activity, detail]. */
  const speakers = () => live.typing.map((x) => [members.find((a) => a.id === x.agentId), x.activity, x.detail]).filter(([a]) => a);
  function paintHeader() {
    heading.textContent = topic.title;
    document.title = `${topic.title} | Council`;
    const now = speakers();
    const speaking = new Set(now.map(([a]) => a.id));
    status.textContent = topic.status === 'preparing' ? t('preparing')
      : now.length > 1 ? t('answering_many', { n: now.length })
      : now.length ? `${now[0][0].name} ${t(`doing.${now[0][1]}`)}`
      : live.steering ? t('goal_checking')
      : live.running ? t('discussing') : t('members_and_you', { n: members.length });
    stack.replaceChildren(...members.slice(0, 5).map((a) => avatar(a, speaking.has(a.id) ? 'is-speaking' : '')), ...(members.length > 5 ? [h('span', { class: 'stack-more' }, `+${members.length - 5}`)] : []));
    table.update({ people: members, active: speaking, text: now.length > 1 ? t('members_n', { n: now.length }) : now.length ? now[0][0].name : live.running ? t('discussion') : t('your_word') });
  }

  const memberList = h('ul', { class: 'members' });
  const fileList = h('div', { class: 'files' });
  const usageBox = h('div', { class: 'usage' });
  /** The tokens of this topic, in total and by member. "council" is what Council spent on its own helpers. */
  function paintUsage() {
    const u = topic.usage;
    sections.usage.meta(u?.calls ? shortTokens(u.input + u.output) : '');
    if (!u?.calls) return usageBox.replaceChildren(h('p', { class: 'hint-text' }, t('usage_none')));
    const rows = Object.entries(u.by).map(([key, v]) => [key, v, v.input + v.output]).sort((a, b) => b[2] - a[2]);
    const top = rows[0]?.[2] || 1;
    usageBox.replaceChildren(
      h('p', { class: 'usage-total' }, h('b', {}, shortTokens(u.input + u.output)), h('span', {}, t('usage_total', { calls: u.calls, cached: Math.round((u.cached / Math.max(u.input, 1)) * 100) }))),
      h('ul', {}, rows.map(([key, v, sum]) => h('li', { title: t('usage_row', { input: v.input.toLocaleString(), cached: v.cached.toLocaleString(), output: v.output.toLocaleString(), calls: v.calls }) },
        h('span', { class: 'usage-name' }, key === 'council' ? t('usage_council') : agentById(key).name), h('span', { class: 'usage-bar' }, h('i', { style: { width: `${Math.max(3, (sum / top) * 100)}%` } })), h('span', { class: 'usage-num' }, shortTokens(sum))))),
      h('p', { class: 'hint-text' }, t('usage_hint')));
  }
  const goalBar = createGoalBar();
  const paintGoal = () => goalBar.update(topic, live.steering);
  const folder = h('div', { class: 'folder' });
  const paintFolder = () => {
    folder.replaceChildren(...folderSection(topic, live.processes));
    sections.folder.meta(topic.workspace ? topic.workspace.path.split(/[\\/]/).pop() : '');
  };
  /**
   * A section of the panel that opens and closes. Its summary shows the current state, so a closed one still tells
   * something. Which sections are open is remembered for every topic.
   */
  const folds = storage.get('council.folds', {});
  const fold = (key, glyph, title, open, ...body) => {
    const meta = h('span', { class: 'fold-meta' });
    const el = h('details', { class: 'fold', open: folds[key] ?? open },
      h('summary', {}, icon(glyph), h('span', { class: 'fold-title' }, title), meta, icon('chevron-down', 'fold-arrow')), h('div', { class: 'fold-body' }, ...body));
    el.addEventListener('toggle', () => { folds[key] = el.open; storage.set('council.folds', folds); });
    return { el, meta: (text) => { meta.textContent = text ?? ''; } };
  };
  const label = (list, id) => tr((list.find((x) => x.id === id) ?? list[0]).label);
  const windowCount = h('p', { class: 'window-count' });
  const set = (key) => (value) => api('PATCH', `/topics/${topic.id}`, { [key]: value }).catch((e) => toast(e.message));
  const sections = {
    members: fold('members', 'users', t('members'), true, memberList,
      h('div', { class: 'panel-tools' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => addMemberDialog({ topic }) }, icon('user-plus'), t('member_add')),
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => goalDialog(topic) }, icon('target'), t('goal')))),
    folder: fold('folder', 'folder-code', t('folder'), true, folder),
    files: fold('files', 'paperclip', t('files'), false, fileList),
    speakers: fold('speakers', 'target', t('speakers'), false, speakersChoices(topic.speakers, set('speakers'))),
    window: fold('window', 'history', t('window'), false, windowCount, windowPicker(topic.recent, set('recent')), h('p', { class: 'fold-note' }, t('window_hint'))),
    turns: fold('turns', 'users', t('turns'), false, turnsChoices(topic.turns, set('turns'))),
    depth: fold('depth', 'messages-square', t('depth'), false, depthChoices(topic.depth, set('depth'))),
    usage: fold('usage', 'gauge', t('usage'), false, usageBox),
  };
  /** The summaries of the setting sections follow the topic. A choice that was just made is shown before the server answers. */
  function paintSettings() {
    sections.speakers.meta(label(SPEAKERS, topic.speakers));
    const recent = fitWindow(topic.recent) ?? DEFAULT_WINDOW;
    sections.window.meta(recent === 'all' ? label(WINDOWS, 'all') : t('window_n', { n: recent }));
    paintCount();
    sections.turns.meta(label(TURNS, topic.turns));
    sections.depth.meta(label(DEPTHS, topic.depth));
  }
  /** How many messages the topic has now, and how many of them are read in full. System notes are not read. */
  function paintCount() {
    const total = messages.filter((m) => m.author !== 'system').length;
    const recent = fitWindow(topic.recent) ?? DEFAULT_WINDOW;
    const full = recent === 'all' ? total : Math.min(total, recent);
    windowCount.replaceChildren(icon('messages-square'), h('span', {}, t('window_total', { n: total })),
      total > full ? h('span', { class: 'window-split' }, t('window_split', { full, short: total - full })) : null);
  }
  panel.append(
    h('header', { class: 'panel-head' }, h('h2', {}, t('table')), iconButton('x', t('close'), () => togglePanel(false))),
    h('div', { class: 'panel-scroll' }, table.el,
      sections.members.el, sections.folder.el, sections.files.el, sections.speakers.el, sections.window.el, sections.turns.el, sections.depth.el, sections.usage.el,
      h('div', { class: 'panel-actions' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          const title = await promptDialog({ title: t('topic_rename'), value: topic.title, action: t('save') });
          if (title) set('title')(title);
        } }, icon('pencil'), t('topic_rename')),
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          const ok = await confirmDialog({ title: t('topic_reset_title'), text: t('topic_reset_text', { name: topic.title }), action: t('topic_reset'), name: 'rotate-ccw' });
          if (ok) api('POST', `/topics/${topic.id}/reset`).then(() => toast(t('topic_was_reset'), 'check'), (e) => toast(e.message));
        } }, icon('rotate-ccw'), t('topic_reset')),
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          const ok = await confirmDialog({ title: t('topic_delete_title'), text: t('topic_delete_text', { name: topic.title }), action: t('topic_delete'), name: 'trash-2' });
          if (ok) api('DELETE', `/topics/${topic.id}`).catch((e) => toast(e.message));
        } }, icon('trash-2'), t('topic_delete')))));

  function paintMembers() {
    sections.members.meta(String(members.length));
    memberList.replaceChildren(
      h('li', { class: 'member' }, avatar(boss), h('div', {}, h('b', {}, boss.fullName), h('span', {}, t('boss_role')))),
      ...topic.members.map((m) => [m, members.find((a) => a.id === m.agentId)]).filter(([, a]) => a).map(([m, a]) => h('li', { class: 'member' },
        h('a', { href: `#/a/${a.id}`, tabindex: '-1', 'aria-hidden': 'true' }, avatar(a)),
        h('div', {}, h('a', { class: 'member-name', href: `#/a/${a.id}` }, a.name), h('span', {}, labelOf(a)), h('span', { class: 'member-engine' }, icon(a.provider === 'codex' ? 'code' : 'sparkles'), engineLabel(a)),
          m.since > 0 && h('button', { type: 'button', class: 'mini', title: t('history_open_hint', { name: a.name }), onclick: async () => {
            if (await confirmDialog({ title: t('history_open_title', { name: a.name }), text: t('history_open_text'), action: t('history_open'), name: 'history' })) api('POST', `/topics/${topic.id}/members/${a.id}/history`).catch((e) => toast(e.message));
          } }, icon('eye-off'), t('history_hidden'))),
        topic.status === 'ready' && h('div', { class: 'member-tools' },
          iconButton('at-sign', t('mention_name', { name: a.name }), () => { if (!wide()) togglePanel(false); composer?.mention(a); }),
          iconButton('user-minus', t('member_remove', { name: a.name }), async () => {
            if (await confirmDialog({ title: t('member_remove_title', { name: a.name }), text: t('member_remove_text'), action: t('remove'), name: 'user-minus' })) api('DELETE', `/topics/${topic.id}/members/${a.id}`).catch((e) => toast(e.message));
          })))));
  }
  function paintFiles() {
    const all = messages.flatMap((m) => m.attachments).reverse();
    sections.files.meta(all.length ? String(all.length) : '');
    fileList.replaceChildren(...(all.length
      ? all.map((f) => h('button', { type: 'button', class: 'file-row', onclick: () => (['image', 'pdf', 'text'].includes(f.kind) ? openFile(topic.id, f) : ctx.onJump(messages.find((m) => m.attachments.includes(f)).id)) }, icon(fileIcon(f)), h('span', {}, f.name)))
      : [h('p', { class: 'hint-text' }, t('files_empty'))]));
  }

  // Preparation
  const prepList = h('ul', { class: 'prep-list' });
  const prepFoot = h('div', { class: 'prep-foot' });
  function paintPrep() {
    const infos = members.map((a) => [a, stageInfo(a)]);
    big.update({ people: members, states: Object.fromEntries(infos.map(([a, i]) => [a.id, i.stage])), text: `${infos.filter(([, i]) => i.stage === 'ready').length}/${members.length}` });
    prepList.replaceChildren(...infos.map(([a, info]) => h('li', { class: 'prep-item', dataset: { stage: info.stage } }, avatar(a), h('div', {}, h('b', {}, a.name), h('span', {}, labelOf(a))),
      h('div', { class: 'prep-stage' }, h('span', {}, info.text), h('small', {}, info.stage === 'ready' ? a.skills.map((s) => s.name).join(', ') : info.detail ?? '')), icon(info.icon))));
    prepFoot.replaceChildren(...(topic.status === 'failed'
      ? [h('p', {}, icon('triangle-alert'), errorText(topic.error)), h('button', { type: 'button', class: 'btn btn-strong', onclick: () => api('POST', `/topics/${topic.id}/prepare`).catch((e) => toast(e.message)) }, icon('rotate-ccw'), t('retry'))]
      : [h('p', {}, t('prep_hint'))]));
  }

  // Conversation
  const typingRows = new Map();
  const approvalRows = new Map();
  const lessonRows = new Map();
  function paintTail() {
    const last = messages.at(-1);
    const now = speakers();
    // Rows are kept between updates, so the dots of one member do not restart when another one finishes.
    for (const id of typingRows.keys()) if (!now.some(([a]) => a.id === id)) typingRows.delete(id);
    for (const [a, activity, info] of now) {
      // A command that waits for an answer is shown in full right below.
      const detail = activity === 'approval' ? null : info;
      if (!typingRows.has(a.id)) {
        typingRows.set(a.id, h('div', { class: 'typing' }, avatar(a),
          h('div', { class: 'typing-bubble' }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')), h('span', { class: 'typing-text' }))));
      }
      const label = typingRows.get(a.id).querySelector('.typing-text');
      const text = `${a.name} ${t(`doing.${activity}`)}`;
      if (label.textContent !== text + (detail ?? '')) label.replaceChildren(icon(ACTIVITY[activity]), h('span', {}, text), ...(detail ? [h('code', {}, detail)] : []));
    }
    for (const id of approvalRows.keys()) if (!live.approvals.some((x) => x.id === id)) approvalRows.delete(id);
    for (const x of live.approvals) if (!approvalRows.has(x.id)) approvalRows.set(x.id, approvalCard(topic.id, x));
    const asked = topic.lessonRequests ?? [];
    for (const id of lessonRows.keys()) if (!asked.some((x) => x.id === id)) lessonRows.delete(id);
    for (const x of asked) if (!lessonRows.has(x.id)) lessonRows.set(x.id, lessonRequestCard(topic.id, x));
    const rows = [...now.map(([a]) => typingRows.get(a.id)), ...approvalRows.values(), ...lessonRows.values()];
    for (const child of [...tail.children]) if (!rows.includes(child)) child.remove();
    rows.forEach((row, i) => { if (tail.children[i] !== row) tail.insertBefore(row, tail.children[i] ?? null); });
    if (!members.length) {
      // Without this a message would simply stay unanswered.
      tail.append(h('div', { class: messages.length ? 'nobody' : 'first' }, icon('armchair'), messages.length ? h('span', {}, t('nobody_here')) : h('h2', {}, t('nobody_here')),
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => addMemberDialog({ topic }) }, icon('user-plus'), t('member_add'))));
    } else if (!messages.length && !live.running) {
      tail.append(h('div', { class: 'first' }, icon('hand'), h('h2', {}, t('first_title')), h('p', {}, t('first_text')),
        h('div', { class: 'first-people' }, members.map((a) => h('button', { type: 'button', class: 'btn', onclick: () => composer.mention(a) }, avatar(a), a.name))),
        h('div', { class: 'first-tools' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => goalDialog(topic) }, icon('target'), t('goal_set')),
          !topic.workspace && h('button', { type: 'button', class: 'btn btn-small', onclick: () => connectFolder(topic) }, icon('folder-plus'), t('folder_connect')))));
    } else if (!live.running && members.length && (last.author !== 'system' || (last.note.key === 'turn_failed' && !last.retry))) {
      const status = topic.goal?.status;
      tail.append(['paused', 'waiting'].includes(status)
        ? h('button', { type: 'button', class: 'btn btn-small resume', onclick: () => goalAction(topic, 'resume') }, icon(status === 'paused' ? 'play' : 'fast-forward'), t(status === 'paused' ? 'goal_resume' : 'goal_without'))
        : h('button', { type: 'button', class: 'btn btn-small resume', onclick: resume }, icon('fast-forward'), t('resume')));
    }
    if (follow) toBottom(true);
  }
  const paintFeed = () => feed.replaceChildren(...messages.map((m, i) => messageNode(m, messages[i - 1], ctx)));

  function mount() {
    if (topic.status === 'ready') {
      composer = createComposer({ getTopic: () => topic, onSent: () => toBottom(true) });
      composer.setRunning(live.running);
      paintFeed();
      scroller.replaceChildren(h('div', { class: 'feed-inner' }, feed, tail));
      body.replaceChildren(goalBar.el, scroller, jump, composer.el);
      paintGoal();
      paintTail();
      requestAnimationFrame(() => toBottom(false));
    } else {
      composer = null;
      body.replaceChildren(h('div', { class: 'prep' }, big.el, prepList, prepFoot));
      paintPrep();
    }
    el.dataset.status = topic.status;
  }

  // Drag and drop
  let depth = 0;
  const hasFiles = (e) => composer && [...(e.dataTransfer?.types ?? [])].includes('Files');
  el.addEventListener('dragenter', (e) => { if (hasFiles(e)) { e.preventDefault(); depth++; el.classList.add('dropping'); } });
  el.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  el.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; el.classList.remove('dropping'); } });
  el.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    el.classList.remove('dropping');
    composer.add(e.dataTransfer.files);
  });

  mount();
  paintHeader();
  paintMembers();
  paintFiles();
  paintFolder();
  paintUsage();
  paintSettings();

  return {
    el,
    destroy() {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('paste', onPaste);
      watcher.disconnect();
    },
    onEvent(event) {
      if (event.type === 'agent' || event.type === 'step') {
        const before = new Map(members.map((a) => [a.id, `${a.name} ${labelOf(a)}`]));
        const id = event.agent?.id ?? event.agentId;
        members = membersOf(topic);
        if (!before.has(id)) return;
        if (topic.status !== 'ready') paintPrep();
        if (event.type === 'agent') {
          paintHeader();
          paintMembers();
          // Name and specialty are part of every message head, so a change redraws the conversation.
          if (topic.status === 'ready' && before.get(id) !== `${event.agent.name} ${labelOf(event.agent)}`) paintFeed();
        }
        return;
      }
      if (event.topicId !== topic.id) return;
      if (event.type === 'topic') {
        const changed = event.topic.status !== topic.status;
        topic = event.topic;
        members = membersOf(topic);
        if (changed) mount();
        else if (topic.status !== 'ready') paintPrep();
        else { paintGoal(); paintTail(); }
        paintHeader();
        paintMembers();
        paintFolder();
        paintUsage();
        paintSettings();
      } else if (event.type === 'reset') {
        topic = event.topic;
        members = membersOf(topic);
        messages.length = 0;
        unseen = 0;
        follow = true;
        mount();
        paintHeader();
        paintMembers();
        paintFiles();
        paintCount();
      } else if (event.type === 'rewind') {
        topic = event.topic;
        const at = messages.findIndex((m) => m.id >= event.from);
        if (at >= 0) messages.splice(at);
        paintFeed();
        paintFiles();
        paintCount();
        paintGoal();
        paintHeader();
        paintTail();
      } else if (event.type === 'message') {
        if (byId(event.message.id)) return;
        const node = messageNode(event.message, messages.at(-1), ctx);
        node.classList.add('arriving');
        messages.push(event.message);
        feed.append(node);
        table.point(event.message.author, event.message.to.includes('all') ? members.map((a) => a.id) : event.message.to);
        if (event.message.attachments.length) paintFiles();
        if (event.message.author !== 'system') paintCount();
        paintTail();
        if (follow || event.message.author === boss.id) toBottom(true);
        else { unseen++; paintJump(); }
      } else if (event.type === 'update') {
        const index = messages.findIndex((m) => m.id === event.message.id);
        if (index < 0) return;
        messages[index] = event.message;
        feed.querySelector(`[data-id="${event.message.id}"]`)?.replaceWith(messageNode(event.message, messages[index - 1], ctx));
      } else if (event.type === 'typing') {
        live.typing = event.typing;
        paintHeader();
        paintTail();
      } else if (event.type === 'steer') {
        live.steering = event.steering;
        paintGoal();
        paintHeader();
      } else if (event.type === 'work') {
        Object.assign(live, { approvals: event.approvals, processes: event.processes });
        paintFolder();
        if (topic.status === 'ready') paintTail();
      } else if (event.type === 'run') {
        live.running = event.running;
        composer?.setRunning(event.running);
        paintHeader();
        if (topic.status === 'ready') paintTail();
      }
    },
  };
}
