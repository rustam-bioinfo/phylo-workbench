import {
  TRACK_MODES, RAMPS, BINARY_PRESENT_COLOR, BINARY_ABSENT_COLOR,
  parseBinary, parseNumeric
} from './palette.mjs';

export const MATRIX_MODES = ['binary', 'continuous'];
export const RAMP_NAMES = Object.keys(RAMPS);

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const clamp = (value, low, high, fallback) => (
  Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback
);

const cleanColor = (value, fallback) => (
  typeof value === 'string' && HEX_COLOR.test(value) ? value.toLowerCase() : fallback
);

const cleanRamp = (value, fallback = 'viridis') => (
  typeof value === 'string' && RAMP_NAMES.includes(value) ? value : fallback
);

const cleanCustomColors = raw => {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === 'string' && typeof v === 'string' && HEX_COLOR.test(v)) {
      out[k] = v.toLowerCase();
    }
  }
  return out;
};

export function defaultTrackWidth(mode) {
  if (mode === 'binary') return 10;
  if (mode === 'bar') return 44;
  if (mode === 'text') return 56;
  return 14;
}

export function defaultPolarThickness(mode) {
  return mode === 'bar' ? 24 : 4.5;
}

export function createColumnTrack(column, opts = {}) {
  const col = typeof column === 'string' ? column.trim() : '';
  const mode = TRACK_MODES.includes(opts.mode) ? opts.mode : 'categorical';
  const style = opts.style && typeof opts.style === 'object' ? opts.style : {};
  return {
    id: typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : `col:${col}`,
    kind: 'column',
    column: col,
    label: typeof opts.label === 'string' && opts.label.trim() ? opts.label.trim().slice(0, 80) : col,
    mode,
    visible: opts.visible !== false,
    width: clamp(opts.width, 6, 160, defaultTrackWidth(mode)),
    gapAfter: clamp(opts.gapAfter, 0, 40, 3),
    style: {
      ramp: cleanRamp(style.ramp ?? opts.ramp, 'viridis'),
      scale: style.scale === 'log10' ? 'log10' : 'linear',
      presentColor: cleanColor(style.presentColor, BINARY_PRESENT_COLOR),
      absentColor: cleanColor(style.absentColor, BINARY_ABSENT_COLOR),
      maxCategories: Math.round(clamp(style.maxCategories, 2, 50, 10)),
      customColors: cleanCustomColors(style.customColors)
    }
  };
}

export function createMatrixTrack(columns, opts = {}) {
  const cols = Array.isArray(columns)
    ? [...new Set(columns.filter(c => typeof c === 'string' && c.trim()).map(c => c.trim()))]
    : [];
  const mode = MATRIX_MODES.includes(opts.mode) ? opts.mode : 'binary';
  const style = opts.style && typeof opts.style === 'object' ? opts.style : {};
  const label = typeof opts.label === 'string' && opts.label.trim()
    ? opts.label.trim().slice(0, 80)
    : (mode === 'binary' ? 'Binary matrix' : 'Heatmap matrix');
  return {
    id: typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : `mat:${label.toLowerCase().replace(/\s+/g, '_')}`,
    kind: 'matrix',
    label,
    columns: cols,
    mode,
    visible: opts.visible !== false,
    cellWidth: clamp(opts.cellWidth, 6, 60, mode === 'binary' ? 11 : 14),
    cellGap: clamp(opts.cellGap, 0, 12, 1),
    gapAfter: clamp(opts.gapAfter, 0, 40, 8),
    style: {
      ramp: cleanRamp(style.ramp ?? opts.ramp, 'viridis'),
      scale: style.scale === 'log10' ? 'log10' : 'linear',
      presentColor: cleanColor(style.presentColor, BINARY_PRESENT_COLOR),
      absentColor: cleanColor(style.absentColor, BINARY_ABSENT_COLOR)
    }
  };
}

export function normalizeTrack(raw, fallbackId = 'trk') {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind === 'matrix') {
    const track = createMatrixTrack(raw.columns, { ...raw, id: raw.id || fallbackId });
    return track.columns.length ? track : null;
  }
  if (typeof raw.column !== 'string' || !raw.column.trim()) return null;
  return createColumnTrack(raw.column, { ...raw, id: raw.id || fallbackId });
}

export function normalizeTracks(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const track = normalizeTrack(rawList[i], `trk_${i + 1}`);
    if (!track) continue;
    let id = track.id;
    let suffix = 2;
    while (seen.has(id)) {
      id = `${track.id}_${suffix}`;
      suffix += 1;
    }
    track.id = id;
    seen.add(id);
    out.push(track);
  }
  return out;
}

export function migrateLegacyTracks({ tracks = [], trackModes = {}, trackRamp = 'viridis', customColors = {} } = {}) {
  if (!Array.isArray(tracks)) return [];
  const out = [];
  for (const col of tracks) {
    if (typeof col !== 'string' || !col.trim()) continue;
    const mode = TRACK_MODES.includes(trackModes[col]) ? trackModes[col] : 'categorical';
    const colCustom = customColors && typeof customColors[col] === 'object' ? customColors[col] : {};
    const presentColor = typeof colCustom.present === 'string' ? colCustom.present : BINARY_PRESENT_COLOR;
    out.push(createColumnTrack(col, {
      mode,
      style: {
        ramp: cleanRamp(trackRamp, 'viridis'),
        presentColor,
        customColors: colCustom
      }
    }));
  }
  return normalizeTracks(out);
}

