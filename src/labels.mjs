export const LABEL_ID = 'id';
export const LABEL_ID_VARIANT = 'id-variant';
export const LABEL_NONE = 'none';
const COL = 'col:';

export function labelModeForColumn(column) { return `${COL}${column}`; }

export function normalizeLabelMode(mode, columns = []) {
  if (mode === LABEL_ID || mode === LABEL_ID_VARIANT || mode === LABEL_NONE) return mode;
  if (typeof mode === 'string' && mode.startsWith(COL) && columns.includes(mode.slice(COL.length))) return mode;
  return LABEL_ID_VARIANT;
}

export function tipLabelText(mode, id, row, variant) {
  if (mode === LABEL_NONE) return '';
  if (mode === LABEL_ID) return id;
  if (typeof mode === 'string' && mode.startsWith(COL)) {
    const value = row?.[mode.slice(COL.length)];
    return value == null || value === '' ? id : String(value);
  }
  return variant ? `${id} \u00b7 ${variant}` : id;
}

export function labelModeTitle(mode) {
  if (mode === LABEL_NONE) return 'Labels off';
  if (mode === LABEL_ID) return 'Tip ID';
  if (typeof mode === 'string' && mode.startsWith(COL)) return mode.slice(COL.length);
  return 'Tip ID \u00b7 Variant';
}

export function tooltipLines({ id, row, columns = [], variant = '', variantColumn = 'Variant', hasMetadata = false }) {
  const lines = [];
  if (columns.length) {
    for (const col of columns) {
      const value = row?.[col];
      lines.push([col, value == null || value === '' ? '(empty)' : String(value)]);
    }
  } else if (variant) {
    lines.push([variantColumn || 'Variant', variant]);
  }
  if (hasMetadata && !row) lines.push(['Metadata', 'No matching row']);
  return { title: id, lines };
}

export function radialLabelPlacement(angle) {
  const flip = Math.cos(angle) < 0;
  return { rotation: flip ? angle + Math.PI : angle, align: flip ? 'right' : 'left' };
}

export function labelsFit(radius, step, fontSize) {
  return radius * Math.abs(step) >= fontSize * 1.05;
}

export function headerHeight(columns, charWidth = 5.4) {
  if (!columns.length) return 24;
  const longest = Math.max(...columns.map(col => col.length));
  return Math.round(Math.min(96, Math.max(24, longest * charWidth + 12)));
}

export function trackHeaderSpecs(columns, gutter, stripW = 10, gap = 2) {
  return columns.map((col, t) => ({ col, left: gutter + 20 + t * (stripW + gap), width: stripW + 2 }));
}

export function tipTitleLeft(gutter, trackCount, stripW = 10, gap = 2) {
  return gutter + 22 + trackCount * (stripW + gap);
}

export function ringIndexAt(r, ring, count, ringGap = 7) {
  if (!count) return -1;
  const t = Math.floor((r - (ring + 4) + ringGap / 2) / ringGap);
  return t >= 0 && t < count ? t : -1;
}
