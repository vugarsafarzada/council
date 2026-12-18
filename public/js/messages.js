// Council: draws chat messages, attachments and reactions.
// Author: Vugar Safarzada
import { h, icon, iconButton, avatar, clock, dayLabel, openDialog, toast } from './dom.js';
import { fileUrl } from './api.js';
import { t, tr, errorText } from './i18n.js';
import { state, agentById, labelOf } from './state.js';
import { workNode } from './folder.js';
import { renderMarkdown, escapeHtml } from '/shared/markdown.js';
import { findMentions, findTopicRefs, findMessageRefs, formatBytes } from '/shared/text.js';
import { REACTIONS, shortTokens } from '/shared/catalog.js';

const KIND_ICON = { image: 'image', pdf: 'file-text', audio: 'music', video: 'film', text: 'file-code', file: 'file' };
const NOTE_ICON = { joined: 'user-plus', joined_history: 'user-plus', joined_fresh: 'user-plus', left: 'user-minus', history_opened: 'history', folder_read: 'folder-open', folder_write: 'folder-open', folder_full: 'folder-open', folder_off: 'folder-x', goal_limit: 'target', goal_stuck: 'target', goal_nobody: 'target', learned: 'graduation-cap', learned_all: 'graduation-cap' };
export const fileIcon = (file) => KIND_ICON[file.kind] ?? 'file';

const duration = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

/** Markdown is shown the way it is meant to be read. The plain text is one click away. */
function markdownView(url, swap) {
  const body = h('div', { class: 'viewer-body viewer-doc', tabindex: '0' }, h('p', { class: 'doc-wait' }, icon('loader-circle', 'spin')));
  let source = null;
  let plain = false;
  const paint = () => body.replaceChildren(plain ? h('pre', { class: 'doc-source' }, source) : h('article', { class: 'doc md', html: renderMarkdown(source) }));
  fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status)))).then((text) => { source = text; paint(); }, () => body.replaceChildren(h('p', { class: 'doc-wait' }, t('err.not_found'))));
  const toggle = iconButton('code', t('doc_source'), () => {
    if (source === null) return;
    plain = !plain;
    toggle.replaceChildren(icon(plain ? 'book-open' : 'code'));
    toggle.setAttribute('aria-label', t(plain ? 'doc_preview' : 'doc_source'));
    toggle.title = t(plain ? 'doc_preview' : 'doc_source');
    toggle.setAttribute('aria-pressed', String(plain));
    paint();
    body.scrollTop = 0;
  });
  swap(toggle);
  return body;
}

export function openFile(topicId, file) {
  const url = fileUrl(topicId, file);
  const tools = h('span', { class: 'viewer-tools' });
  const bar = h('header', { class: 'viewer-bar' }, icon(fileIcon(file)), h('b', {}, file.name), tools,
    h('a', { class: 'icon-btn', href: fileUrl(topicId, file, { download: true }), 'aria-label': t('download'), title: t('download') }, icon('download')),
    h('a', { class: 'icon-btn', href: url, target: '_blank', rel: 'noopener', 'aria-label': t('open_tab'), title: t('open_tab') }, icon('external-link')),
    iconButton('x', t('close'), () => dialog.close()));
  const markdown = /\.(md|markdown)$/i.test(file.file);
  const body = markdown ? markdownView(url, (button) => tools.append(button))
    : h('div', { class: 'viewer-body', onclick: (e) => { if (e.target === e.currentTarget) dialog.close(); } }, file.kind === 'image' ? h('img', { src: url, alt: file.name }) : h('iframe', { src: url, title: file.name }));
  const dialog = openDialog([bar, body], { cls: 'viewer', label: file.name });
}

function audioPlayer(url, file) {
  const audio = h('audio', { src: url, preload: 'metadata' });
  const button = h('button', { type: 'button', class: 'play', 'aria-label': t('play') }, icon('play'));
  const seek = h('input', { type: 'range', min: '0', max: '1000', value: '0', 'aria-label': t('seek') });
  const time = h('span', { class: 'audio-time' }, '0:00');
  const paint = () => {
    const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
    seek.value = String(Math.round(ratio * 1000));
    seek.style.setProperty('--fill', `${ratio * 100}%`);
    time.textContent = duration(audio.currentTime || audio.duration);
    button.replaceChildren(icon(audio.paused ? 'play' : 'pause'));
    button.setAttribute('aria-label', audio.paused ? t('play') : t('pause'));
  };
  button.addEventListener('click', () => (audio.paused ? audio.play().catch(() => toast(t('err.audio'))) : audio.pause()));
  seek.addEventListener('input', () => { if (audio.duration) audio.currentTime = (seek.value / 1000) * audio.duration; });
  ['loadedmetadata', 'timeupdate', 'play', 'pause', 'ended'].forEach((e) => audio.addEventListener(e, paint));
  return h('div', { class: 'audio' }, button, h('div', { class: 'audio-main' }, h('span', { class: 'file-name' }, file.name), h('div', { class: 'audio-row' }, seek, time)), audio);
}

