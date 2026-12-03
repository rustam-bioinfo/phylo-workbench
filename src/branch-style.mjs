export function computeBranchColors(layout, colorOfTip) {
  const colors = new Map();
  if (!layout?.nodes?.length || !colorOfTip) return colors;
  for (let i = layout.nodes.length - 1; i >= 0; i -= 1) {
    const p = layout.nodes[i];
    if (!p.children.length) {
      if (p.collapsedKey) continue;
      const c = colorOfTip(p.node.name);
      if (c) colors.set(p, c);
    } else {
      let shared = null;
      let uniform = true;
      for (const child of p.children) {
        const c = colors.get(child) ?? null;
        if (!c || (shared !== null && c !== shared)) { uniform = false; break; }
        shared = c;
      }
      if (uniform && shared) colors.set(p, shared);
    }
  }
  return colors;
}

export function supportMarkerStyle(value, minSupport = 70) {
  if (!Number.isFinite(value)) return null;
  if (Number.isFinite(minSupport) && value < minSupport) return null;
  const high = Number.isFinite(minSupport) && minSupport <= 1 ? 0.95 : 95;
  if (value >= high) return { kind: 'filled', color: '#17283b', radius: 3 };
  return { kind: 'open', color: '#45596f', radius: 2.6 };
}
