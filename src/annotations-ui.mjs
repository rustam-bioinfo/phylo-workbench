const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value) {
  return typeof value === 'string' && HEX_RE.test(value);
}

export function sanitizeCustomColors(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [col, entries] of Object.entries(raw)) {
    if (!entries || typeof entries !== 'object') continue;
    const clean = {};
    let count = 0;
    for (const [val, color] of Object.entries(entries)) {
      if (isHexColor(color)) {
        clean[val] = color.toLowerCase();
        count += 1;
      }
    }
    if (count) out[col] = clean;
  }
  return out;
}

export function resolveCategoryColor(col, value, baseColorMap, customColors, fallback) {
  const override = customColors?.get(col)?.get(value);
  if (override) return override;
  return baseColorMap?.get(col)?.get(value) ?? fallback;
}

export function circularCladeLabelPlacement(a0, a1, radius, cx, cy) {
  const mid = (a0 + a1) / 2;
  const x = cx + radius * Math.cos(mid);
  const y = cy + radius * Math.sin(mid);
  const flip = Math.cos(mid) < 0;
  return {
    x,
    y,
    mid,
    rotation: flip ? mid + Math.PI : mid,
    align: flip ? 'right' : 'left'
  };
}
