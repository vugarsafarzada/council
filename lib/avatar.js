// Council: portraits. The agent's own model draws it once as SVG, and the drawing is rebuilt here
// from a short list of allowed shapes and the interface palette.
// Author: Vugar Safarzada
import { PALETTE, characterOf } from '../public/shared/catalog.js';

const TAGS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'stop']);
const ATTRS = new Set([
  'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'fx', 'fy', 'width', 'height', 'points', 'transform', 'id', 'offset', 'opacity',
  'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'clip-path', 'mask', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity',
  'stroke-dasharray', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'clipPathUnits', 'maskUnits',
]);
const COLORS = new Set(['fill', 'stroke', 'stop-color']);
const NAMED = { white: '#ffffff', black: '#000000', gray: '#808080', grey: '#808080', silver: '#c0c0c0', lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', dimgray: '#696969', whitesmoke: '#f5f5f5' };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function snapColor(value) {
  const v = value.trim().toLowerCase();
  if (['none', 'transparent'].includes(v)) return 'none';
  if (/^url\(#[\w-]+\)$/.test(value.trim())) return value.trim();
  let hex = NAMED[v] ?? v;
  if (/^#[0-9a-f]{3}$/.test(hex)) hex = `#${[...hex.slice(1)].map((c) => c + c).join('')}`;
  const parts = v.match(/^rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/)?.slice(1).map(Number) ?? (/^#[0-9a-f]{6}/.test(hex) ? rgb(hex) : null);
  if (!parts) return '#fdc600';
  const distance = (p) => rgb(p).reduce((sum, c, i) => sum + (c - parts[i]) ** 2, 0);
  return PALETTE.reduce((best, p) => (distance(p) < distance(best) ? p : best));
}

/** Returns a safe standalone SVG, or null when the drawing is broken. */
export function cleanSvg(raw) {
  const source = String(raw ?? '').replace(/<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<title[\s\S]*?<\/title>|<desc[\s\S]*?<\/desc>/gi, '').trim();
  const tag = /<(\/?)([a-zA-Z]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g;
  const open = [];
  let out = '';
  let at = 0;
  let shapes = 0;
  for (let m = tag.exec(source); m; m = tag.exec(source)) {
    if (source.slice(at, m.index).trim()) return null;
    at = tag.lastIndex;
    const [, closing, name, attrs, selfClosing] = m;
    if (!TAGS.has(name)) return null;
    if (closing) {
      if (open.pop() !== name) return null;
      out += `</${name}>`;
      continue;
    }
    const kept = [];
    for (const [, key, a, b] of attrs.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const value = a ?? b;
      if (name === 'svg') { if (key === 'viewBox' && /^[-\d. ,]+$/.test(value)) kept.push(`viewBox="${value}"`); continue; }
      if (!ATTRS.has(key)) continue;
      if (COLORS.has(key)) kept.push(`${key}="${snapColor(value)}"`);
      else if (/^[\w\s.,()#%+-]*$/.test(value) && (!value.includes('url') || /^url\(#[\w-]+\)$/.test(value))) kept.push(`${key}="${value}"`);
    }
    if (name === 'svg') {
      if (open.length || out || !kept.length) return null;
      kept.unshift('xmlns="http://www.w3.org/2000/svg"');
    } else shapes++;
    out += `<${name}${kept.map((k) => ` ${k}`).join('')}${selfClosing ? '/' : ''}>`;
    if (!selfClosing) open.push(name);
  }
  return !open.length && shapes >= 4 && !source.slice(at).trim() && out.startsWith('<svg') ? out : null;
}

const SCHEMA = { type: 'object', additionalProperties: false, required: ['svg'], properties: { svg: { type: 'string', description: 'the complete <svg> element' } } };
const HAIR = ['short curly hair', 'a high bun', 'long straight hair', 'a side parting', 'a shaved head', 'thick wavy hair to the chin', 'a fringe', 'swept-back hair', 'short cropped hair', 'a loose ponytail'];
const EXTRA = ['round glasses', 'square glasses', 'a turtleneck', 'an open collar', 'a scarf', 'small earrings', 'a blazer', 'strong eyebrows', 'a cap that suits the trade', 'headphones around the neck', 'a raised eyebrow', 'a slight smile'];
const any = (list) => list[Math.floor(Math.random() * list.length)];

export async function drawAvatar(run, agent, engine, signal) {
  const character = characterOf(agent).replace(/\s+/g, ' ').slice(0, 300);
  const request = {
    ...engine, schema: SCHEMA, signal,
    system: 'You are an illustrator who draws small profile portraits as hand-written SVG. Flat, geometric, confident shapes, like a good set of stamps.',
    prompt: `Draw a profile portrait of a fictional expert in "${agent.label.en ?? agent.label}".
Look: ${any(HAIR)}, ${any(EXTRA)}. Expression and posture that fit this character: ${character || 'calm and attentive'}. One small detail of clothing or background hints at the profession.

Rules:
- viewBox="0 0 96 96". The first shape is a solid background rectangle that covers everything.
- Head and shoulders, facing the viewer or turned slightly. The face is in the middle of the picture and about 45 units tall, so it still reads at 32 pixels. The shoulders run off the bottom edge.
- Draw real features: hair as one clear silhouette in front of and behind the head, eyes, brows, nose, mouth, neck, clothing. 15 to 35 shapes.
- Use only these colours: ${PALETTE.join(', ')}. The face is #f7f4f3 with shadows in #d4d5d8, hair and lines are #080708, the background is #b2b6bd or #fdc600, and the clothes are #fdc600, #ffe831, #080708 or #f7f4f3, whichever stands out from the background. Skin is never yellow. Never put two dark shapes side by side without a light edge between them.
- Only svg, g, path, circle, ellipse, rect, line, polygon, polyline, defs, clipPath. Style with attributes, no CSS, no text, no filters.`,
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const svg = cleanSvg((await run(request)).svg);
    if (svg) return svg;
  }
  throw new Error('broken svg');
}
