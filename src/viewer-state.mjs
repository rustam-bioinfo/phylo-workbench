import { computeBranchColors } from './branch-style.mjs';
import {
  continuousColor, parseBinary, MISSING_COLOR, BINARY_PRESENT_COLOR, BINARY_ABSENT_COLOR
} from './palette.mjs';
import { LABEL_ID_VARIANT, LABEL_NONE, tipLabelText } from './labels.mjs';
import { resolveCategoryColor } from './annotations-ui.mjs';
import {
  createColumnTrack, defaultTrackWidth, defaultPolarThickness, flattenTracks
} from './tracks.mjs';

export const el = id => document.getElementById(id);

const canvas = el('canvas');
const rootingSelect = el('rooting');

export const dom = {
  scroll: el('scroll'),
  canvas,
  ctx: canvas.getContext('2d'),
  workbench: el('workbench'),
  dockToggle: el('dock-toggle'),
  modeRectBtn: el('mode-rect'),
  modePolarBtn: el('mode-polar'),
  modeUnrootedBtn: el('mode-unrooted'),
  ladderSelect: el('ladder'),
  rootingSelect,
  expandAllBtn: el('btn-expand-all'),
  customRootOption: rootingSelect.querySelector('option[value="custom"]'),
  rectLengths: el('rect-lengths'),
  alignTips: el('align-tips'),
  polarAlignTips: el('polar-align-tips'),
  colorBranchesToggle: el('color-branches'),
  supportToggle: el('support'),
  supportDotsToggle: el('support-dots'),
  supportMin: el('support-min'),
  supportMinWrap: el('support-min-wrap'),
  rectControls: el('rect-controls'),
  polarControls: el('polar-controls'),
  unrootedControls: el('unrooted-controls'),
  rotation: el('rotation'),
  sweep: el('sweep'),
  lengths: el('lengths'),
  unrootedRotation: el('unrooted-rotation'),
  unrootedLengths: el('unrooted-lengths'),
  zoom: el('zoom'),
  widthZoom: el('width-zoom'),
  fitButton: el('btn-fit'),
  svgButton: el('btn-svg'),
  saveButton: el('btn-save'),
  loadButton: el('btn-load'),
  stateInput: el('state-file'),
  pinButton: el('btn-pin'),
  clearPinsButton: el('btn-clear-pins'),
  trackList: el('track-list'),
  legendList: el('legend-list'),
  highlightList: el('highlight-list'),
  tipSearch: el('tip-search'),
  tipStatus: el('tip-status'),
  tipResults: el('tip-results'),
  inspector: el('inspector'),
  trackHead: el('track-head'),
  auditBtn: el('audit-btn'),
  trackHeadTree: el('th-tree'),
  trackHeadTip: el('th-tip'),
  trackHeadCols: el('th-cols'),
  tipLabelSelect: el('tip-label'),
  labelSizeInput: el('label-size'),
  tooltipEl: el('tooltip'),
  focusBanner: el('focus-banner'),
  focusLabel: el('focus-label'),
  focusBack: el('focus-back'),
  focusFull: el('focus-full'),
  tabButtons: [...document.querySelectorAll('.dock-tabs [role="tab"]')],
  tabPanels: [...document.querySelectorAll('.tab-panel')]
};

export const state = {
  layoutMode: 'rect',
  rect: { x: 0, top: 0, width: 1, stride: 20, fit: false },
  circle: { x: 0, y: 0, scale: 1 },
  unrootedCam: { x: 0, y: 0, scale: 1 },
  project: undefined,
  viewLayout: null,
  geometry: undefined,
  circularPath: null,
  circularTrackSprite: null,
  unrootedGeom: null,
  unrootedPath: null,
  frame: 0,
  drag: undefined,
  downAt: null,
  selected: '',
  matches: [],
  hits: new Set(),
  cursor: -1,
  focusedTip: '',
  variantsByTip: new Map(),
  tipsById: new Map(),
  activeTracks: [],
  trackSpecs: [],
  selectedTrackId: '',
  trackColors: new Map(),
  customColors: new Map(),
  trackStats: new Map(),
  trackModes: new Map(),
  trackRamps: new Map(),
  trackWidths: new Map(),
  trackRamp: 'viridis',
  expandedTrack: '',
  trackFilter: '',
  trackCache: [],
  cladeHighlights: new Map(),
  resolvedHighlights: [],
  branchColorMap: new Map(),
  pinnedVariants: [],
  pinColorMap: null,
  selection: null,
  selectionKind: '',
  rootSplit: [],
  collapsedKeys: new Set(),
  focusStack: [],
  tipLabelMode: LABEL_ID_VARIANT,
  labelSize: 12,
  headKey: '',
  hoverFrame: 0,
  hoverPos: null,
  hoverKey: null,
  cladeInfoCache: new WeakMap()
};

