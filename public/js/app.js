// Council: start-up, sidebar, navigation and live events.
// Author: Vugar Safarzada
import { h, icon, avatar, refreshAvatars, segmented, shortWhen, toast, promptDialog, storage } from './dom.js';
import { api } from './api.js';
import { t, setLang, currentLang } from './i18n.js';
import { state, putAgent, agentById, activeAgents, membersOf } from './state.js';
import { createTable } from './table.js';
import { createView } from './create.js';
import { chatView } from './chat.js';
import { agentsView, agentView } from './agents.js';
import { setSpecialties } from './specialties.js';
import { AUTHOR, LANGS, SPECIALTIES } from '/shared/catalog.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const main = $('main');
const { topics } = state;
const activity = new Map();
const seen = storage.get('council.seen', {});
let view = null;
let openId = null;
let loading = null;

// Sidebar
const search = h('input', { type: 'search', autocomplete: 'off', oninput: () => paintTopics() });
function paintShell() {
  $('new-topic').replaceChildren(icon('message-square-plus'), t('topic_new'));
  $('side-topics').setAttribute('aria-label', t('topics'));
  search.placeholder = t('topic_search');
  search.setAttribute('aria-label', t('topic_search'));
  if (!search.isConnected) $('search-box').replaceChildren(icon('search'), search);
  $('theme').replaceChildren(segmented(t('theme'), [
    { id: 'light', icon: 'sun', label: t('theme_light'), iconOnly: true }, { id: 'system', icon: 'monitor', label: t('theme_system'), iconOnly: true }, { id: 'dark', icon: 'moon', label: t('theme_dark'), iconOnly: true },
  ], window.councilTheme.get(), (value) => window.councilTheme.set(value)));
  $('lang').replaceChildren(segmented(t('language'), LANGS.map((l) => ({ id: l.id, label: l.label, title: l.label, short: l.id.toUpperCase() })), currentLang(), (lang) => api('PATCH', '/settings', { lang }).catch((e) => toast(e.message))));
  const ready = Object.entries({ claude: 'Claude', codex: 'Codex' }).filter(([id]) => state.engines[id].ok).map(([, name]) => name);
  $('side-foot').replaceChildren(h('button', { type: 'button', class: 'me', title: t('my_name_change'), onclick: askName }, avatar(state.boss), h('span', { class: 'me-text' }, h('b', {}, state.boss.fullName), h('span', {}, ready.length ? t('connected', { name: ready.join(', ') }) : t('no_engine')))), icon(ready.length ? 'check' : 'wifi-off'));
  paintAgentsLink();
}

/** Agents address the boss by name, so a new installation asks for it once. */
async function askName() {
  const known = state.named ? state.boss.fullName : '';
  const name = await promptDialog({ title: t('my_name'), hint: t('my_name_hint'), value: known, action: t('save'), maxlength: 60 });
  if (!name || name === known) return;
  try {
    await api('PATCH', '/settings', { name });
  } catch (error) {
    toast(error.message);
    askName();
  }
}

