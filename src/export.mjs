const clean = value => String(value ?? '').replace(/[\t\r\n]+/g, ' ');

export function cladeTipIds(point) {
  const ids = [];
  const stack = [point];
  while (stack.length) {
    const p = stack.pop();
    if (!p.children.length) { ids.push(p.node.name); continue; }
    for (let i = p.children.length; i > 0; i -= 1) stack.push(p.children[i - 1]);
  }
  return ids;
}

export function cladeTsv(headers, byTip, ids) {
  const lines = [headers.map(clean).join('\t')];
  for (const id of ids) {
    const row = byTip.get(id);
    lines.push(headers.map(h => clean(row ? row[h] : (h === headers[0] ? id : ''))).join('\t'));
  }
  return `${lines.join('\n')}\n`;
}

function label(p, isRoot) {
  const name = p.node.name ?? '';
  const text = /[\s(),:;\[\]']/.test(name) ? `'${name.replaceAll("'", "''")}'` : name;
  const length = !isRoot && p.node.length != null ? `:${p.node.length}` : '';
  return text + length;
}

export function cladeNewick(point) {
  const out = [];
  const stack = [{ p: point, i: 0, open: false }];
  while (stack.length) {
    const f = stack.at(-1), p = f.p;
    if (!p.children.length) { out.push(label(p, stack.length === 1)); stack.pop(); continue; }
    if (!f.open) { out.push('('); f.open = true; }
    if (f.i < p.children.length) {
      if (f.i > 0) out.push(',');
      stack.push({ p: p.children[f.i], i: 0, open: false });
      f.i += 1;
    } else {
      out.push(')');
      out.push(label(p, stack.length === 1));
      stack.pop();
    }
  }
  return `${out.join('')};`;
}