export function flattenTracks(trackSpecs) {
  if (!Array.isArray(trackSpecs)) return [];
  const flat = [];
  for (const track of trackSpecs) {
    if (!track || track.visible === false) continue;
    if (track.kind === 'matrix') {
      const count = track.columns.length;
      for (let i = 0; i < count; i += 1) {
        const col = track.columns[i];
        flat.push({
          trackId: track.id,
          kind: 'matrix',
          groupLabel: track.label,
          column: col,
          label: col,
          mode: track.mode,
          width: track.cellWidth,
          gapAfter: i === count - 1 ? track.gapAfter : track.cellGap,
          style: track.style,
          isGroupStart: i === 0,
          isGroupEnd: i === count - 1,
          groupSize: count
        });
      }
    } else {
      flat.push({
        trackId: track.id,
        kind: 'column',
        groupLabel: '',
        column: track.column,
        label: track.label,
        mode: track.mode,
        width: track.width,
        gapAfter: track.gapAfter,
        style: track.style,
        isGroupStart: true,
        isGroupEnd: true,
        groupSize: 1
      });
    }
  }
  return flat;
}

export function detectDelimitedColumn(byTip, column) {
  let multiRows = 0;
  let totalRows = 0;
  for (const row of byTip.values()) {
    const raw = row?.[column];
    if (raw == null) continue;
    const s = String(raw).trim();
    if (!s) continue;
    totalRows += 1;
    if (/[;,|]/.test(s)) multiRows += 1;
  }
  return totalRows > 0 && multiRows > 0;
}

export function splitDelimitedColumn(byTip, column, { maxColumns = 30, prefix = '' } = {}) {
  const counts = new Map();
  const perTip = new Map();
  for (const [tipId, row] of byTip.entries()) {
    const raw = row?.[column];
    if (raw == null) continue;
    const tokens = String(raw)
      .split(/[;,|]+/)
      .map(t => t.trim())
      .filter(Boolean);
    if (!tokens.length) continue;
    const uniq = new Set(tokens);
    perTip.set(tipId, uniq);
    for (const token of uniq) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, maxColumns))
    .map(([token]) => token);

  const createdColumns = [];
  for (const token of ranked) {
    const colName = prefix ? `${prefix}${token}` : token;
    createdColumns.push(colName);
    for (const [tipId, row] of byTip.entries()) {
      const set = perTip.get(tipId);
      row[colName] = set && set.has(token) ? '1' : '0';
    }
  }
  return { columns: createdColumns, totalUnique: counts.size };
}

export function sortMatrixColumns(columns, byTip, strategy = 'prevalence') {
  const list = [...columns];
  if (strategy === 'alpha') {
    return list.sort((a, b) => a.localeCompare(b));
  }
  const scores = new Map();
  for (const col of list) {
    let score = 0;
    for (const row of byTip.values()) {
      const raw = row?.[col];
      const b = parseBinary(raw);
      if (b === true) score += 1;
      else if (b === null) {
        const n = parseNumeric(raw);
        if (n !== null) score += n;
      }
    }
    scores.set(col, score);
  }
  return list.sort((a, b) => (scores.get(b) - scores.get(a)) || a.localeCompare(b));
}

export function summarizeCollapsedClade(tipIds, byTip, column, mode) {
  const total = tipIds.length;
  if (!total) return { kind: 'empty', total: 0 };
  if (mode === 'binary') {
    let present = 0, absent = 0, missing = 0;
    for (const id of tipIds) {
      const b = parseBinary(byTip.get(id)?.[column]);
      if (b === true) present += 1;
      else if (b === false) absent += 1;
      else missing += 1;
    }
    const known = present + absent;
    return {
      kind: 'binary',
      total,
      present,
      absent,
      missing,
      prevalence: known > 0 ? present / known : 0
    };
  }
  if (mode === 'continuous' || mode === 'bar') {
    let count = 0, sum = 0, min = Infinity, max = -Infinity;
    for (const id of tipIds) {
      const n = parseNumeric(byTip.get(id)?.[column]);
      if (n === null) continue;
      count += 1;
      sum += n;
      if (n < min) min = n;
      if (n > max) max = n;
    }
    if (!count) return { kind: 'empty', total };
    return { kind: 'numeric', total, count, mean: sum / count, min, max };
  }
  const counts = new Map();
  let nonEmpty = 0;
  for (const id of tipIds) {
    const raw = byTip.get(id)?.[column];
    if (raw == null || String(raw).trim() === '') continue;
    const key = String(raw).trim();
    nonEmpty += 1;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (!nonEmpty) return { kind: 'empty', total };
  const segments = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({ value, count, fraction: count / nonEmpty }));
  return { kind: 'categorical', total, nonEmpty, segments };
}
