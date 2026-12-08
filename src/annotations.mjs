export function joinAnnotations(tipIds, records, hasVariant = true) {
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
    if (!hasVariant) continue;
    const variant = byId.get(id);
    if (variant == null || variant === '') { missing.push(id); continue; }
    if (!variants.has(variant)) variants.set(variant, []);
    variants.get(variant).push(id);
  }
  return { variants, unmatched, missing, unused };
}

export function joinMetadataTable(tipIds, headers, rows, idColumn) {
  const idIndex = headers.indexOf(idColumn);
  if (idIndex < 0) throw new Error(`Missing ID column: ${idColumn}`);
  const columns = headers.filter(h => h !== idColumn);
  const byTip = new Map();
  for (const fields of rows) {
    const id = fields[idIndex];
    if (!id) continue;
    const row = {};
    for (let i = 0; i < headers.length; i += 1) row[headers[i]] = fields[i] ?? '';
    byTip.set(id, row);
  }
  const valuesByColumn = new Map(columns.map(col => [col, new Map()]));
  for (const id of tipIds) {
    const row = byTip.get(id);
    if (!row) continue;
    for (const col of columns) {
      const value = row[col];
      if (value == null || value === '') continue;
      const map = valuesByColumn.get(col);
      if (!map.has(value)) map.set(value, []);
      map.get(value).push(id);
    }
  }
  return { columns, byTip, valuesByColumn };
}
