// Council: the round table. Members sit around it, the boss is always at the bottom.
// Author: Vugar Safarzada
import { h, avatar } from './dom.js';

const RADIUS = 39;
const SVG = 'http://www.w3.org/2000/svg';

/** `onSeat(person)` is called when a member's seat is clicked. */
export function createTable(boss, onSeat = null) {
  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('viewBox', '0 0 100 100');
  lines.setAttribute('class', 'table-lines');
  lines.setAttribute('aria-hidden', 'true');
  const center = h('div', { class: 'table-center' });
  const el = h('div', { class: 'table' }, h('div', { class: 'table-top' }), lines, center);
  const seats = new Map();
  const spots = new Map();

  function seat(person) {
    let node = seats.get(person.id);
    if (!node) {
      const clickable = onSeat && person.id !== boss.id;
      node = h(clickable ? 'button' : 'div', { class: 'seat entering', ...(clickable ? { type: 'button', onclick: () => onSeat(person) } : {}) }, avatar(person), h('span', { class: 'seat-name' }, person.name));
      node.addEventListener('animationend', (e) => { if (e.animationName === 'seat-in') node.classList.remove('entering'); });
      seats.set(person.id, node);
      el.append(node);
    }
    node.querySelector('.seat-name').textContent = person.name;
    return node;
  }

  return {
    el,
    update({ people, active = new Set(), states = {}, text = '' }) {
      const ids = new Set([boss.id, ...people.map((p) => p.id)]);
      for (const [id, node] of seats) {
        if (ids.has(id)) continue;
        seats.delete(id);
        spots.delete(id);
        node.classList.add('leaving');
        setTimeout(() => node.remove(), 250);
      }
      const slots = people.length + 1;
      [boss, ...people].forEach((person, i) => {
        const angle = Math.PI / 2 + (i / slots) * Math.PI * 2;
        const spot = { x: 50 + RADIUS * Math.cos(angle), y: 50 + RADIUS * Math.sin(angle) };
        spots.set(person.id, spot);
        const node = seat(person);
        node.style.left = `${spot.x}%`;
        node.style.top = `${spot.y}%`;
        node.classList.toggle('speaking', active.has(person.id));
        node.dataset.state = states[person.id] ?? '';
      });
      el.classList.toggle('crowded', people.length > 5);
      if (center.textContent !== text) {
        center.textContent = text;
        center.classList.remove('swap');
        void center.offsetWidth;
        center.classList.add('swap');
      }
    },
    /** Draws a line from the speaker to everyone the message addresses. */
    point(from, targets) {
      const a = spots.get(from);
      if (!a) return;
      for (const id of targets) {
        const b = spots.get(id);
        if (!b || id === from) continue;
        const line = document.createElementNS(SVG, 'line');
        const trim = (p, q) => ({ x: p.x + (q.x - p.x) * 0.2, y: p.y + (q.y - p.y) * 0.2 });
        const s = trim(a, b);
        const e = trim(b, a);
        for (const [key, value] of Object.entries({ x1: s.x, y1: s.y, x2: e.x, y2: e.y, pathLength: 1 })) line.setAttribute(key, value);
        line.addEventListener('animationend', () => line.remove());
        lines.append(line);
        setTimeout(() => line.remove(), 3500);
      }
    },
  };
}