function attachment(topicId, file) {
  const url = fileUrl(topicId, file);
  if (file.kind === 'image') {
    const img = h('img', { src: url, alt: file.name, loading: 'lazy' });
    const button = h('button', { type: 'button', class: 'att-image', 'aria-label': t('zoom', { name: file.name }), onclick: () => openFile(topicId, file) }, img, h('span', { class: 'att-zoom' }, icon('zoom-in')));
    img.addEventListener('error', () => button.replaceWith(fileCard(topicId, file)));
    return button;
  }
  if (file.kind === 'video') return h('video', { class: 'att-video', src: url, controls: true, preload: 'metadata', playsinline: true });
  if (file.kind === 'audio') return audioPlayer(url, file);
  return fileCard(topicId, file);
}

export function fileCard(topicId, file) {
  const viewable = file.kind === 'pdf' || file.kind === 'text' || file.kind === 'image';
  return h('div', { class: 'file-card' },
    h('button', { type: 'button', class: 'file-open', onclick: () => (viewable ? openFile(topicId, file) : location.assign(fileUrl(topicId, file, { download: true }))) },
      h('span', { class: 'file-icon' }, icon(fileIcon(file))),
      h('span', { class: 'file-text' }, h('span', { class: 'file-name' }, file.name), h('small', {}, `${t(`kind.${file.kind}`)}, ${formatBytes(file.size)}`))),
    h('a', { class: 'icon-btn', href: fileUrl(topicId, file, { download: true }), 'aria-label': t('download_name', { name: file.name }), title: t('download') }, icon('download')));
}

function noteNode(message, ctx) {
  const { key, params } = message.note;
  const text = params.code ? `${t(`note.${key}`, params)} ${errorText({ code: params.code, params })}` : t(`note.${key}`, params);
  if (key === 'goal_done') return h('div', { class: 'goal-reached' }, h('span', { class: 'goal-icon' }, icon('target')), h('div', {}, h('b', {}, t('note.goal_done')), params.text && h('p', {}, params.text)));
  if (NOTE_ICON[key]) return h('div', { class: 'info-msg' }, icon(NOTE_ICON[key]), h('span', {}, text));
  return h('div', { class: 'system-msg' }, icon('triangle-alert'), h('span', {}, text),
    message.retry && h('button', { type: 'button', class: 'btn btn-small', onclick: ctx.onRetry }, icon('rotate-ccw'), t('retry')));
}

