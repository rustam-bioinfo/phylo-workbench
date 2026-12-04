const NEGATIVE_EPSILON = -1e-6;

export function layoutTree(root, options = {}) {
  const useLengths = options.branchLengths !== false;
  const nodes = [], tips = [];
  let complete = true, positive = false;
  const stack = [{ node: root, parent: null }];
  while (stack.length) {
    const { node, parent } = stack.pop();
    const point = { node, parent, children: [], x: 0, y: 0, minY: 0, maxY: 0 };
    nodes.push(point);
    if (parent) {
      parent.children.push(point);
      const length = node.length;
      if (length == null) complete = false;
      else if (!Number.isFinite(length) || length < NEGATIVE_EPSILON) throw new Error('Invalid branch length');
      else if (length > 0) positive = true;
    }
    const children = node.children ?? [];
    if (!children.length) { point.y = point.minY = point.maxY = tips.length; tips.push(point); }
    for (let i = children.length; i > 0; i -= 1) stack.push({ node: children[i - 1], parent: point });
  }
  const mode = useLengths && complete && positive ? 'phylogram' : 'cladogram';
  let maxX = 0;
  if (mode === 'phylogram') {
    for (const point of nodes) {
      if (point.parent) {
        const length = point.node.length < 0 ? 0 : point.node.length;
        point.x = point.parent.x + length;
      }
      if (!Number.isFinite(point.x)) throw new Error('Cumulative branch length overflow');
      maxX = Math.max(maxX, point.x);
    }
  } else {
    const heights = new Map();
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const point = nodes[i];
      if (!point.children.length) {
        heights.set(point, 0);
      } else {
        let h = 0;
        for (const child of point.children) h = Math.max(h, heights.get(child) + 1);
        heights.set(point, h);
      }
    }
    maxX = nodes.length ? heights.get(nodes[0]) : 0;
    for (const point of nodes) point.x = maxX - heights.get(point);
  }
  for (let i = nodes.length; i > 0; i -= 1) {
    const point = nodes[i - 1];
    if (point.children.length) {
      point.minY = point.children[0].minY;
      point.maxY = point.children.at(-1).maxY;
      point.y = (point.children[0].y + point.children.at(-1).y) / 2;
    }
  }
  return { nodes, tips, mode, maxX };
}