function paintAgentsLink() {
  const agents = activeAgents();
  const link = $('agents-link');
  link.replaceChildren(icon('contact'), h('span', {}, t('agents')), h('span', { class: 'mini-stack' }, agents.slice(-3).map((a) => avatar(a))), h('span', { class: 'count' }, String(agents.length)));
  if (/^#\/(agents|a\/)/.test(location.hash)) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
}

function markSeen(id) {
  const count = topics.get(id)?.count;
  if (count === undefined || document.hidden) return;
  seen[id] = count;
  storage.set('council.seen', seen);
}

function preview(topic) {
  const typing = activity.get(topic.id)?.typing ?? [];
  const speakers = membersOf(topic).filter((a) => typing.some((x) => x.agentId === a.id));
  if (topic.status === 'preparing') return [icon('loader-circle', 'spin'), t('preparing')];
  if (topic.status === 'failed') return [icon('triangle-alert'), t('prep_failed')];
  if (state.waiting.has(topic.id)) return [icon('shield-question-mark'), t('approval_waits')];
  if (speakers.length) return [h('span', { class: 'dots' }, h('i'), h('i'), h('i')), speakers.length > 1 ? t('answering_many', { n: speakers.length }) : t('answering', { name: speakers[0].name })];
  if (topic.goal === 'waiting') return [icon('circle-question-mark'), t('goal_waits')];
  if (!topic.last) return [icon('sparkles'), t('not_started')];
  const who = topic.last.author === state.boss.id ? t('you') : agentById(topic.last.author).name;
  return [`${who}: ${topic.last.text.replace(/[*`>]/g, '').replace(/\s+/g, ' ') || t(topic.last.work ? 'did_work' : 'sent_file')}`];
}

function paintTopics() {
  if (!state.boss) return;
  const term = search.value.trim().toLocaleLowerCase('az');
  const list = [...topics.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter((x) => `${x.title} ${membersOf(x).map((a) => a.name).join(' ')}`.toLocaleLowerCase('az').includes(term));
  $('side-topics').replaceChildren(...(list.length ? list.map((x) => {
    const unread = x.id === openId ? 0 : Math.max(0, x.count - (seen[x.id] ?? 0));
    const faces = membersOf(x).slice(0, 3);
    return h('a', { class: 'topic', href: `#/t/${x.id}`, 'aria-current': x.id === openId ? 'page' : null },
      h('span', { class: 'topic-faces', dataset: { count: faces.length } }, faces.map((a) => avatar(a))),
      h('span', { class: 'topic-text' },
        h('span', { class: 'topic-top' }, h('b', {}, x.title), x.goal && h('span', { class: 'topic-goal', dataset: { status: x.goal }, title: t('goal') }, icon(x.goal === 'done' ? 'check' : 'target')), h('time', {}, shortWhen(x.updatedAt))),
        h('span', { class: 'topic-last' }, h('span', { class: 'topic-preview' }, preview(x)), unread > 0 && h('span', { class: 'unread', 'aria-label': t('unread', { n: unread }) }, String(unread)))));
  }) : [h('p', { class: 'hint' }, t(term ? 'topic_search_none' : 'topics_none'))]));
}

// Views
function homeView() {
  const table = createTable(state.boss);
  const mine = activeAgents().filter((a) => a.avatar).slice(-6);
  const cast = mine.length >= 3 ? mine : ['product', 'uiux', 'backend', 'marketing', 'finance', 'law'].map((id, tone) => ({ id, tone, name: t(`cast.${id}`), icon: SPECIALTIES.find((s) => s.id === id).icon }));
  const timers = cast.map((_, i) => setTimeout(() => table.update({ people: cast.slice(0, i + 1) }), 120 * i));
  const el = h('section', { class: 'home' }, table.el, h('h1', {}, t('home_title')), h('p', {}, t('home_text')),
    h('div', { class: 'home-actions' },
      h('a', { class: 'btn btn-strong btn-big', href: '#/new' }, icon('message-square-plus'), t('topic_new')),
      h('a', { class: 'btn btn-big', href: '#/agents' }, icon('contact'), t('agents'))),
    h('a', { class: 'made-by', href: 'https://github.com/vugarsafarzada/council', target: '_blank', rel: 'noopener noreferrer' }, t('made_by', { name: AUTHOR })));
  return { el, destroy: () => timers.forEach(clearTimeout) };
}

function show(next, name) {
  view?.destroy?.();
  view = next;
  app.dataset.view = name;
  main.replaceChildren(next.el);
  if (name !== 'chat' && name !== 'agent') document.title = 'Council';
}

