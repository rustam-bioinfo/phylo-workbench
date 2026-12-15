export const PALETTE = [
  '#0072B2',
  '#E69F00',
  '#009E73',
  '#CC79A7',
  '#D55E00',
  '#56B4E9',
  '#F0E442',
  '#332288',
  '#882255',
  '#44AA99'
];

export const MISSING_COLOR = '#d8e0ea';
export const OTHER_COLOR = '#7a8a9e';
export const BINARY_PRESENT_COLOR = '#1f5a78';
export const BINARY_ABSENT_COLOR = '#eef2f6';
export const TRACK_MODES = ['categorical', 'binary', 'continuous', 'bar', 'text'];

export const RAMPS = {
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37]
  ],
  blues: [
    [239, 243, 255],
    [189, 215, 231],
    [107, 174, 214],
    [49, 130, 189],
    [8, 81, 156]
  ],
  magma: [
    [0, 0, 4],
    [81, 18, 124],
    [183, 55, 121],
    [252, 137, 97],
    [252, 253, 191]
  ],
  rdbu: [
    [33, 102, 172],
    [146, 197, 222],
    [247, 247, 247],
    [244, 165, 130],
    [178, 24, 43]
  ]
};

const toHex = ([r, g, b]) => `#${[r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

export function assignColors(values) {
  const colors = new Map();
  let index = 0;
  for (const value of values) {
    if (value == null || value === '' || colors.has(value)) continue;
    colors.set(value, index < PALETTE.length ? PALETTE[index] : OTHER_COLOR);
    index += 1;
  }
  return colors;
}

export function parseNumeric(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = /^[+-]?\d+,\d+(?:[eE][+-]?\d+)?$/.test(trimmed)
    ? trimmed.replace(',', '.')
    : trimmed;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

const BINARY_TRUE = new Set(['1', 'true', 'yes', 'y', '+', 'present', 'pos', 'positive']);
const BINARY_FALSE = new Set(['0', 'false', 'no', 'n', '-', 'absent', 'neg', 'negative']);

export function parseBinary(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  if (!lower) return null;
  if (BINARY_TRUE.has(lower)) return true;
  if (BINARY_FALSE.has(lower)) return false;
  return null;
}

export function analyzeNumericColumn(values) {
  let nonEmpty = 0, numeric = 0, min = Infinity, max = -Infinity;
  const distinct = new Set();
  for (const raw of values) {
    if (raw == null || String(raw).trim() === '') continue;
    nonEmpty += 1;
    const n = parseNumeric(raw);
    if (n !== null) {
      numeric += 1;
      if (n < min) min = n;
      if (n > max) max = n;
      distinct.add(n);
    }
  }
  const isNumeric = nonEmpty > 0 && distinct.size >= 2 && (numeric / nonEmpty) >= 0.8;
  return { isNumeric, min: numeric ? min : 0, max: numeric ? max : 0, count: numeric };
}

export function analyzeColumn(values) {
  let nonEmpty = 0, numeric = 0, binary = 0, presentCount = 0, absentCount = 0;
  let min = Infinity, max = -Infinity;
  const distinct = new Set();
  for (const raw of values) {
    if (raw == null || String(raw).trim() === '') continue;
    nonEmpty += 1;
    const b = parseBinary(raw);
    if (b !== null) {
      binary += 1;
      if (b) presentCount += 1;
      else absentCount += 1;
    }
    const n = parseNumeric(raw);
    if (n !== null) {
      numeric += 1;
      if (n < min) min = n;
      if (n > max) max = n;
      distinct.add(n);
    }
  }
  const isBinary = nonEmpty > 0 && (binary / nonEmpty) >= 0.9;
  const isNumeric = !isBinary && nonEmpty > 0 && distinct.size >= 2 && (numeric / nonEmpty) >= 0.8;
  const defaultMode = isBinary ? 'binary' : (isNumeric ? 'continuous' : 'categorical');
  return {
    isBinary,
    isNumeric: isNumeric || (isBinary && numeric === binary && distinct.size >= 2),
    min: numeric ? min : 0,
    max: numeric ? max : 0,
    count: numeric,
    presentCount,
    absentCount,
    defaultMode
  };
}

export function continuousColor(value, min, max, rampName = 'viridis', scale = 'linear') {
  const n = parseNumeric(value);
  if (n === null) return MISSING_COLOR;
  const stops = RAMPS[rampName] ?? RAMPS.viridis;
  let rawT = 0.5;
  if (max > min) {
    if (scale === 'log10') {
      const shift = Math.min(0, min);
      const lo = Math.log10(min - shift + 1);
      const hi = Math.log10(max - shift + 1);
      const v = Math.log10(Math.max(0, n - shift) + 1);
      rawT = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0.5;
    } else {
      rawT = Math.max(0, Math.min(1, (n - min) / (max - min)));
    }
  }
  const t = Math.round(rawT * 63) / 63;
  const scaled = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(scaled));
  const f = scaled - i;
  const a = stops[i], b = stops[i + 1];
  return toHex([
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f
  ]);
}

export function rampHexStops(rampName = 'viridis') {
  return (RAMPS[rampName] ?? RAMPS.viridis).map(toHex);
}
