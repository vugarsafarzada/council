// Council: small, safe Markdown renderer (browser and server).
// Everything is escaped first, so message text can never inject HTML.
// Author: Vugar Safarzada

export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** `decorate` receives plain text pieces (never code or links) and returns safe HTML. */
export function renderInline(text, decorate = escapeHtml) {
  const stash = [];
  const keep = (html) => `\u0000${stash.push(html) - 1}\u0000`;
  const link = (label, url) =>
    `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;

  let out = String(text ?? '').replaceAll('\u0000', '');
  out = out.replace(/(`+)([\s\S]+?)\1/g, (_, __, code) => keep(`<code>${escapeHtml(code.trim())}</code>`));
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)\u0000]+)\)/g, (_, label, url) => keep(link(label, url)));
  out = out.replace(/https?:\/\/[^\s<>"'\u0000]+/g, (raw) => {
    const url = raw.replace(/[.,;:!?)\]*_]+$/, '');
    return keep(link(url.replace(/^https?:\/\/(www\.)?/, ''), url)) + raw.slice(url.length);
  });

  out = out.split(/(\u0000\d+\u0000)/).map((part) => (part.startsWith('\u0000') ? part : decorate(part))).join('');
  out = out
    .replace(/\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/~~(?=\S)([\s\S]+?)(?<=\S)~~/g, '<del>$1</del>')
    .replace(/(^|[^*\p{L}\p{N}])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![*\p{L}\p{N}])/gu, '$1<em>$2</em>');
  // A link label can hold a stashed code piece, so pieces are put back inside pieces too.
  const restore = (html) => html.replace(/\u0000(\d+)\u0000/g, (_, i) => restore(stash[i]));
  return restore(out);
}

const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

function renderList(items, inline) {
  // items: [{ indent, ordered, text }], nested by indentation.
  const base = items[0].indent;
  const ordered = items[0].ordered;
  // Bullets right after numbers (or the other way round) are a list of their own.
  const turn = items.findIndex((item) => item.indent <= base && item.ordered !== ordered);
  if (turn > 0) return renderList(items.slice(0, turn), inline) + renderList(items.slice(turn), inline);
  let html = '';
  for (let i = 0; i < items.length; ) {
    const children = [];
    let j = i + 1;
    while (j < items.length && items[j].indent > base) children.push(items[j++]);
    html += `<li>${inline(items[i].text)}${children.length ? renderList(children, inline) : ''}</li>`;
    i = j;
  }
  const start = ordered && items[0].start !== 1 ? ` start="${items[0].start}"` : '';
  return ordered ? `<ol${start}>${html}</ol>` : `<ul>${html}</ul>`;
}

export function renderMarkdown(source, decorate) {
  const inline = (t) => renderInline(t, decorate).replace(/\n/g, '<br>');
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) html.push(`<p>${inline(paragraph.join('\n'))}</p>`);
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // ```code``` on one line is inline code, not the start of a block.
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)[^`]*$/);
    if (fence) {
      flush();
      const body = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i]);
      html.push(`<pre data-lang="${escapeHtml(fence[2])}"><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = Math.min(heading[1].length, 4);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); html.push('<hr>'); continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      i--;
      html.push(`<blockquote>${renderMarkdown(quote.join('\n'), decorate)}</blockquote>`);
      continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) {
      flush();
      const head = cells(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      i--;
      html.push(
        `<div class="table-scroll"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`,
      );
      continue;
    }
    if (LIST.test(line)) {
      flush();
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(LIST);
        if (m) {
          const ordered = /\d/.test(m[2]);
          items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered, start: parseInt(m[2], 10) || 1, text: m[3] });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i])) {
          items.at(-1).text += `\n${lines[i].trim()}`;
        } else if (!lines[i].trim() && LIST.test(lines[i + 1] ?? '')) {
          // A blank line between two items keeps the list together.
        } else break;
        i++;
      }
      i--;
      html.push(renderList(items, inline));
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return html.join('');
}
