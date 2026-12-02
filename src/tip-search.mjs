export function findTips(tips, query, limit = 50) {
  const needle = query.trim().toLowerCase();
  if (!needle) return { results: [], total: 0 };
  const exact = [], partial = [];
  let total = 0;
  for (const tip of tips) {
    const id = tip.node.name.toLowerCase();
    if (!id.includes(needle)) continue;
    total += 1;
    const bucket = id === needle ? exact : partial;
    if (bucket.length < limit) bucket.push(tip);
  }
  return { results: exact.concat(partial).slice(0, limit), total };
}
