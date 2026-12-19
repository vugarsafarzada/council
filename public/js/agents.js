// Council: the list of subagents and the page of one subagent.
// Author: Vugar Safarzada
import { h, icon, iconButton, avatar, toast, confirmDialog, openDialog, shortWhen } from './dom.js';
import { api, upload } from './api.js';
import { t, tr, errorText } from './i18n.js';
import { state, putAgent, activeAgents, topicsOf, labelOf, engineLabel } from './state.js';
import { enginePicker, temperPicker, newAgentDialog, addMemberDialog } from './pickers.js';
import { skillsDialog, skillIcon, skillUrl } from './skills.js';
import { shortTokens } from '/shared/catalog.js';
import { editSpecialtyDialog } from './specialties.js';
import { lessonsBlock } from './lessons.js';

const STAGE = { search: 'package-search', choose: 'sliders-horizontal', install: 'package-plus', write: 'wand-sparkles', reuse: 'layers' };
export const stageInfo = (agent) => {
  if (agent.status === 'ready') return { stage: 'ready', icon: 'check', text: t('stage.ready') };
  if (agent.status === 'failed') return { stage: 'failed', icon: 'triangle-alert', text: t('stage.failed') };
  const stage = agent.step?.stage;
  return stage ? { stage, icon: STAGE[stage], text: t(`stage.${stage}`), detail: stage === 'install' ? agent.step.detail : '' } : { stage: 'wait', icon: 'clock', text: t('stage.wait') };
};

export function agentsView() {
  const grid = h('div', { class: 'agent-grid' });
  function paint() {
    const agents = activeAgents();
    grid.replaceChildren(...agents.map((a) => h('a', { class: 'agent-card', href: `#/a/${a.id}` }, avatar(a),
      h('span', { class: 'agent-card-text' }, h('b', {}, a.name), h('span', {}, labelOf(a)),
        h('small', {}, a.status === 'ready' ? `${engineLabel(a)}, ${t('topics_n', { n: topicsOf(a.id).length })}` : stageInfo(a).text)))),
    h('button', { type: 'button', class: 'agent-card agent-card-new', onclick: newAgentDialog }, h('span', { class: 'avatar' }, icon('plus')), h('span', { class: 'agent-card-text' }, h('b', {}, t('agent_new')), h('span', {}, t('agent_new_hint')))));
  }
  paint();
  const general = lessonsBlock(null);
  return {
    el: h('section', { class: 'page' }, h('header', { class: 'bar' }, h('a', { class: 'icon-btn back', href: '#/', 'aria-label': t('back') }, icon('arrow-left')), h('h1', {}, t('agents'))), h('div', { class: 'page-scroll' }, h('div', { class: 'page-body' }, grid,
      h('section', { class: 'block lessons-general' }, h('h2', {}, icon('graduation-cap'), t('lessons_all'), general.count), h('p', { class: 'hint-text' }, t('lessons_all_hint')), general.el)))),
    destroy() {},
    onEvent(event) {
      if (['agent', 'step', 'topic', 'deleted'].includes(event.type)) paint();
      if (event.type === 'lessons' && event.agentId !== undefined && [null, '*'].includes(event.agentId)) general.refresh();
    },
  };
}

/** Cuts the middle square out of a photo and scales it, so avatars stay small files. */
async function squarePhoto(file) {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = h('canvas', { width: 512, height: 512 });
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 512, 512);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
}

function secretRows(list) {
  const el = h('div', { class: 'secrets' });
  const add = (item = { key: '', value: '' }) => {
    const row = h('div', { class: 'secret' });
    const key = h('input', { class: 'field', value: item.key, placeholder: t('mcp_key'), 'aria-label': t('mcp_key'), autocomplete: 'off', spellcheck: 'false' });
    const value = h('input', { class: 'field', type: 'password', placeholder: item.saved ? t('mcp_saved') : t('mcp_value'), 'aria-label': t('mcp_value'), autocomplete: 'new-password' });
    row.read = () => ({ key: key.value.trim(), ...(item.saved && !value.value && key.value.trim() === item.key ? { saved: true } : { value: value.value }) });
    row.append(key, value, iconButton('x', t('remove'), () => row.remove()));
    el.insertBefore(row, plus);
  };
  const plus = h('button', { type: 'button', class: 'btn btn-small', onclick: () => add() }, icon('plus'), t('mcp_add_value'));
  el.append(plus);
  list.forEach(add);
  el.read = () => [...el.querySelectorAll('.secret')].map((r) => r.read()).filter((r) => r.key);
  return el;
}