export const polar = () => state.layoutMode === 'polar';
export const unrooted = () => state.layoutMode === 'unrooted';
export const radial = () => polar() || unrooted();
export const radialCam = () => (polar() ? state.circle : state.unrootedCam);
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const formatNumber = n => String(Number(n.toPrecision(6)));
export const activeLayout = () => state.viewLayout ?? state.project?.layout ?? null;
export const isFocused = () => Boolean(state.project?.fullLayout && state.project.layout !== state.project.fullLayout);

export function trackWidthForMode(mode) {
  return defaultTrackWidth(mode);
}

export function rampForTrack(col) {
  return state.trackRamps.get(col) ?? state.trackRamp;
}

export function widthForTrack(col, mode) {
  return state.trackWidths.get(col) ?? trackWidthForMode(mode ?? state.trackModes.get(col) ?? 'categorical');
}

export function effectiveTrackSpecs() {
  if (state.trackSpecs.length) return state.trackSpecs;
  return state.activeTracks.map(col => {
    const mode = state.trackModes.get(col) ?? 'categorical';
    const custom = state.customColors.get(col);
    const customObj = custom ? Object.fromEntries(custom) : {};
    return createColumnTrack(col, {
      mode,
      width: widthForTrack(col, mode),
      style: {
        ramp: rampForTrack(col),
        presentColor: binaryPresentColor(col),
        customColors: customObj
      }
    });
  });
}

export function flatActiveTracks() {
  return flattenTracks(effectiveTrackSpecs());
}

export function polarTrackLayout(startRadius) {
  let cursor = startRadius;
  const flat = flatActiveTracks();
  const tracks = flat.map((spec, idx) => {
    const mode = state.trackCache[idx]?.mode ?? spec.mode;
    const thickness = mode === 'bar'
      ? clamp(spec.width * 0.55, 12, 48)
      : defaultPolarThickness(mode);
    const gap = spec.kind === 'matrix' && !spec.isGroupEnd
      ? clamp(spec.gapAfter, 0.5, 4)
      : (mode === 'bar' ? 4 : 2.5);
    const rInner = cursor;
    const rCenter = rInner + thickness * 0.5;
    cursor += thickness + gap;
    return { idx, col: spec.column, mode, rInner, thickness, rCenter };
  });
  return { tracks, totalSpan: Math.max(0, cursor - startRadius) };
}

export function binaryPresentColor(col) {
  return state.customColors.get(col)?.get('present') ?? BINARY_PRESENT_COLOR;
}

export function visibleRowForTip(id) {
  const tip = state.tipsById.get(id);
  if (!tip) return null;
  return state.viewLayout ? (state.viewLayout.visibleByTip.get(tip) ?? null) : tip;
}

export function collapsedLabel(p) {
  return p.node.name ? `${p.node.name} [${p.tipCount} tips]` : `Collapsed clade [${p.tipCount} tips]`;
}

export function tipLabel(p) {
  if (state.tipLabelMode === LABEL_NONE) return '';
  const id = p.node.name;
  return tipLabelText(state.tipLabelMode, id, state.project.metadata.byTip.get(id), state.variantsByTip.get(id));
}

export function colorForCell(col, rawValue, styleOverride = null) {
  if (rawValue == null || rawValue === '') return MISSING_COLOR;
  const mode = state.trackModes.get(col);
  if (mode === 'binary') {
    const b = parseBinary(rawValue);
    if (b === true) return styleOverride?.presentColor ?? binaryPresentColor(col);
    if (b === false) return styleOverride?.absentColor ?? BINARY_ABSENT_COLOR;
    return MISSING_COLOR;
  }
  if (mode === 'continuous' || mode === 'bar') {
    const stats = state.trackStats.get(col);
    const ramp = styleOverride?.ramp ?? rampForTrack(col);
    if (stats) return continuousColor(rawValue, stats.min, stats.max, ramp);
  }
  if (styleOverride?.customColors && styleOverride.customColors[rawValue]) {
    return styleOverride.customColors[rawValue];
  }
  return resolveCategoryColor(col, rawValue, state.trackColors, state.customColors, MISSING_COLOR);
}

export function rebuildBranchColors() {
  const layout = activeLayout();
  const flat = flatActiveTracks();
  if (!state.project || !layout || !dom.colorBranchesToggle.checked || !flat.length) {
    state.branchColorMap = new Map();
    return;
  }
  const first = flat[0];
  const byTip = state.project.metadata.byTip;
  state.branchColorMap = computeBranchColors(layout, id => {
    const raw = byTip.get(id)?.[first.column];
    if (raw == null || raw === '') return null;
    const c = colorForCell(first.column, raw, first.style);
    return c === MISSING_COLOR ? null : c;
  });
}
