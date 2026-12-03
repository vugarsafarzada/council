// Council: line by line comparison of two texts (browser and server).
// Author: Vugar Safarzada

const split = (text) => (text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []);

/** Returns [{ type: ' ' | '-' | '+', text }]. Very large changes are shown as one block instead of being compared. */
export function lineDiff(before, after) {
  const a = split(before);
  const b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const out = a.slice(0, start).map((text) => ({ type: ' ', text }));
  if (x.length * y.length > 4_000_000) {
    out.push(...x.map((text) => ({ type: '-', text })), ...y.map((text) => ({ type: '+', text })));
  } else {
    const width = y.length + 1;
    const common = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) common[i * width + j] = x[i] === y[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ type: ' ', text: x[i] }); i++; j++; }
      else if (j >= y.length || (i < x.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) out.push({ type: '-', text: x[i++] });
      else out.push({ type: '+', text: y[j++] });
    }
  }
  return [...out, ...a.slice(a.length - end).map((text) => ({ type: ' ', text }))];
}

export function diffStats(before, after) {
  const lines = lineDiff(before, after);
  return { added: lines.filter((l) => l.type === '+').length, removed: lines.filter((l) => l.type === '-').length };
}

/** Groups a diff into pieces with a few lines around every change: [{ from, to, lines }], line numbers start at 1. */
export function hunks(lines, context = 3) {
  const near = new Set();
  lines.forEach((l, i) => { if (l.type !== ' ') for (let k = i - context; k <= i + context; k++) near.add(k); });
  const groups = [];
  let from = 1;
  let to = 1;
  let open = null;
  lines.forEach((l, i) => {
    if (near.has(i)) {
      if (!open) groups.push(open = { from, to, lines: [] });
      open.lines.push(l);
    } else open = null;
    if (l.type !== '+') from++;
    if (l.type !== '-') to++;
  });
  return groups;
}
