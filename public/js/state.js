// Council: what the browser knows, shared by every view.
// Author: Vugar Safarzada
import { tr, t } from './i18n.js';
import { EFFORTS, PROVIDERS } from '/shared/catalog.js';

export const state = { boss: null, agents: new Map(), topics: new Map(), engines: null, skills: [], specialties: [], sandbox: false, waiting: new Set() };

/** Keeps the newest version of an agent. An answer to a request can arrive after later news about the same agent. */
export function putAgent(agent) {
  const known = state.agents.get(agent.id);
  if (!known || known.seq <= agent.seq) state.agents.set(agent.id, agent);
}

export const agentById = (id) => (id === state.boss.id ? state.boss : state.agents.get(id) ?? { id, name: t('someone'), icon: 'user', tone: 0, label: '', deleted: true });
export const activeAgents = () => [...state.agents.values()].filter((a) => !a.deleted).sort((a, b) => a.name.localeCompare(b.name, 'az'));
export const membersOf = (topic) => topic.members.map((m) => state.agents.get(m.agentId)).filter((a) => a && !a.deleted);
export const topicsOf = (agentId) => [...state.topics.values()].filter((x) => x.members.some((m) => m.agentId === agentId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export const labelOf = (agent) => tr(agent.label);

export const modelOf = ({ provider, model }) => state.engines[provider]?.models.find((m) => m.id === model) ?? { id: model, label: model, efforts: Object.keys(EFFORTS) };
export const engineLabel = (engine) => {
  const { label, efforts } = modelOf(engine);
  return efforts.length ? `${label}, ${tr(EFFORTS[engine.effort]).toLocaleLowerCase('az')}` : label;
};

/** The same effort, or the nearest lower one the model knows. Some models have no effort, and then the choice waits for the next one. */
function fitEffort(wanted = 'low', efforts) {
  const order = Object.keys(EFFORTS);
  if (!efforts.length || efforts.includes(wanted)) return wanted;
  return efforts.findLast((e) => order.indexOf(e) < order.indexOf(wanted)) ?? efforts[0];
}

/** Corrects an engine choice so it names something that is really installed. */
export function fitEngine(engine = {}) {
  const usable = PROVIDERS.filter((p) => state.engines[p.id].ok);
  const provider = (usable.find((p) => p.id === engine.provider) ?? usable[0] ?? PROVIDERS[0]).id;
  const { models } = state.engines[provider];
  const model = models.find((m) => m.id === engine.model) ?? models[0] ?? { id: 'opus', efforts: ['low'] };
  return { provider, model: model.id, effort: fitEffort(engine.effort, model.efforts) };
}
