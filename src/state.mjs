import { sanitizeCustomColors } from './annotations-ui.mjs';
import { TRACK_MODES } from './palette.mjs';
import { normalizeTracks, migrateLegacyTracks } from './tracks.mjs';

export const STATE_VERSION = 1;

export function serializeState(state) {
  return `${JSON.stringify({ ...state, app: 'phylo-workbench', version: STATE_VERSION }, null, 2)}\n`;
}

export function parseState(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('Workspace file is not valid JSON'); }
  if (!raw || typeof raw !== 'object' || raw.app !== 'phylo-workbench') throw new Error('Not a Phylo Workbench workspace file');
  if (raw.version !== STATE_VERSION) throw new Error(`Unsupported workspace version: ${raw.version}`);
  const str = value => (typeof value === 'string' ? value : '');
  const strs = value => (Array.isArray(value) ? value.filter(item => typeof item === 'string') : []);
  const num = (value, low, high, fallback) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback);
  const view = raw.view && typeof raw.view === 'object' ? raw.view : {};
  const rootSplit = strs(view.rootSplit);
  let rooting = ['input', 'midpoint', 'custom'].includes(view.rooting) ? view.rooting : (view.midpoint === true ? 'midpoint' : 'input');
  if (rooting === 'custom' && !rootSplit.length) rooting = 'input';
  const layout = ['rect', 'polar', 'unrooted'].includes(view.layout) ? view.layout : 'rect';
  const trackModes = {};
  if (raw.trackModes && typeof raw.trackModes === 'object') {
    for (const [k, v] of Object.entries(raw.trackModes)) {
      if (TRACK_MODES.includes(v)) trackModes[k] = v;
    }
  }
  const trackRamp = ['viridis', 'blues', 'magma'].includes(raw.trackRamp) ? raw.trackRamp : 'viridis';
  const customColors = sanitizeCustomColors(raw.customColors);
  const tracks = strs(raw.tracks);
  const trackSpecs = Array.isArray(raw.trackSpecs)
    ? normalizeTracks(raw.trackSpecs)
    : migrateLegacyTracks({ tracks, trackModes, trackRamp, customColors });
  const highlights = [];
  if (Array.isArray(raw.highlights)) {
    for (const h of raw.highlights) {
      if (!h || typeof h !== 'object' || typeof h.key !== 'string') continue;
      const color = typeof h.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(h.color) ? h.color : '#fbbf24';
      highlights.push({ key: h.key, color, label: str(h.label).slice(0, 60) });
    }
  }
  return {
    idColumn: str(raw.idColumn),
    variantColumn: str(raw.variantColumn),
    tracks,
    trackModes,
    trackRamp,
    trackSpecs,
    customColors,
    highlights,
    pinned: strs(raw.pinned).slice(0, 10),
    selectedVariant: str(raw.selectedVariant),
    view: {
      layout,
      order: ['none', 'desc', 'asc'].includes(view.order) ? view.order : 'none',
      rooting,
      rootSplit,
      collapsed: strs(view.collapsed),
      rectLengths: view.rectLengths !== false,
      alignTips: view.alignTips === true,
      colorBranches: view.colorBranches === true,
      support: view.support === true,
      supportDots: view.supportDots === true,
      minSupport: num(view.minSupport, -Infinity, Infinity, 70),
      rotation: num(view.rotation, 0, 360, 0),
      sweep: num(view.sweep, 90, 360, 360),
      useLengths: view.useLengths !== false,
      stride: num(view.stride, 0.001, 80, 20),
      width: num(view.width, 1, 16, 1),
      circleScale: num(view.circleScale, 0.25, 32, 1),
      tipLabel: typeof view.tipLabel === 'string' && view.tipLabel.length > 0 && view.tipLabel.length <= 200 ? view.tipLabel : 'id-variant',
      labelSize: num(view.labelSize, 6, 24, 12)
    }
  };
}