function mcpDialog(agent, server, onSaved) {
  const draft = server ?? { name: '', type: 'http', enabled: true };
  let { type } = draft;
  const name = h('input', { class: 'field', value: draft.name, maxlength: '32', placeholder: 'github', id: 'mcp-name', autocomplete: 'off', spellcheck: 'false' });
  const url = h('input', { class: 'field', value: draft.url ?? '', placeholder: 'https://example.com/mcp', id: 'mcp-url', autocomplete: 'off', spellcheck: 'false' });
  const command = h('input', { class: 'field mono', value: draft.commandLine ?? '', placeholder: 'npx -y @modelcontextprotocol/server-memory', id: 'mcp-command', autocomplete: 'off', spellcheck: 'false' });
  const headers = secretRows(draft.headers ?? []);
  const env = secretRows(draft.env ?? []);
  const http = h('div', {}, h('label', { class: 'field-name', for: 'mcp-url' }, t('mcp_url')), url, h('div', { class: 'field-name' }, t('mcp_headers')), headers);
  const stdio = h('div', {}, h('label', { class: 'field-name', for: 'mcp-command' }, t('mcp_command')), command, h('p', { class: 'hint-text' }, t('mcp_command_hint')), h('div', { class: 'field-name' }, t('mcp_env')), env);
  const show = () => { http.hidden = type !== 'http'; stdio.hidden = type !== 'stdio'; };
  show();
  const kind = (id, glyph, label, hint) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'mcp-type', value: id, checked: type === id, onchange: () => { type = id; show(); } }), icon(glyph), h('span', { class: 'choice-label' }, label), h('span', { class: 'choice-hint' }, hint));
  const submit = h('button', { class: 'btn btn-strong' }, icon('plug'), t('mcp_save'));
  const heading = t(server ? 'mcp_edit' : 'mcp_add');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    const body = { name: name.value, type, enabled: draft.enabled, ...(type === 'http' ? { url: url.value, headers: headers.read() } : { commandLine: command.value, env: env.read() }) };
    try {
      const saved = await api(server ? 'PUT' : 'POST', `/agents/${agent.id}/mcp${server ? `/${server.id}` : ''}`, body);
      dialog.close();
      onSaved(saved.server);
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } }, h('h2', {}, heading),
  h('div', { class: 'choices two' }, kind('http', 'globe', t('mcp_http'), t('mcp_http_hint')), kind('stdio', 'terminal', t('mcp_stdio'), t('mcp_stdio_hint'))),
  h('label', { class: 'field-name', for: 'mcp-name' }, t('name')), name, http, stdio,
  h('p', { class: 'warning' }, icon('shield-check'), t('mcp_warning', { name: agent.name })),
  h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), submit));
  const dialog = openDialog(form, { label: heading, cls: 'wide' });
}

/** A free name for a copy: "SFSE1" becomes "SFSE2", "Aysel" becomes "Aysel 2", always within 24 characters. */
function copyName(name) {
  const taken = new Set(activeAgents().map((a) => a.name.toLocaleLowerCase('az')));
  const [, stem, digits] = name.match(/^(.*?)(\d+)$/) ?? [null, `${name} `, '1'];
  for (let n = Number(digits) + 1; ; n++) {
    const candidate = `${stem.slice(0, 24 - String(n).length)}${n}`;
    if (!taken.has(candidate.toLocaleLowerCase('az'))) return candidate;
  }
}

