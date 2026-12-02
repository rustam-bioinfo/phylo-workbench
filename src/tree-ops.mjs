export function cloneTree(root) {
  const copy = { name: root.name ?? '', children: [] };
  if (root.length != null) copy.length = root.length;
  const stack = [[root, copy]];
  while (stack.length) {
    const [src, dst] = stack.pop();
    const children = src.children ?? [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      const childCopy = { name: child.name ?? '', children: [] };
      if (child.length != null) childCopy.length = child.length;
      dst.children.push(childCopy);
      stack.push([child, childCopy]);
    }
  }
  return copy;
}

export function ladderize(root, order = 'desc') {
  const tree = cloneTree(root);
  const post = [];
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    post.push(node);
    for (const child of node.children) stack.push(child);
  }
  const counts = new Map();
  for (let i = post.length - 1; i >= 0; i -= 1) {
    const node = post[i];
    if (!node.children.length) {
      counts.set(node, 1);
    } else {
      let total = 0;
      for (const child of node.children) total += counts.get(child);
      counts.set(node, total);
      node.children.sort((a, b) => (order === 'asc' ? counts.get(a) - counts.get(b) : counts.get(b) - counts.get(a)));
    }
  }
  return tree;
}

export function parseSupport(label) {
  if (!label) return null;
  const match = String(label).trim().match(/^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

export function niceScaleBar(maxX) {
  if (!Number.isFinite(maxX) || maxX <= 0) return 0;
  const target = maxX * 0.2;
  const exp = Math.floor(Math.log10(target));
  const base = 10 ** exp;
  const norm = target / base;
  const step = norm >= 5 ? 5 : norm >= 2 ? 2 : 1;
  return Number((step * base).toPrecision(6));
}

export function midpointRoot(root) {
  const tree = cloneTree(root);
  if (!tree.children.length) return tree;

  let hasLengths = true, hasPositive = false;
  const adj = new Map();
  const addNode = n => { if (!adj.has(n)) adj.set(n, []); };
  const addEdge = (a, b, w) => {
    addNode(a); addNode(b);
    adj.get(a).push({ to: b, w });
    adj.get(b).push({ to: a, w });
  };

  const scan = [tree];
  while (scan.length) {
    const n = scan.pop();
    for (const c of n.children) {
      if (c.length == null) hasLengths = false;
      else if (c.length > 0) hasPositive = true;
      scan.push(c);
    }
  }
  const useLengths = hasLengths && hasPositive;

  const build = [tree];
  while (build.length) {
    const n = build.pop();
    if (n === tree && n.children.length === 2) {
      const [c0, c1] = n.children;
      const w0 = useLengths ? (c0.length ?? 0) : 1;
      const w1 = useLengths ? (c1.length ?? 0) : 1;
      addEdge(c0, c1, w0 + w1);
      build.push(c0, c1);
      continue;
    }
    for (const c of n.children) {
      const w = useLengths ? (c.length ?? 0) : 1;
      addEdge(n, c, w);
      build.push(c);
    }
  }

  function farthest(start) {
    const dist = new Map([[start, 0]]);
    const parent = new Map([[start, null]]);
    const edgeW = new Map([[start, 0]]);
    const stack = [start];
    let best = start, bestDist = 0;
    while (stack.length) {
      const u = stack.pop();
      const du = dist.get(u);
      if (du > bestDist) { bestDist = du; best = u; }
      for (const { to, w } of adj.get(u)) {
        if (dist.has(to)) continue;
        dist.set(to, du + w);
        parent.set(to, u);
        edgeW.set(to, w);
        stack.push(to);
      }
    }
    return { best, bestDist, dist, parent, edgeW };
  }

  const startNode = adj.keys().next().value;
  const s1 = farthest(startNode);
  const s2 = farthest(s1.best);
  const half = s2.bestDist / 2;

  const path = [];
  for (let cur = s2.best; cur !== null; cur = s2.parent.get(cur)) path.push(cur);
  path.reverse();

  let nodeA = path[0], nodeB = path[1] ?? path[0], distA = 0, distB = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const u = path[i], v = path[i + 1];
    const du = s2.dist.get(u), dv = s2.dist.get(v);
    if (dv >= half) {
      nodeA = u; nodeB = v;
      distA = Math.max(0, half - du);
      distB = Math.max(0, dv - half);
      break;
    }
  }

  const newRoot = { name: '', children: [] };
  const orient = (start, blocked, len) => {
    const out = { name: start.name ?? '', children: [] };
    if (useLengths) out.length = len;
    const visited = new Set([blocked, start]);
    const stack = [[start, out]];
    while (stack.length) {
      const [u, uOut] = stack.pop();
      for (const { to, w } of adj.get(u)) {
        if (visited.has(to)) continue;
        visited.add(to);
        const child = { name: to.name ?? '', children: [] };
        if (useLengths) child.length = w;
        uOut.children.push(child);
        stack.push([to, child]);
      }
    }
    return out;
  };

  if (nodeA === nodeB) return tree;
  newRoot.children.push(orient(nodeA, nodeB, distA), orient(nodeB, nodeA, distB));
  return newRoot;
}