async function route() {
  const [, kind, id] = location.hash.match(/^#\/(t|a)\/([\w-]+)$/) ?? [];
  openId = kind === 't' ? id : null;
  loading = null;
  paintTopics();
  paintAgentsLink();
  if (location.hash === '#/new') return show(createView({ onCreated: (topic) => { location.hash = `#/t/${topic.id}`; } }), 'new');
  if (location.hash === '#/agents') return show(agentsView(), 'agents');
  if (kind === 'a') {
    if (state.agents.get(id) && !state.agents.get(id).deleted) return show(agentView(id), 'agent');
    location.hash = '#/agents';
    return;
  }
  if (kind === 't') return openTopic(id);
  show(homeView(), 'home');
}

/** Events that arrive while a topic is loading are kept and replayed, so nothing gets lost. */
async function openTopic(id) {
  const job = { id, events: [] };
  loading = job;
  try {
    const data = await api('GET', `/topics/${id}`);
    if (loading !== job) return;
    loading = null;
    show(chatView(data), 'chat');
    job.events.forEach((e) => view.onEvent(e));
    markSeen(id);
    paintTopics();
  } catch (error) {
    if (loading !== job) return;
    loading = null;
    toast(error.message);
    if (!topics.has(id)) location.hash = '#/';
  }
}

async function loadState() {
  const data = await api('GET', '/state');
  setLang(data.settings.lang);
  Object.assign(state, { boss: data.boss, named: data.named, fresh: data.fresh, engines: data.engines, skills: data.skills, sandbox: data.sandbox, waiting: new Set(data.waiting) });
  setSpecialties(data.specialties);
  state.agents.clear();
  data.agents.forEach((a) => state.agents.set(a.id, a));
  topics.clear();
  data.topics.forEach((x) => topics.set(x.id, x));
  paintShell();
}

function onEvent(event) {
  if (!state.boss) return;
  const id = event.topicId;
  if (event.type === 'settings') {
    const renamed = event.boss.fullName !== state.boss.fullName;
    Object.assign(state.boss, event.boss);
    state.named = Boolean(event.settings.name) || state.named;
    if (event.settings.lang === currentLang() && !renamed) return;
    setLang(event.settings.lang);
    paintShell();
    route();
    return;
  }
  if (event.type === 'agent') {
    putAgent(event.agent);
    refreshAvatars(event.agent);
    paintAgentsLink();
  }
  if (event.type === 'lessons') {
    view?.onEvent?.(event);
    return;
  }
  if (event.type === 'specialties') {
    setSpecialties(event.specialties);
    return;
  }
  if (event.type === 'skills') {
    state.skills = event.skills;
    return;
  }
  if (event.type === 'step') {
    const agent = state.agents.get(event.agentId);
    if (agent) agent.step = { stage: event.stage, detail: event.detail };
  }
  if (event.summary) {
    const before = topics.get(id)?.goal;
    topics.set(id, event.summary);
    const { goal, title } = event.summary;
    if (id !== openId && before && before !== goal && ['waiting', 'done'].includes(goal)) toast(t(goal === 'done' ? 'goal_toast_done' : 'goal_toast_waits', { name: title }), 'target');
  }
  if (event.type === 'typing' || event.type === 'run') activity.set(id, { ...activity.get(id), ...(event.type === 'typing' ? { typing: event.typing } : { running: event.running }) });
  if (event.type === 'work') {
    const isNew = event.approvals.length && !state.waiting.has(id);
    state.waiting[event.approvals.length ? 'add' : 'delete'](id);
    if (isNew && id !== openId) toast(t('approval_toast', { name: topics.get(id)?.title ?? '' }), 'shield-question-mark');
  }
  if (event.type === 'rewind' && seen[id] > event.summary.count) {
    seen[id] = event.summary.count;
    storage.set('council.seen', seen);
  }
  if (event.type === 'reset') {
    seen[id] = 0;
    storage.set('council.seen', seen);
  }
  if (event.type === 'deleted') {
    topics.delete(id);
    state.waiting.delete(id);
    delete seen[id];
    if (id === openId) { toast(t('topic_deleted'), 'trash-2'); location.hash = '#/'; }
  }
  if (loading && (!id || loading.id === id)) loading.events.push(event);
  else view?.onEvent?.(event);
  if (event.type === 'message' && id === openId && !loading) markSeen(id);
  if (event.type !== 'step' && event.type !== 'update') paintTopics();
}

function connect() {
  const source = new EventSource('/api/events');
  const { promise, resolve } = Promise.withResolvers();
  let opened = false;
  let lost = false;
  source.onmessage = (e) => onEvent(JSON.parse(e.data));
  source.onopen = async () => {
    if (opened && lost) {
      lost = false;
      try {
        await loadState();
        activity.clear();
        paintTopics();
        // Only an open chat is reloaded. Forms that are being filled in must survive a reconnect.
        if (openId) await openTopic(openId);
        toast(t('reconnected'), 'check');
      } catch { /* the next reconnect tries again */ }
    }
    opened = true;
    resolve();
  };
  source.onerror = () => {
    resolve();
    if (opened && !lost) { lost = true; toast(t('disconnected'), 'wifi-off'); }
  };
  return promise;
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && openId) { markSeen(openId); paintTopics(); } });
window.addEventListener('hashchange', route);

try {
  await connect();
  await loadState();
  if (state.fresh) {
    const own = navigator.languages.map((l) => l.slice(0, 2)).find((l) => LANGS.some((x) => x.id === l)) ?? 'en';
    setLang(own);
    paintShell();
    api('PATCH', '/settings', { lang: own }).catch(() => {});
  }
  await route();
  if (!state.named) askName();
} catch (error) {
  console.error(error);
  main.replaceChildren(h('section', { class: 'home' }, h('span', { class: 'dialog-icon' }, icon('wifi-off')), h('h1', {}, t('start_failed')), h('p', {}, error.message),
    h('button', { type: 'button', class: 'btn btn-strong btn-big', onclick: () => location.reload() }, icon('rotate-ccw'), t('retry'))));
}