/** Asks what comes along with the copy, then makes it and opens its page. */
async function duplicateDialog(agent) {
  const lessons = await api('GET', `/lessons?agent=${agent.id}`).then((r) => r.lessons.length, () => 0);
  const parts = [
    ['temper', 'brain', {}],
    ['engine', 'cpu', { engine: engineLabel(agent) }],
    ['skills', 'library', { n: agent.skills.length }],
    ['instructions', 'scroll-text', {}],
    ['mcp', 'plug', { n: agent.mcp.length }],
    ['avatar', 'image', {}],
    ['lessons', 'graduation-cap', { n: lessons }],
  ];
  const empty = { skills: !agent.skills.length, instructions: !agent.instructions?.trim(), mcp: !agent.mcp.length, avatar: !agent.avatar, lessons: !lessons };
  const boxes = new Map();
  const rows = parts.map(([key, glyph, params]) => {
    const box = h('input', { type: 'checkbox', checked: !empty[key], disabled: Boolean(empty[key]) });
    boxes.set(key, box);
    return h('label', { class: 'switch-row', dataset: { off: Boolean(empty[key]) } }, box, h('span', { class: 'switch' }),
      h('span', { class: 'switch-text' }, h('b', {}, icon(glyph), ' ', t(`dup.${key}`)), h('small', {}, t(`dup.${key}_hint`, params))));
  });
  const name = h('input', { class: 'field', value: copyName(agent.name), maxlength: '24', id: 'dup-name', autocomplete: 'off', 'aria-label': t('agent_duplicate_name') });
  const submit = h('button', { class: 'btn btn-strong' }, icon('copy'), t('agent_duplicate'));
  const title = t('agent_duplicate_title', { name: agent.name });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      const { agent: made } = await api('POST', `/agents/${agent.id}/duplicate`, { name: name.value, parts: [...boxes].filter(([, b]) => b.checked).map(([k]) => k) });
      putAgent(made);
      dialog.close();
      toast(t('agent_duplicated', { name: made.name }), 'check');
      location.hash = `#/a/${made.id}`;
    } catch (error) {
      toast(error.message);
      submit.disabled = false;
    }
  } }, h('span', { class: 'dialog-icon' }, icon('copy')), h('h2', {}, title), h('p', {}, t('agent_duplicate_text')),
  h('label', { class: 'field-name', for: 'dup-name' }, t('agent_duplicate_name')), name,
  h('div', { class: 'dup-parts' }, rows),
  h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('cancel')), submit));
  const dialog = openDialog(form, { label: title, cls: 'wide' });
  name.select();
}

