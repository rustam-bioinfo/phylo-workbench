const TAU = Math.PI * 2;

export function hitRect(layout, view, px, py, tolerance = 4) {
  const { tips, nodes } = layout;
  if (!nodes.length) return null;
  if (px >= view.gutter) {
    const row = Math.floor(view.rowAt(py));
    return row >= 0 && row < tips.length ? { kind: 'tip', point: tips[row] } : null;
  }
  let best = null, bestDist = tolerance + 1e-9;
  const stack = [nodes[0]];
  while (stack.length) {
    const p = stack.pop();
    if (py < view.yOf(p.minY) - tolerance || py > view.yOf(p.maxY) + tolerance) continue;
    const x = view.xOf(p), y = view.yOf(p.y);
    if (p.parent) {
      const x0 = view.xOf(p.parent), dy = Math.abs(py - y);
      if (dy <= bestDist && px >= x0 - tolerance && px <= x + tolerance) { best = p; bestDist = dy; }
    }
    if (p.children.length) {
      const a = view.yOf(p.children[0].y), b = view.yOf(p.children.at(-1).y);
      const dx = Math.abs(px - x);
      if (dx <= bestDist && py >= a - tolerance && py <= b + tolerance) { best = p; bestDist = dx; }
      for (let i = p.children.length; i > 0; i -= 1) stack.push(p.children[i - 1]);
    }
  }
  return best ? { kind: best.children.length ? 'clade' : 'tip', point: best } : null;
}

function segmentDistance(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lengthSquared)) : 0;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

export function hitPolar(geom, view, px, py, tolerance = 4) {
  const dx = px - view.cx, dy = py - view.cy;
  const r = Math.hypot(dx, dy);
  if (r >= view.ring - tolerance && r <= view.outer) {
    const rel = (((Math.atan2(dy, dx) - geom.start) % TAU) + TAU) % TAU;
    const index = Math.floor(rel / geom.step);
    return index < geom.tips.length ? { kind: 'tip', point: geom.tips[index].point } : null;
  }
  let best = null, bestDist = tolerance + 1e-9;
  for (const p of geom.points) {
    if (!p.parent) continue;
    const r0 = view.radius(p.parent.radius), r1 = view.radius(p.radius);
    const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
    const d = segmentDistance(px, py, view.cx + r0 * cos, view.cy + r0 * sin, view.cx + r1 * cos, view.cy + r1 * sin);
    if (d <= bestDist) { best = p; bestDist = d; }
  }
  return best ? { kind: best.point.children.length ? 'clade' : 'tip', point: best.point } : null;
}

export function hitUnrooted(geom, view, px, py, tolerance = 5) {
  const { cx, cy, scale } = view;
  let bestTip = null, bestTipDist = tolerance + 2;
  for (const t of geom.tips) {
    const d = Math.hypot(px - (cx + t.x * scale), py - (cy + t.y * scale));
    if (d <= bestTipDist) { bestTip = t; bestTipDist = d; }
  }
  if (bestTip) return { kind: 'tip', point: bestTip.point };
  let best = null, bestDist = tolerance + 1e-9;
  for (const p of geom.points) {
    if (!p.parent) continue;
    const d = segmentDistance(
      px, py,
      cx + p.parent.x * scale, cy + p.parent.y * scale,
      cx + p.x * scale, cy + p.y * scale
    );
    if (d <= bestDist) { best = p; bestDist = d; }
  }
  return best ? { kind: best.point.children.length ? 'clade' : 'tip', point: best.point } : null;
}