/** One line that is enough to recognise a message. */
const brief = (m) => m.text.replace(/[*`#>]/g, '').replace(/\s+/g, ' ').slice(0, 140) || m.attachments[0]?.name || t(m.work ? 'did_work' : 'message');

/** `ctx` gives access to the topic: { topic, boss, refs(), find(id), onReply, onReact, onRetry, onJump, onRewind }. */
export function messageNode(message, previous, ctx) {
  const { topic, boss } = ctx;
  // A name can be used again after its agent was deleted, and then it means the new one.
  const people = [boss, ...[...state.agents.values()].sort((a, b) => Boolean(a.deleted) - Boolean(b.deleted))];
  const person = message.author === 'system' ? null : agentById(message.author);
  const newDay = !previous || dayLabel(previous.at) !== dayLabel(message.at);
  const day = newDay ? h('div', { class: 'day' }, h('span', {}, dayLabel(message.at))) : null;
  if (!person) return h('div', { class: 'msg-wrap', dataset: { id: message.id } }, day, noteNode(message, ctx));

  const mine = message.author === boss.id;
  const grouped = !newDay && previous?.author === message.author && new Date(message.at) - new Date(previous.at) < 5 * 60_000 && !message.replyTo;
  const decorate = (text) => {
    let html = '';
    let at = 0;
    const marks = [...findMentions(text, people).map((m) => ({ ...m, kind: 'person' })), ...findTopicRefs(text, [...message.refs.map((r) => ({ id: r.topicId, title: r.title })), ...ctx.refs()]).map((m) => ({ ...m, kind: 'topic' })),
      ...findMessageRefs(text, (id) => id < message.id && ctx.find(id)?.author !== 'system' && ctx.find(id)).map((m) => ({ ...m, kind: 'message' }))].sort((x, y) => x.start - y.start);
    for (const m of marks) {
      if (m.start < at) continue;
      const label = escapeHtml(text.slice(m.start, m.end));
      html += escapeHtml(text.slice(at, m.start));
      if (m.kind === 'message') html += `<button type="button" class="mention message-ref" data-jump="${m.id}">${label}</button>`;
      else if (m.kind === 'topic') html += state.topics.has(m.id) ? `<a class="mention topic-ref" href="#/t/${m.id}">${label}</a>` : `<span class="mention">${label}</span>`;
      else if (state.agents.has(m.id) && !state.agents.get(m.id).deleted) html += `<a class="mention" href="#/a/${m.id}">${label}</a>`;
      else html += `<span class="mention${m.id === boss.id ? ' mention-me' : ''}">${label}</span>`;
      at = m.end;
    }
    return html + escapeHtml(text.slice(at));
  };
  const link = (props, ...children) => (person.deleted ? h('span', props, ...children) : h('a', { ...props, href: `#/a/${person.id}` }, ...children));

  const quoted = message.replyTo ? ctx.find(message.replyTo) : null;
  const media = message.attachments.filter((f) => f.kind === 'image' || f.kind === 'video');
  const others = message.attachments.filter((f) => !media.includes(f));
  const bubble = h('div', { class: 'bubble' },
    message.goal && h('span', { class: 'goal-tag' }, icon('target'), t('goal')),
    quoted && h('button', { type: 'button', class: 'quote', onclick: () => ctx.onJump(quoted.id) },
      h('b', {}, icon('reply'), agentById(quoted.author).name),
      h('span', {}, brief(quoted))),
    media.length > 0 && h('div', { class: 'att-grid', dataset: { count: Math.min(media.length, 4) } }, media.map((f) => attachment(topic.id, f))),
    others.map((f) => attachment(topic.id, f)),
    message.text && h('div', { class: 'md', html: renderMarkdown(message.text, decorate) }),
    message.work && workNode(topic.id, message.work));

  const picker = h('div', { class: 'picker', role: 'group', 'aria-label': t('reaction') }, REACTIONS.map((r) => iconButton(r.icon, tr(r.label), () => ctx.onReact(message.id, r.id))));
  const tools = h('div', { class: 'msg-tools' }, picker,
    mine && ctx.onRewind && iconButton('rewind', t('rewind'), () => ctx.onRewind(message)),
    iconButton('reply', t('reply'), () => ctx.onReply(message)),
    message.text && iconButton('copy', t('copy'), async (e) => {
      const button = e.currentTarget;
      try {
        await navigator.clipboard.writeText(message.text);
        button.replaceChildren(icon('check'));
        setTimeout(() => button.replaceChildren(icon('copy')), 1400);
      } catch { toast(t('err.copy')); }
    }));

  const reactions = Object.entries(message.reactions);
  const chips = reactions.length > 0 && h('div', { class: 'reactions' }, reactions.map(([id, who]) => {
    const r = REACTIONS.find((x) => x.id === id);
    const names = who.map((w) => agentById(w).name).join(', ');
    return h('button', { type: 'button', class: 'reaction', 'aria-pressed': String(who.includes(boss.id)), title: `${tr(r.label)}: ${names}`, 'aria-label': `${tr(r.label)}: ${names}`, onclick: () => ctx.onReact(message.id, id) },
      icon(r.icon), h('span', {}, names));
  }));

  const row = h('article', { class: `msg ${mine ? 'mine' : 'theirs'}${grouped ? ' grouped' : ''}`, 'aria-label': `${person.name}, ${clock(message.at)}` },
    !mine && (grouped ? h('span', { class: 'avatar-gap' }) : link({ class: 'msg-face', tabindex: '-1' }, avatar(person))),
    h('div', { class: 'msg-col' },
      !mine && !grouped && h('header', { class: 'msg-head' }, link({ class: 'msg-name' }, person.name), h('span', {}, labelOf(person))),
      h('div', { class: 'bubble-row' }, bubble, tools),
      // The time and the number stay in place, the spending shows on hover after them, so nothing leaves a gap.
      h('div', { class: 'msg-foot' }, chips, h('time', { datetime: message.at }, clock(message.at), mine && icon('check-check')),
        h('span', { class: 'msg-id', title: t('message_number') }, `#${message.id}`),
        message.usage && h('span', { class: 'msg-usage', title: t('usage_message', { input: message.usage.input.toLocaleString(), cached: message.usage.cached.toLocaleString(), output: message.usage.output.toLocaleString() }) }, icon('gauge'), shortTokens(message.usage.input + message.usage.output)))));
  for (const ref of bubble.querySelectorAll('[data-jump]')) {
    const target = ctx.find(Number(ref.dataset.jump));
    ref.title = `${agentById(target.author).name}: ${brief(target)}`;
    ref.addEventListener('click', () => ctx.onJump(target.id));
  }
  // On touch screens there is no hover, so a tap on the bubble shows the tools.
  bubble.addEventListener('click', (e) => {
    if (matchMedia('(hover: hover)').matches || e.target.closest('a, button, video, input, details')) return;
    const open = row.classList.contains('open');
    document.querySelectorAll('.msg.open').forEach((m) => m.classList.remove('open'));
    row.classList.toggle('open', !open);
  });
  return h('div', { class: 'msg-wrap', dataset: { id: message.id } }, day, row);
}
