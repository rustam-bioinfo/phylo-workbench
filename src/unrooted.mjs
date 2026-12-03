const TAU = Math.PI * 2;

export function unrootedGeometry(layout, options = {}) {
  const { nodes, tips } = layout;
  const wantLengths = options.branchLengths !== false;
  let complete = true, positive = false;
  for (let i = 1; i < nodes.length; i += 1) {
    const len = nodes[i].node.length;
    if (len == null) complete = false;
    else if (len > 0) positive = true;
  }
  const mode = wantLengths && complete && positive ? 'phylogram' : 'cladogram';
  const startAngle = ((options.rotation ?? 0) * Math.PI) / 180;

  const points = [];
  const tipPoints = new Array(tips.length);
  if (!nodes.length) return { points, tips: [], outerRadius: 0, mode };

  const root = nodes[0];
  const rootItem = { point: root, parent: null, x: 0, y: 0, angle: startAngle };
  points.push(rootItem);
  if (!root.children.length) tipPoints[root.y] = rootItem;

  const stack = [[root, rootItem, startAngle, startAngle + TAU]];
  while (stack.length) {
    const [node, item, a0, a1] = stack.pop();
    const children = node.children;
    if (!children.length) continue;
    const total = node.maxY - node.minY + 1;
    let cur = a0;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      const count = child.maxY - child.minY + 1;
      const span = ((a1 - a0) * count) / total;
      const mid = cur + span / 2;
      const len = mode === 'phylogram' ? Math.max(0, child.node.length ?? 0) : 1;
      const childItem = {
        point: child,
        parent: item,
        x: item.x + len * Math.cos(mid),
        y: item.y + len * Math.sin(mid),
        angle: mid
      };
      points.push(childItem);
      if (!child.children.length) tipPoints[child.y] = childItem;
      else stack.push([child, childItem, cur, cur + span]);
      cur += span;
    }
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  let outerRadius = 0;
  for (const p of points) {
    p.x -= cx;
    p.y -= cy;
    const r = Math.hypot(p.x, p.y);
    if (r > outerRadius) outerRadius = r;
  }
  return { points, tips: tipPoints, outerRadius, mode };
}