export function agentView(id) {
  const now = () => state.agents.get(id);
  const testing = new Set();
  const failures = new Map();
  const status = h('p', { class: 'bar-status', role: 'status' });
  let calm = null;
  const said = (text) => { status.textContent = text; clearTimeout(calm); calm = setTimeout(() => { status.textContent = labelOf(now()); }, 1800); };
  async function save(patch) {
    try {
      const { agent: fresh } = await api('PATCH', `/agents/${id}`, patch);
      putAgent(fresh);
      said(t('saved'));
      return true;
    } catch (error) {
      toast(error.message);
      return false;
    }
  }
  const drafts = new Set();
  const pending = [];
  /**
   * Saves a text field shortly after typing stops, and at the latest when it loses focus or the page closes.
   * Text that is not saved yet is never overwritten by news from the server.
   */
  function autosave(field, key) {
    let timer = null;
    const stored = () => String(tr(now()?.[key]) ?? '');
    const commit = async () => {
      clearTimeout(timer);
      const { value } = field;
      if (!drafts.has(field)) return;
      const ok = value.trim() === stored() || await save({ [key]: value });
      if (field.value !== value) return;
      if (ok) {
        drafts.delete(field);
        // The server may have cleaned the text, so the field shows what was really saved.
        if (document.activeElement !== field) field.value = stored();
      }
      // A refused name goes back to the old one. Long text stays a draft, so the next blur tries again.
      else if (key !== 'instructions' && document.activeElement !== field) {
        drafts.delete(field);
        field.value = stored();
      }
    };
    field.addEventListener('input', () => {
      drafts.add(field);
      clearTimeout(timer);
      if (key === 'instructions') timer = setTimeout(commit, 900);
    });
    field.addEventListener('blur', commit);
    pending.push(commit);
    return field;
  }

  const agent = now();
  const heading = h('h1', {});
  const photo = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const [file] = photo.files;
    photo.value = '';
    if (!file) return;
    try { await upload(`/agents/${id}/photo`, await squarePhoto(file)).promise; said(t('saved')); } catch (error) { toast(error instanceof DOMException ? t('err.photo_type') : error.message); }
  } });
  const redraw = h('button', { type: 'button', class: 'btn btn-small', onclick: () => api('POST', `/agents/${id}/avatar`).catch((e) => toast(e.message)) }, icon('wand-sparkles'), t('avatar_redraw'));
  const face = avatar(agent, 'avatar-hero');
  const name = autosave(h('input', { class: 'hero-name', value: agent.name, maxlength: '24', 'aria-label': t('name'), autocomplete: 'off' }), 'name');
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
  const custom = agent.specialty === 'custom';
  const label = custom ? autosave(h('input', { class: 'hero-label', value: agent.label, maxlength: '60', 'aria-label': t('specialty') }), 'label') : h('p', { class: 'hero-label' });
  const paintLabel = (a) => {
    const own = state.specialties.some((s) => s.id === a.specialty && s.status !== 'preparing');
    label.replaceChildren(labelOf(a), ...(own ? [iconButton('pencil', t('specialty_edit'), () => editSpecialtyDialog(a.specialty))] : []));
  };
  const temper = temperPicker(agent, (value) => save(value));
  const instructions = autosave(h('textarea', { class: 'field', rows: '6', maxlength: '20000', placeholder: t('instructions_ph'), 'aria-label': t('instructions'), value: agent.instructions }), 'instructions');

  const prep = h('div', {});
  const skills = h('ul', { class: 'skill-list' });
  const servers = h('div', { class: 'mcp-list' });
  const chats = h('div', { class: 'chat-list' });
  const learned = lessonsBlock(id);
  const usageLine = h('p', { class: 'hint-text agent-usage' });
  const paintUsage = (a) => {
    const u = a.usage;
    usageLine.replaceChildren(icon('gauge'), u?.calls ? t('usage_agent', { tokens: shortTokens(u.input + u.output), calls: u.calls }) : t('usage_agent_none'));
  };

  async function test(serverId) {
    testing.add(serverId);
    failures.delete(serverId);
    paint();
    try { await api('POST', `/agents/${id}/mcp/${serverId}/test`); } catch (error) { failures.set(serverId, error.message); }
    testing.delete(serverId);
    paint();
  }
  const serverBody = (s, patch) => ({ ...s, ...patch });

  function paint() {
    const a = now();
    if (!a) return;
    heading.textContent = a.name;
    paintUsage(a);
    document.title = `${a.name} | Council`;
    if (!status.textContent) status.textContent = labelOf(a);
    if (!custom) paintLabel(a);
    for (const [field, value] of [[name, a.name], [instructions, a.instructions]]) if (!drafts.has(field) && document.activeElement !== field) field.value = value;
    redraw.disabled = a.drawing;
    redraw.lastChild.textContent = t(a.drawing ? 'avatar_drawing' : 'avatar_redraw');
    const info = stageInfo(a);
    prep.replaceChildren(...(a.status === 'ready' ? [] : [h('div', { class: 'prep-item', dataset: { stage: info.stage } }, icon(info.icon),
      h('div', {}, h('b', {}, info.text), h('span', {}, a.status === 'failed' ? errorText(a.error) : info.detail || t('prep_hint'))),
      a.status === 'failed' && h('button', { type: 'button', class: 'btn btn-small', onclick: () => api('POST', `/agents/${id}/prepare`).catch((e) => toast(e.message)) }, icon('rotate-ccw'), t('retry')))]));
    skills.replaceChildren(...a.skills.map((s) => h('li', {}, h('span', { class: 'pick-icon' }, icon(skillIcon(s))),
      h('div', {}, skillUrl(s) ? h('a', { href: skillUrl(s), target: '_blank', rel: 'noopener noreferrer' }, s.name) : h('b', {}, s.name), h('p', {}, s.description)),
      iconButton('x', t('remove_name', { name: s.name }), () => save({ skills: a.skills.filter((x) => x !== s).map((x) => x.slug) })))),
    ...(a.skills.length ? [] : [h('li', { class: 'empty' }, t('skills_empty'))]));
    servers.replaceChildren(...a.mcp.map((s) => h('div', { class: 'mcp', dataset: { on: s.enabled } },
      h('div', { class: 'mcp-head' }, h('span', { class: 'pick-icon' }, icon(s.type === 'http' ? 'globe' : 'terminal')),
        h('div', { class: 'mcp-text' }, h('b', {}, s.name), h('small', {}, s.url ?? s.commandLine)),
        h('label', { class: 'switch-only', title: t('mcp_enabled') }, h('input', { type: 'checkbox', checked: s.enabled, 'aria-label': t('mcp_enabled'), onchange: (e) => api('PUT', `/agents/${id}/mcp/${s.id}`, serverBody(s, { enabled: e.target.checked })).catch((x) => toast(x.message)) }), h('span', { class: 'switch' })),
        iconButton('pencil', t('mcp_edit'), () => mcpDialog(now(), s, test)),
        iconButton('trash-2', t('remove_name', { name: s.name }), async () => {
          if (await confirmDialog({ title: t('mcp_remove_title', { name: s.name }), text: t('mcp_remove_text', { name: a.name }), action: t('remove'), name: 'trash-2' })) api('DELETE', `/agents/${id}/mcp/${s.id}`).catch((x) => toast(x.message));
        })),
      testing.has(s.id) ? h('p', { class: 'mcp-state' }, icon('loader-circle', 'spin'), t('mcp_testing'))
        : failures.has(s.id) ? h('p', { class: 'mcp-state' }, icon('triangle-alert'), h('span', {}, failures.get(s.id)), h('button', { type: 'button', class: 'btn btn-small', onclick: () => test(s.id) }, icon('rotate-ccw'), t('retry')))
        : s.tools ? h('details', { class: 'mcp-tools' }, h('summary', {}, icon('plug-zap'), t('mcp_tools_n', { n: s.tools.length }), icon('chevron-down', 'chev')), h('ul', {}, s.tools.map((x) => h('li', {}, h('b', {}, x.name), x.description && h('span', {}, x.description)))))
        : h('p', { class: 'mcp-state' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => test(s.id) }, icon('plug-zap'), t('mcp_test'))))),
    ...(a.mcp.length ? [] : [h('p', { class: 'empty' }, t('mcp_empty'))]));
    const topics = topicsOf(id);
    chats.replaceChildren(...topics.map((x) => {
      const member = x.members.find((m) => m.agentId === id);
      return h('a', { class: 'chat-row', href: `#/t/${x.id}` }, icon('hash'), h('span', {}, h('b', {}, x.title), h('small', {}, member.since ? t('history_hidden') : t('history_full'))), h('time', {}, shortWhen(x.updatedAt)));
    }), ...(topics.length ? [] : [h('p', { class: 'empty' }, t('agent_no_topics'))]));
  }
  paint();

  const section = (glyph, title, ...content) => h('section', { class: 'block' }, h('h2', {}, icon(glyph), title), ...content);
  const el = h('section', { class: 'page' },
    h('header', { class: 'bar' }, h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('back'), title: t('back'), onclick: () => (history.length > 1 ? history.back() : location.assign('#/agents')) }, icon('arrow-left')),
      h('div', { class: 'bar-title' }, heading, status),
      iconButton('copy', t('agent_duplicate'), () => duplicateDialog(now())),
      iconButton('trash-2', t('agent_delete'), async () => {
        if (!(await confirmDialog({ title: t('agent_delete_title', { name: now().name }), text: t('agent_delete_text'), action: t('agent_delete'), name: 'trash-2' }))) return;
        api('DELETE', `/agents/${id}`).then(() => { location.hash = '#/agents'; }, (e) => toast(e.message));
      })),
    h('div', { class: 'page-scroll' }, h('div', { class: 'page-body agent-page' },
      h('div', { class: 'hero' }, h('div', { class: 'hero-face' }, face, photo),
        h('div', { class: 'hero-text' }, name, label, h('div', { class: 'hero-actions' },
          h('button', { type: 'button', class: 'btn btn-small', onclick: () => photo.click() }, icon('image-up'), t('avatar_photo')), redraw))),
      prep,
      h('div', { class: 'agent-columns' },
        h('div', {},
          section('scroll-text', t('instructions'), h('p', { class: 'hint-text' }, t('instructions_hint', { name: agent.name })), instructions),
          section('library', t('skills'), skills, h('button', { type: 'button', class: 'btn btn-small', onclick: () => skillsDialog({ chosen: now().skills.map((x) => x.slug), onSave: (list) => save({ skills: list }) }) }, icon('plus'), t('skills_add'))),
          section('graduation-cap', h('span', {}, t('lessons'), learned.count), h('p', { class: 'hint-text' }, t('lessons_hint', { name: agent.name })), learned.el),
          section('plug', t('mcp'), h('p', { class: 'hint-text' }, t('mcp_hint')), servers, h('button', { type: 'button', class: 'btn btn-small', onclick: () => mcpDialog(now(), null, test) }, icon('plus'), t('mcp_add')))),
        h('div', {},
          section('cpu', t('engine'), enginePicker(agent, save), usageLine),
          section('brain', t('temper'), temper),
          section('messages-square', t('agent_topics'), chats, h('button', { type: 'button', class: 'btn btn-small', onclick: () => addMemberDialog({ agent: now() }) }, icon('user-plus'), t('topic_add_short'))))))));
  return {
    el,
    destroy() { pending.forEach((f) => f()); clearTimeout(calm); },
    onEvent(event) {
      if ((event.type === 'agent' && event.agent.id === id) || (event.type === 'step' && event.agentId === id) || ['topic', 'deleted'].includes(event.type)) paint();
      if (event.type === 'lessons' && [id, '*'].includes(event.agentId)) learned.refresh();
    },
  };
}
