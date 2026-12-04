export function circularGeometry(layout, options = {}) {
  const { rotation = 0, sweep = 360, branchLengths = true } = options;
  if (!Number.isFinite(rotation) || !Number.isFinite(sweep) || sweep <= 0 || sweep > 360) {
    throw new RangeError('Rotation must be finite and sweep must be in (0, 360]');
  }
  const start = ((rotation % 360) - 90 - sweep / 2) * Math.PI / 180;
  const step = sweep * Math.PI / (180 * layout.tips.length);
  const useLengths = branchLengths && layout.mode === 'phylogram';
  const heights = new Map();
  let maxH = 0;
  if (!useLengths) {
    for (let i = layout.nodes.length - 1; i >= 0; i -= 1) {
      const point = layout.nodes[i];
      if (!point.children.length) {
        heights.set(point, 0);
      } else {
        let h = 0;
        for (const child of point.children) h = Math.max(h, heights.get(child) + 1);
        heights.set(point, h);
      }
    }
    maxH = layout.nodes.length ? heights.get(layout.nodes[0]) : 0;
  }
  const points = new Map();
  let outerRadius = 0;
  for (const point of layout.nodes) {
    const parent = points.get(point.parent) ?? null;
    const radius = useLengths ? point.x : maxH - heights.get(point);
    const polar = { point, parent, radius, angle: start + (point.y + 0.5) * step };
    points.set(point, polar);
    outerRadius = Math.max(outerRadius, radius);
  }
  const arcs = [];
  for (const point of layout.nodes) {
    const { children } = point;
    const { radius } = points.get(point);
    if (radius > 0 && children.length > 1) {
      arcs.push({ point, radius, start: points.get(children[0]).angle, end: points.get(children.at(-1)).angle });
    }
  }
  return { points: [...points.values()], tips: layout.tips.map(point => points.get(point)), arcs, outerRadius, start, step, mode: useLengths ? 'phylogram' : 'cladogram' };
}
