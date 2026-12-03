import { layoutTree } from './layout.mjs';

export function cladeKey(layout, point) {
  if (!point.parent || point.maxY <= point.minY) return null;
  return JSON.stringify(layout.tips.slice(point.minY, point.maxY + 1).map(tip => tip.node.name).sort());
}

export function resolveClade(layout, key) {
  let ids;
  try { ids = JSON.parse(key); } catch { return null; }
  if (!Array.isArray(ids) || ids.length < 2 || new Set(ids).size !== ids.length) return null;
  const rowById = new Map();
  const ambiguous = new Set();
  for (const tip of layout.tips) {
    const id = tip.node.name;
    if (rowById.has(id)) ambiguous.add(id);
    rowById.set(id, tip.y);
  }
  let first = Infinity, last = -Infinity;
  for (const id of ids) {
    const row = rowById.get(id);
    if (row === undefined || ambiguous.has(id)) return null;
    first = Math.min(first, row);
    last = Math.max(last, row);
  }
  if (last - first + 1 !== ids.length) return null;
  return layout.nodes.find(p => p.parent && p.minY === first && p.maxY === last) ?? null;
}

export function focusLayout(layout, key, options = {}) {
  const point = resolveClade(layout, key);
  return point ? layoutTree(point.node, options) : null;
}

export function resolveHighlights(layout, highlights) {
  if (!layout || !highlights) return [];
  const entries = highlights instanceof Map ? [...highlights.entries()] : Object.entries(highlights);
  const out = [];
  for (const [key, item] of entries) {
    if (!item || !item.color) continue;
    let point = layout.tips.find(t => t.collapsedKey === key) ?? resolveClade(layout, key);
    if (!point) continue;
    out.push({ key, point, minY: point.minY, maxY: point.maxY, color: item.color, label: item.label ?? '' });
  }
  out.sort((a, b) => (b.maxY - b.minY) - (a.maxY - a.minY));
  return out;
}

export function collapseLayout(layout, keys) {
  const rowById = new Map();
  const ambiguous = new Set();
  for (const tip of layout.tips) {
    const id = tip.node.name;
    if (rowById.has(id)) ambiguous.add(id);
    rowById.set(id, tip.y);
  }
  const byRange = new Map();
  for (const p of layout.nodes) {
    if (!p.parent || p.minY === p.maxY) continue;
    const range = `${p.minY}:${p.maxY}`;
    if (!byRange.has(range)) byRange.set(range, p);
  }
  const collapsed = new Map(), unresolved = [];
  for (const key of new Set(keys)) {
    let ids;
    try { ids = JSON.parse(key); } catch { unresolved.push(key); continue; }
    if (!Array.isArray(ids) || ids.length < 2 || new Set(ids).size !== ids.length) { unresolved.push(key); continue; }
    let first = Infinity, last = -Infinity;
    for (const id of ids) {
      const row = rowById.get(id);
      if (row === undefined || ambiguous.has(id)) { first = Infinity; break; }
      first = Math.min(first, row);
      last = Math.max(last, row);
    }
    const p = last - first + 1 === ids.length ? byRange.get(`${first}:${last}`) : undefined;
    if (p) collapsed.set(p, key); else unresolved.push(key);
  }
  const nodes = [], rows = [], visibleByTip = new Map();
  const stack = [[layout.nodes[0], null]];
  while (stack.length) {
    const [source, parent] = stack.pop();
    if (!source) continue;
    const key = collapsed.get(source);
    const p = { ...source, source, parent, children: [], collapsedKey: key ?? null };
    nodes.push(p);
    if (parent) parent.children.push(p);
    if (key || !source.children.length) {
      p.y = p.minY = p.maxY = rows.length;
      p.tipCount = source.maxY - source.minY + 1;
      rows.push(p);
      for (let i = source.minY; i <= source.maxY; i += 1) visibleByTip.set(layout.tips[i], p);
    } else {
      for (let i = source.children.length - 1; i >= 0; i -= 1) stack.push([source.children[i], p]);
    }
  }
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const p = nodes[i];
    if (!p.children.length) continue;
    const first = p.children[0], last = p.children.at(-1);
    p.minY = first.minY; p.maxY = last.maxY;
    p.y = (first.y + last.y) / 2;
  }
  return { nodes, rows, tips: rows, visibleByTip, unresolved, maxX: layout.maxX, mode: layout.mode };
}
