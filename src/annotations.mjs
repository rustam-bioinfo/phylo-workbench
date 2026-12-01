export function joinAnnotations(tipIds, records) {
  const tips = new Set(tipIds);
  if (tips.size !== tipIds.length) throw new Error('Duplicate tree tip IDs');
  const byId = new Map();
  const duplicates = new Set();
  const unused = [];
  for (const { id, variant } of records) {
    if (!id) throw new Error('Empty metadata ID');
    if (byId.has(id)) duplicates.add(id);
    byId.set(id, variant);
    if (!tips.has(id)) unused.push(id);
  }
  if (duplicates.size) throw new Error(`Duplicate metadata IDs: ${[...duplicates].join(', ')}`);
  const variants = new Map();
  const unmatched = [];
  const missing = [];
  for (const id of tipIds) {
    if (!byId.has(id)) { unmatched.push(id); continue; }
    const variant = byId.get(id);
    if (variant == null || variant === '') { missing.push(id); continue; }
    if (!variants.has(variant)) variants.set(variant, []);
    variants.get(variant).push(id);
  }
  return { variants, unmatched, missing, unused };
}
