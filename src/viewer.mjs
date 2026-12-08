import { importProject, attachMetadata, previewTableHeaders } from './import.mjs';
import { layoutTree } from './layout.mjs';
import { circularGeometry } from './circular.mjs';
import { unrootedGeometry } from './unrooted.mjs';
import { findTips } from './tip-search.mjs';
import { ladderize, midpointRoot, rerootAtSplit, parseSupport, niceScaleBar } from './tree-ops.mjs';
import { cladeKey, collapseLayout, focusLayout, resolveHighlights } from './clade-view.mjs';
import { computeBranchColors, supportMarkerStyle } from './branch-style.mjs';
import { assignColors, analyzeNumericColumn, continuousColor, rampHexStops, MISSING_COLOR, OTHER_COLOR } from './palette.mjs';
import { hitRect, hitPolar, hitUnrooted } from './hit-test.mjs';
import { cladeTipIds, cladeTsv, cladeNewick } from './export.mjs';
import { buildSvg } from './svg-export.mjs';
import { serializeState, parseState } from './state.mjs';
import {
  LABEL_ID, LABEL_ID_VARIANT, LABEL_NONE, labelModeForColumn, normalizeLabelMode, tipLabelText, labelModeTitle,
  tooltipLines, radialLabelPlacement, labelsFit, headerHeight, trackHeaderSpecs, tipTitleLeft, ringIndexAt
} from './labels.mjs';
import { resolveCategoryColor, circularCladeLabelPlacement } from './annotations-ui.mjs';

const el = id => document.getElementById(id);
const scroll = el('scroll'), canvas = el('canvas'), ctx = canvas.getContext('2d');
const workbench = el('workbench'), dockToggle = el('dock-toggle');
const modeRectBtn = el('mode-rect'), modePolarBtn = el('mode-polar'), modeUnrootedBtn = el('mode-unrooted');
const ladderSelect = el('ladder'), rootingSelect = el('rooting'), expandAllBtn = el('btn-expand-all');
const customRootOption = rootingSelect.querySelector('option[value="custom"]');
const rectLengths = el('rect-lengths'), alignTips = el('align-tips'), polarAlignTips = el('polar-align-tips');
const colorBranchesToggle = el('color-branches');
const supportToggle = el('support'), supportDotsToggle = el('support-dots'), supportMin = el('support-min'), supportMinWrap = el('support-min-wrap');
const rectControls = el('rect-controls'), polarControls = el('polar-controls'), unrootedControls = el('unrooted-controls');
const rotation = el('rotation'), sweep = el('sweep'), lengths = el('lengths');
const unrootedRotation = el('unrooted-rotation'), unrootedLengths = el('unrooted-lengths');
const zoom = el('zoom'), widthZoom = el('width-zoom');
const fitButton = el('btn-fit'), svgButton = el('btn-svg'), saveButton = el('btn-save'), loadButton = el('btn-load');
const stateInput = el('state-file');
const pinButton = el('btn-pin'), clearPinsButton = el('btn-clear-pins');
const trackList = el('track-list'), legendList = el('legend-list'), highlightList = el('highlight-list');
const tipSearch = el('tip-search'), tipStatus = el('tip-status'), tipResults = el('tip-results');
const inspector = el('inspector'), trackHead = el('track-head'), auditBtn = el('audit-btn');
const trackHeadTree = el('th-tree'), trackHeadTip = el('th-tip'), trackHeadCols = el('th-cols');
const tipLabelSelect = el('tip-label'), labelSizeInput = el('label-size'), tooltipEl = el('tooltip');
const focusBanner = el('focus-banner'), focusLabel = el('focus-label'), focusBack = el('focus-back'), focusFull = el('focus-full');
const tabButtons = [...document.querySelectorAll('.dock-tabs [role="tab"]')];
const tabPanels = [...document.querySelectorAll('.tab-panel')];

let layoutMode = 'rect';
const polar = () => layoutMode === 'polar';
const unrooted = () => layoutMode === 'unrooted';
const radial = () => polar() || unrooted();
const rect = { x: 0, top: 0, width: 1, stride: 20, fit: false };
const circle = { x: 0, y: 0, scale: 1 };
const unrootedCam = { x: 0, y: 0, scale: 1 };
const radialCam = () => (polar() ? circle : unrootedCam);
let project, viewLayout = null, geometry, circularPath = null, circularTrackSprite = null, unrootedGeom = null, unrootedPath = null;
let frame = 0, drag, downAt = null, selected = '', matches = [], hits = new Set(), cursor = -1, focusedTip = '';
let variantsByTip = new Map(), tipsById = new Map();
let activeTracks = [], trackColors = new Map(), customColors = new Map(), trackStats = new Map(), trackModes = new Map(), trackRamp = 'viridis', trackCache = [];
let cladeHighlights = new Map(), resolvedHighlights = [], branchColorMap = new Map();
let pinnedVariants = [], pinColorMap = null, selection = null, selectionKind = '';
let rootSplit = [], collapsedKeys = new Set(), focusStack = [];
let tipLabelMode = LABEL_ID_VARIANT, labelSize = 12, headKey = '';
let hoverFrame = 0, hoverPos = null, hoverKey = null, cladeInfoCache = new WeakMap();
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const formatNumber = n => String(Number(n.toPrecision(6)));
const activeLayout = () => viewLayout ?? project?.layout ?? null;
const isFocused = () => Boolean(project?.fullLayout && project.layout !== project.fullLayout);
const visibleRowForTip = id => {
  const tip = tipsById.get(id);
  if (!tip) return null;
  return viewLayout ? (viewLayout.visibleByTip.get(tip) ?? null) : tip;
};

function collapsedLabel(p) {
  return p.node.name ? `${p.node.name} [${p.tipCount} tips]` : `Collapsed clade [${p.tipCount} tips]`;
}
function tipLabel(p) {
  if (tipLabelMode === LABEL_NONE) return '';
  const id = p.node.name;
  return tipLabelText(tipLabelMode, id, project.metadata.byTip.get(id), variantsByTip.get(id));
}
function renderLabelOptions() {
  const cols = project?.metadata.columns ?? [];
  tipLabelSelect.replaceChildren(
    new Option('Tip ID \u00b7 Variant', LABEL_ID_VARIANT),
    new Option('Tip ID', LABEL_ID),
    new Option('No labels', LABEL_NONE),
    ...cols.map(col => new Option(`Column: ${col}`, labelModeForColumn(col)))
  );
  tipLabelMode = normalizeLabelMode(tipLabelMode, cols);
  tipLabelSelect.value = tipLabelMode;
  headKey = '';
}

function colorForCell(col, rawValue) {
  if (rawValue == null || rawValue === '') return MISSING_COLOR;
  if (trackModes.get(col) === 'continuous') {
    const stats = trackStats.get(col);
    if (stats) return continuousColor(rawValue, stats.min, stats.max, trackRamp);
  }
  return resolveCategoryColor(col, rawValue, trackColors, customColors, MISSING_COLOR);
}

function rebuildBranchColors() {
  const layout = activeLayout();
  if (!project || !layout || !colorBranchesToggle.checked || !activeTracks.length) {
    branchColorMap = new Map();
    return;
  }
  const col = activeTracks[0];
  const byTip = project.metadata.byTip;
  branchColorMap = computeBranchColors(layout, id => {
    const raw = byTip.get(id)?.[col];
    if (raw == null || raw === '') return null;
    const c = colorForCell(col, raw);
    return c === MISSING_COLOR ? null : c;
  });
}

function setTab(name) {
  for (const btn of tabButtons) {
    const active = btn.dataset.tab === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  for (const panel of tabPanels) {
    panel.hidden = panel.dataset.panel !== name;
  }
}
for (const btn of tabButtons) btn.onclick = () => setTab(btn.dataset.tab);

function toggleDock(forceOpen) {
  const collapsed = forceOpen === true ? false : !workbench.classList.contains('dock-collapsed');
  workbench.classList.toggle('dock-collapsed', collapsed);
  dockToggle.textContent = collapsed ? 'Show panel' : 'Hide panel';
  schedule();
}
dockToggle.onclick = () => toggleDock();

function setMode(next) {
  layoutMode = ['rect', 'polar', 'unrooted'].includes(next) ? next : 'rect';
  modeRectBtn.classList.toggle('active', layoutMode === 'rect');
  modePolarBtn.classList.toggle('active', layoutMode === 'polar');
  modeUnrootedBtn.classList.toggle('active', layoutMode === 'unrooted');
  drag = undefined;
  hideTooltip();
  syncMode();
  if (rect.fit && !radial()) fitRect();
}
modeRectBtn.onclick = () => setMode('rect');
modePolarBtn.onclick = () => setMode('polar');
modeUnrootedBtn.onclick = () => setMode('unrooted');

async function populateColumns(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const { headers } = previewTableHeaders(text);
    const idSelect = el('id'), variantSelect = el('variant');
    idSelect.replaceChildren(...headers.map(h => new Option(h, h)));
    variantSelect.replaceChildren(new Option('(none)', ''), ...headers.map(h => new Option(h, h)));
    const defaultId = headers.find(h => /^(id|tip|genome|accession|sample|strain|name)$/i.test(h)) ?? headers[0];
    const defaultVariant = headers.find(h => h !== defaultId && /^(variant|allele|cluster|lineage|type|group)$/i.test(h)) ?? '';
    idSelect.value = defaultId;
    variantSelect.value = defaultVariant;
  } catch (error) {
    el('report').textContent = `Table header error: ${error.message}`;
  }
}

function renderAudit(annotations) {
  if (!project?.hasMetadata) { auditBtn.hidden = true; return; }
  const summary = el('audit-summary'), body = el('audit-body');
  const hasVariant = Boolean(project.variantColumn);
  const totalTips = project.fullLayout?.tips.length ?? project.layout.tips.length;
  const matchedTips = totalTips - annotations.unmatched.length;
  const groups = [
    ['Unmatched tips', annotations.unmatched],
    ...(hasVariant ? [['Empty variants', annotations.missing]] : []),
    ['Unused metadata IDs', annotations.unused]
  ];
  const totalIssues = groups.reduce((sum, [, items]) => sum + items.length, 0);
  auditBtn.hidden = false;
  auditBtn.textContent = totalIssues ? `Audit (${totalIssues})` : 'Audit (OK)';
  summary.textContent = totalIssues
    ? `${matchedTips} / ${totalTips} tips matched. ${totalIssues} items to review across tips and metadata.`
    : `${matchedTips} / ${totalTips} tips matched.${hasVariant ? ' All tips matched with non-empty variants.' : ''}`;
  body.replaceChildren(...groups.map(([title, items]) => {
    const box = document.createElement('div');
    box.className = 'audit-group';
    const head = document.createElement('div');
    head.className = 'audit-head';
    const heading = document.createElement('span');
    heading.textContent = `${title} (${items.length})`;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy IDs';
    copy.disabled = !items.length;
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(items.join('\n'));
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy IDs'; }, 1200);
      } catch {
        copy.textContent = 'Copy failed';
      }
    };
    head.append(heading, copy);
    const list = document.createElement('ul');
    list.className = 'audit-list';
    const preview = items.slice(0, 100);
    for (const item of preview) {
      const li = document.createElement('li');
      li.textContent = item;
      list.append(li);
    }
    if (items.length > preview.length) {
      const more = document.createElement('li');
      more.textContent = `... and ${items.length - preview.length} more`;
      list.append(more);
    }
    if (!items.length) {
      const none = document.createElement('li');
      none.textContent = 'None';
      list.append(none);
    }
    box.append(head, list);
    return box;
  }));
}

function buildTrackColors() {
  trackColors = new Map();
  trackStats = new Map();
  trackModes = new Map();
  if (!project) return;
  for (const col of project.metadata.columns) {
    const map = project.metadata.valuesByColumn.get(col);
    const sorted = [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([v]) => v);
    trackColors.set(col, assignColors(sorted));
    const values = [];
    for (const row of project.metadata.byTip.values()) values.push(row[col]);
    const stats = analyzeNumericColumn(values);
    trackStats.set(col, stats);
    trackModes.set(col, stats.isNumeric ? 'continuous' : 'categorical');
  }
}

function rebuildTrackCache() {
  circularTrackSprite = null;
  const layout = activeLayout();
  if (!project || !layout || !activeTracks.length) { trackCache = []; rebuildBranchColors(); return; }
  const rows = layout.tips;
  const byTip = project.metadata.byTip;
  trackCache = activeTracks.map(col => {
    const colors = new Array(rows.length);
    const runsByColor = new Map();
    let runColor = null, runStart = 0, runCount = 0;
    const flush = () => {
      if (!runCount) return;
      let list = runsByColor.get(runColor);
      if (!list) { list = []; runsByColor.set(runColor, list); }
      list.push({ start: runStart, count: runCount });
    };
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const color = row.collapsedKey ? MISSING_COLOR : colorForCell(col, byTip.get(row.node.name)?.[col]);
      colors[i] = color;
      if (color === runColor) {
        runCount += 1;
      } else {
        flush();
        runColor = color;
        runStart = i;
        runCount = 1;
      }
    }
    flush();
    return { col, colors, runsByColor };
  });
  rebuildBranchColors();
}

function ensureCircularTrackSprite(geom, base, trackCount, ringGap) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  if (circularTrackSprite && Math.abs(circularTrackSprite.base - base) < 2 && circularTrackSprite.dpr === dpr) {
    return circularTrackSprite;
  }
  const outer = base + 4 + (trackCount - 1) * ringGap + 8;
  const logicalSize = Math.ceil(outer * 2);
  const pixelSize = Math.min(2048, Math.max(64, Math.ceil(logicalSize * dpr)));
  const scale = pixelSize / logicalSize;
  const half = pixelSize / 2;
  const off = document.createElement('canvas');
  off.width = pixelSize;
  off.height = pixelSize;
  const octx = off.getContext('2d');
  octx.lineWidth = 4.5 * scale;
  for (let t = 0; t < trackCount; t += 1) {
    const rTrack = (base + 4 + t * ringGap) * scale;
    for (const [color, runs] of trackCache[t].runsByColor) {
      octx.strokeStyle = color;
      octx.beginPath();
      for (const run of runs) {
        const a0 = geom.start + run.start * geom.step;
        const a1 = geom.start + (run.start + run.count) * geom.step;
        octx.moveTo(half + rTrack * Math.cos(a0), half + rTrack * Math.sin(a0));
        octx.arc(half, half, rTrack, a0, a1);
      }
      octx.stroke();
    }
  }
  circularTrackSprite = { canvas: off, logicalHalf: logicalSize / 2, base, dpr };
  return circularTrackSprite;
}

function drawCircularTracksCulled(geom, ring, trackCount, ringGap, cx, cy, w, h) {
  const n = geom.tips.length;
  if (!n) return;
  const blockSize = 64;
  const rOuter = ring + 4 + (trackCount - 1) * ringGap;
  const visibleBlocks = [];
  for (let b0 = 0; b0 < n; b0 += blockSize) {
    const b1 = Math.min(n, b0 + blockSize);
    const a0 = geom.start + b0 * geom.step;
    const a1 = geom.start + b1 * geom.step;
    const am = (a0 + a1) * 0.5;
    const halfSpan = Math.min(Math.PI * 0.5, (a1 - a0) * 0.5);
    const rBound = 2 * rOuter * Math.sin(halfSpan) + trackCount * ringGap + 16;
    const bx = cx + rOuter * Math.cos(am);
    const by = cy + rOuter * Math.sin(am);
    if (bx + rBound < 0 || bx - rBound > w || by + rBound < 0 || by - rBound > h) continue;
    visibleBlocks.push([b0, b1]);
  }
  if (!visibleBlocks.length) return;
  ctx.lineWidth = 4.5;
  for (let t = 0; t < trackCount; t += 1) {
    const rTrack = ring + 4 + t * ringGap;
    const colors = trackCache[t].colors;
    const runsByColor = new Map();
    for (const [b0, b1] of visibleBlocks) {
      let runStart = b0, runColor = colors[b0];
      for (let i = b0 + 1; i <= b1; i += 1) {
        const c = i < b1 ? colors[i] : null;
        if (c !== runColor) {
          let list = runsByColor.get(runColor);
          if (!list) { list = []; runsByColor.set(runColor, list); }
          list.push(runStart, i);
          runStart = i;
          runColor = c;
        }
      }
    }
    for (const [color, pairs] of runsByColor) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let k = 0; k < pairs.length; k += 2) {
        const a0 = geom.start + pairs[k] * geom.step;
        const a1 = geom.start + pairs[k + 1] * geom.step;
        ctx.moveTo(cx + rTrack * Math.cos(a0), cy + rTrack * Math.sin(a0));
        ctx.arc(cx, cy, rTrack, a0, a1);
      }
      ctx.stroke();
    }
  }
}

function renderTracks() {
  if (!project || !project.metadata.columns.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No metadata loaded. Drop a TSV/CSV or open project to attach metadata.';
    trackList.replaceChildren(empty);
    return;
  }
  const nodes = [];
  const hasContinuous = activeTracks.some(col => trackModes.get(col) === 'continuous');
  if (hasContinuous) {
    const rampField = document.createElement('label');
    rampField.className = 'field';
    rampField.textContent = 'Continuous ramp';
    const sel = document.createElement('select');
    for (const [val, label] of [['viridis', 'Viridis'], ['blues', 'Blues'], ['magma', 'Magma']]) {
      sel.append(new Option(label, val));
    }
    sel.value = trackRamp;
    sel.onchange = () => {
      trackRamp = sel.value;
      rebuildTrackCache();
      renderLegend();
      schedule();
    };
    rampField.append(sel);
    nodes.push(rampField);
  }
  for (const col of project.metadata.columns) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;';
    const label = document.createElement('label');
    label.className = 'track-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = activeTracks.includes(col);
    cb.onchange = () => {
      if (cb.checked) {
        if (!activeTracks.includes(col)) activeTracks.push(col);
      } else {
        activeTracks = activeTracks.filter(c => c !== col);
      }
      rebuildTrackCache();
      renderTracks();
      renderLegend();
      schedule();
    };
    label.append(cb, col);
    row.append(label);
    if (trackStats.get(col)?.isNumeric) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCont = trackModes.get(col) === 'continuous';
      btn.textContent = isCont ? 'Num' : 'Cat';
      btn.title = 'Toggle Continuous / Categorical scale';
      btn.style.cssText = 'padding:1px 6px;font-size:11px;';
      btn.onclick = () => {
        trackModes.set(col, isCont ? 'categorical' : 'continuous');
        rebuildTrackCache();
        renderTracks();
        renderLegend();
        schedule();
      };
      row.append(btn);
    }
    nodes.push(row);
  }
  trackList.replaceChildren(...nodes);
}

function renderHighlightsList() {
  if (!highlightList) return;
  if (!cladeHighlights.size) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No clade highlights. Click an internal branch to add one.';
    highlightList.replaceChildren(empty);
    return;
  }
  const byKey = new Map(resolvedHighlights.map(h => [h.key, h]));
  const rows = [];
  for (const [key, item] of cladeHighlights) {
    const resolved = byKey.get(key);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;';
    const left = document.createElement('button');
    left.type = 'button';
    left.style.cssText = 'display:flex;align-items:center;gap:6px;flex:1;min-width:0;text-align:left;padding:3px 6px;font-size:12px;';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = item.color;
    const text = document.createElement('span');
    text.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    const count = resolved ? `${resolved.maxY - resolved.minY + 1} tips` : 'hidden';
    text.textContent = item.label ? `${item.label} (${count})` : `Clade (${count})`;
    left.append(sw, text);
    left.disabled = !resolved;
    left.onclick = () => {
      if (resolved?.point) inspect({ kind: 'clade', point: resolved.point });
    };
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '\u00d7';
    del.title = 'Remove highlight';
    del.style.cssText = 'padding:1px 6px;font-size:12px;';
    del.onclick = () => {
      cladeHighlights.delete(key);
      resolvedHighlights = resolveHighlights(activeLayout(), cladeHighlights);
      renderHighlightsList();
      schedule();
    };
    row.append(left, del);
    rows.push(row);
  }
  highlightList.replaceChildren(...rows);
}

function renderLegend() {
  pinColorMap = pinnedVariants.length ? assignColors(pinnedVariants) : null;
  const nodes = [];
  if (pinnedVariants.length) {
    const title = document.createElement('div');
    title.textContent = 'Pinned variants';
    title.style.fontWeight = '600';
    nodes.push(title);
    for (const v of pinnedVariants) {
      const row = document.createElement('div');
      row.className = 'legend-item';
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = pinColorMap.get(v);
      const label = document.createElement('span');
      label.textContent = v;
      row.append(sw, label);
      nodes.push(row);
    }
  }
  for (const col of activeTracks) {
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:4px;font-weight:600;';
    const title = document.createElement('span');
    title.textContent = col;
    head.append(title);
    if (customColors.get(col)?.size) {
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.textContent = 'Reset';
      reset.style.cssText = 'padding:0 5px;font-size:10px;font-weight:400;';
      reset.onclick = () => {
        customColors.delete(col);
        rebuildTrackCache();
        renderLegend();
        schedule();
      };
      head.append(reset);
    }
    nodes.push(head);
    if (trackModes.get(col) === 'continuous') {
      const stats = trackStats.get(col);
      const bar = document.createElement('div');
      bar.style.cssText = `height:10px;border-radius:2px;border:1px solid rgba(0,0,0,0.12);background:linear-gradient(90deg, ${rampHexStops(trackRamp).join(',')});`;
      const ticks = document.createElement('div');
      ticks.style.cssText = 'display:flex;justify-content:space-between;font-size:11px;color:#52677d;';
      const minSpan = document.createElement('span');
      minSpan.textContent = formatNumber(stats.min);
      const maxSpan = document.createElement('span');
      maxSpan.textContent = formatNumber(stats.max);
      ticks.append(minSpan, maxSpan);
      nodes.push(bar, ticks);
    } else {
      const colorMap = trackColors.get(col) ?? new Map();
      let count = 0;
      for (const [val] of colorMap) {
        if (count >= 10) break;
        const currentColor = resolveCategoryColor(col, val, trackColors, customColors, MISSING_COLOR);
        const row = document.createElement('div');
        row.className = 'legend-item';
        const picker = document.createElement('input');
        picker.type = 'color';
        picker.value = currentColor;
        picker.title = `Change color for ${val}`;
        picker.style.cssText = 'width:15px;height:15px;padding:0;border:0;background:transparent;cursor:pointer;flex:none;';
        picker.onchange = () => {
          let map = customColors.get(col);
          if (!map) { map = new Map(); customColors.set(col, map); }
          map.set(val, picker.value.toLowerCase());
          rebuildTrackCache();
          renderLegend();
          schedule();
        };
        const label = document.createElement('span');
        label.textContent = val;
        row.append(picker, label);
        nodes.push(row);
        count += 1;
      }
      if (colorMap.size > 10) {
        const more = document.createElement('div');
        more.className = 'muted';
        more.style.fontSize = '11px';
        more.textContent = `+ ${colorMap.size - 10} more`;
        nodes.push(more);
      }
    }
  }
  if (!nodes.length) {
    const empty = document.createElement('span');
    empty.className = 'muted';
    empty.textContent = 'No active tracks or pins.';
    nodes.push(empty);
  }
  legendList.replaceChildren(...nodes);
  clearPinsButton.disabled = !pinnedVariants.length;
}

function assignFile(input, file) {
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
}

document.body.addEventListener('dragover', event => {
  event.preventDefault();
  document.body.classList.add('drop-active');
});
document.body.addEventListener('dragleave', event => {
  if (event.relatedTarget === null) document.body.classList.remove('drop-active');
});
document.body.addEventListener('drop', async event => {
  event.preventDefault();
  document.body.classList.remove('drop-active');
  const files = [...(event.dataTransfer?.files ?? [])];
  if (!files.length) return;
  let assigned = false;
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (/\.(nwk|newick|tree|treefile|tre|nex|nexus)$/.test(lower)) {
      assignFile(el('tree'), file); assigned = true;
    } else if (/\.(tsv|csv|txt)$/.test(lower)) {
      assignFile(el('table'), file); await populateColumns(file); assigned = true;
    }
  }
  if (assigned) el('project').showPopover();
});

function clearSelection() {
  selection = null; selectionKind = ''; focusedTip = '';
  const hint = document.createElement('p');
  hint.className = 'muted';
  hint.textContent = 'Click any tip or internal branch on the canvas to inspect metadata and export clades.';
  inspector.replaceChildren(hint);
  schedule();
}

function rootedTree() {
  const rooting = rootingSelect.value;
  if (rooting === 'midpoint') return midpointRoot(project.root);
  if (rooting === 'custom' && rootSplit.length) return rerootAtSplit(project.root, rootSplit);
  return project.root;
}

function rebuildViewLayout() {
  if (!project) return;
  viewLayout = collapseLayout(project.layout, collapsedKeys);
  resolvedHighlights = resolveHighlights(viewLayout, cladeHighlights);
  renderHighlightsList();
  expandAllBtn.disabled = !collapsedKeys.size;
  geometry = undefined; circularPath = null; circularTrackSprite = null; unrootedGeom = null; unrootedPath = null;
  rebuildTrackCache();
  clearSelection();
  syncRows(rect.top);
  schedule();
}

function updateFocusBanner() {
  const focused = isFocused();
  focusBanner.hidden = !focused;
  if (!focused) return;
  const name = project.layout.nodes[0].node.name;
  const level = focusStack.length > 1 ? ` (level ${focusStack.length})` : '';
  focusLabel.textContent = `Focused on ${name ? `${name} \u00b7 ` : ''}${project.layout.tips.length} tips${level}`;
  focusBack.hidden = focusStack.length < 2;
}

function rebuildLayout() {
  if (!project) return;
  let tree = rootedTree();
  if (ladderSelect.value !== 'none') tree = ladderize(tree, ladderSelect.value);
  const options = { branchLengths: rectLengths.checked };
  const full = layoutTree(tree, options);
  project.fullLayout = full;
  let layout = full;
  while (focusStack.length) {
    const focused = focusLayout(full, focusStack.at(-1), options);
    if (focused) { layout = focused; break; }
    focusStack.pop();
  }
  project.layout = layout;
  tipsById = new Map(layout.tips.map(point => [point.node.name, point]));
  rebuildViewLayout();
  updateFocusBanner();
  updateTipSearch();
  updateStatusReport();
}

function setFocus(stack) {
  if (!project) return;
  focusStack = stack;
  Object.assign(circle, { x: 0, y: 0, scale: 1 });
  Object.assign(unrootedCam, { x: 0, y: 0, scale: 1 });
  Object.assign(rect, { x: 0, top: 0, width: 1 });
  widthZoom.value = 1;
  rebuildLayout();
  fitView();
}
focusBack.onclick = () => setFocus(focusStack.slice(0, -1));
focusFull.onclick = () => setFocus([]);

function rerootHere(point) {
  const source = point.source ?? point;
  if (!project || !source.parent) return;
  const ids = cladeTipIds(source);
  const all = project.fullLayout.tips.map(tip => tip.node.name);
  let split = ids;
  if (ids.length * 2 > all.length) {
    const inside = new Set(ids);
    split = all.filter(id => !inside.has(id));
  }
  try { rerootAtSplit(project.root, split); }
  catch (error) { el('report').textContent = `Reroot failed: ${error.message}`; return; }
  rootSplit = split;
  focusStack = [];
  customRootOption.disabled = false;
  rootingSelect.value = 'custom';
  rebuildLayout();
  el('report').textContent = `Rerooted on the branch above ${ids.length === 1 ? ids[0] : `a ${ids.length}-tip clade`}`;
}

expandAllBtn.onclick = () => {
  if (!project || !collapsedKeys.size) return;
  collapsedKeys.clear();
  rebuildViewLayout();
  updateStatusReport();
};

function ensureGeometry() {
  if (!geometry) {
    circularTrackSprite = null;
    geometry = circularGeometry(activeLayout(), {
      rotation: Number(rotation.value),
      sweep: Number(sweep.value),
      branchLengths: lengths.checked
    });
    const path = new Path2D();
    const scaleR = geometry.outerRadius ? 1 / geometry.outerRadius : 0;
    for (const p of geometry.points) {
      if (!p.parent) continue;
      const r0 = p.parent.radius * scaleR, r1 = p.radius * scaleR;
      const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
      path.moveTo(r0 * cos, r0 * sin);
      path.lineTo(r1 * cos, r1 * sin);
    }
    for (const arc of geometry.arcs) {
      const r = arc.radius * scaleR;
      path.moveTo(r * Math.cos(arc.start), r * Math.sin(arc.start));
      path.arc(0, 0, r, arc.start, arc.end);
    }
    circularPath = path;
  }
  return geometry;
}

function ensureUnrooted() {
  if (!unrootedGeom) {
    unrootedGeom = unrootedGeometry(activeLayout(), {
      rotation: Number(unrootedRotation.value),
      branchLengths: unrootedLengths.checked
    });
    const path = new Path2D();
    const scaleR = unrootedGeom.outerRadius ? 1 / unrootedGeom.outerRadius : 0;
    for (const p of unrootedGeom.points) {
      if (!p.parent) continue;
      path.moveTo(p.parent.x * scaleR, p.parent.y * scaleR);
      path.lineTo(p.x * scaleR, p.y * scaleR);
    }
    unrootedPath = path;
  }
  return unrootedGeom;
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
}
function syncRows(top = rect.top) {
  el('spacer').style.height = `${radial() ? 0 : (activeLayout()?.tips.length ?? 0) * rect.stride}px`;
  if (!radial()) { scroll.scrollTop = top; rect.top = scroll.scrollTop; }
}
function syncMode() {
  polarControls.hidden = !polar();
  unrootedControls.hidden = !unrooted();
  rectControls.hidden = radial();
  supportMinWrap.hidden = radial() || (!supportToggle.checked && !supportDotsToggle.checked);
  trackHead.hidden = radial();
  trackHead.style.display = radial() ? 'none' : '';
  scroll.style.overflowY = radial() ? 'hidden' : '';
  syncRows(); schedule();
}
function fitRect() {
  const layout = activeLayout();
  if (!layout || radial()) return;
  rect.stride = Math.min(20, scroll.clientHeight / Math.max(1, layout.tips.length));
  rect.x = rect.top = 0; rect.width = 1; rect.fit = true;
  zoom.value = rect.stride; widthZoom.value = 1; syncRows(0);
}
function fitView() {
  if (!project) return;
  if (radial()) Object.assign(radialCam(), { x: 0, y: 0, scale: 1 });
  else fitRect();
  schedule();
}
fitButton.onclick = fitView;

function rectFrame(w) {
  const { maxX } = activeLayout();
  const gutter = Math.floor(w * .62), offset = scroll.scrollTop, stride = rect.stride;
  const spanX = Math.max(1, gutter - 28) * rect.width;
  return {
    gutter, offset, stride, spanX, maxX,
    xOf: p => 12 + rect.x + (maxX ? p.x / maxX : 0) * spanX,
    yOf: row => (row + .5) * stride - offset,
    rowAt: py => (py + offset) / stride
  };
}
function circularFrame(w, h) {
  const geom = ensureGeometry();
  const trackCount = activeTracks.length, ringGap = 7;
  const labelReserve = tipLabelMode !== LABEL_NONE && labelsFit(Math.min(w, h) * 0.35, geom.step, labelSize)
    ? Math.min(Math.min(w, h) * 0.22, 110) : 0;
  const base = Math.max(12, Math.min(w, h) / 2 - 22 - trackCount * ringGap - labelReserve);
  const ring = base * circle.scale, branchRadius = (base - 10) * circle.scale;
  const cx = w / 2 + circle.x, cy = h / 2 + circle.y;
  const radius = r => geom.outerRadius ? r / geom.outerRadius * branchRadius : 0;
  const outerRing = ring + (trackCount ? 4 + trackCount * ringGap : 2);
  return { geom, trackCount, ringGap, base, ring, branchRadius, cx, cy, radius, outerRing };
}
function unrootedFrame(w, h) {
  const geom = ensureUnrooted();
  const base = Math.max(12, Math.min(w, h) / 2 - 28);
  const branchRadius = base * unrootedCam.scale;
  const scale = geom.outerRadius ? branchRadius / geom.outerRadius : 1;
  const cx = w / 2 + unrootedCam.x, cy = h / 2 + unrootedCam.y;
  return { geom, branchRadius, scale, cx, cy };
}

function focusTip(id) {
  const row = visibleRowForTip(id);
  if (!row) return;
  focusedTip = id;
  if (!radial()) {
    rect.stride = Math.max(20, rect.stride); rect.fit = false; zoom.value = rect.stride;
    syncRows((row.y + .5) * rect.stride - scroll.clientHeight / 2);
  } else if (polar()) {
    const f = circularFrame(scroll.clientWidth, scroll.clientHeight);
    const { angle } = f.geom.tips[row.y];
    circle.x = -f.ring * Math.cos(angle);
    circle.y = -f.ring * Math.sin(angle);
  } else {
    const f = unrootedFrame(scroll.clientWidth, scroll.clientHeight);
    const t = f.geom.tips[row.y];
    unrootedCam.x = -t.x * f.scale;
    unrootedCam.y = -t.y * f.scale;
  }
  schedule();
}

function drawScaleBar(x0, y0, pixelsPerUnit, maxX) {
  const unit = niceScaleBar(maxX);
  const px = unit * pixelsPerUnit;
  if (!unit || !Number.isFinite(px) || px < 8) return;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillRect(x0 - 6, y0 - 20, Math.max(px + 12, 56), 26);
  ctx.strokeStyle = '#17283b';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x0, y0 - 4); ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + px, y0); ctx.lineTo(x0 + px, y0 - 4);
  ctx.stroke();
  ctx.font = '11px system-ui';
  ctx.fillStyle = '#17283b';
  ctx.fillText(String(unit), x0, y0 - 7);
  ctx.restore();
}

function draw() {
  const w = scroll.clientWidth, h = scroll.clientHeight, dpr = devicePixelRatio || 1;
  if (!w || !h) return;
  const pixelsX = Math.round(w * dpr), pixelsY = Math.round(h * dpr);
  if (canvas.width !== pixelsX || canvas.height !== pixelsY) { canvas.width = pixelsX; canvas.height = pixelsY; }
  canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  if (!project) return;
  if (polar()) drawCircular(w, h);
  else if (unrooted()) drawUnrooted(w, h);
  else drawRectangular(w, h);
}

function drawUnrooted(w, h) {
  const { geom, branchRadius, scale, cx, cy } = unrootedFrame(w, h);
  const dotR = geom.tips.length > 1000 ? 2 : 3;
  if (resolvedHighlights.length) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    for (const hl of resolvedHighlights) {
      ctx.fillStyle = hl.color;
      for (let i = hl.minY; i <= hl.maxY; i += 1) {
        const t = geom.tips[i];
        if (!t) continue;
        ctx.beginPath();
        ctx.arc(cx + t.x * scale, cy + t.y * scale, dotR + 4, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.restore();
  }
  if (branchColorMap.size) {
    ctx.lineWidth = 1.05;
    const byColor = new Map();
    for (const p of geom.points) {
      if (!p.parent) continue;
      const c = branchColorMap.get(p.point) ?? '#60738c';
      let list = byColor.get(c);
      if (!list) { list = []; byColor.set(c, list); }
      list.push(p);
    }
    for (const [color, list] of byColor) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const p of list) {
        ctx.moveTo(cx + p.parent.x * scale, cy + p.parent.y * scale);
        ctx.lineTo(cx + p.x * scale, cy + p.y * scale);
      }
      ctx.stroke();
    }
  } else if (unrootedPath && branchRadius > 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(branchRadius, branchRadius);
    ctx.strokeStyle = '#60738c';
    ctx.lineWidth = 0.85 / branchRadius;
    ctx.stroke(unrootedPath);
    ctx.restore();
  }
  const primaryCol = activeTracks[0];
  const activeId = focusedTip || (cursor >= 0 ? matches[cursor] : '');
  const activeRow = activeId ? visibleRowForTip(activeId) : null;

  for (const t of geom.tips) {
    const p = t.point, tx = cx + t.x * scale, ty = cy + t.y * scale;
    if (tx < -10 || tx > w + 10 || ty < -10 || ty > h + 10) continue;
    let color = '#287687';
    if (p.collapsedKey) {
      color = '#47688a';
    } else {
      const id = p.node.name, variant = variantsByTip.get(id);
      const pinColor = pinColorMap && variant ? pinColorMap.get(variant) : null;
      if (pinColor) color = pinColor;
      else if (hits.has(id)) color = '#b54a04';
      else if (primaryCol) {
        color = colorForCell(primaryCol, project.metadata.byTip.get(id)?.[primaryCol]);
      } else if (!variant) {
        color = '#60738c';
      }
    }
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(tx, ty, p.collapsedKey ? dotR + 1.5 : dotR, 0, 2 * Math.PI);
    ctx.fill();
  }

  if (selection) {
    ctx.strokeStyle = '#227b99';
    ctx.lineWidth = 2;
    for (let i = selection.minY; i <= selection.maxY; i += 1) {
      const t = geom.tips[i];
      if (!t) continue;
      ctx.beginPath();
      ctx.arc(cx + t.x * scale, cy + t.y * scale, dotR + 3, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  if (activeRow && geom.tips[activeRow.y]) {
    const t = geom.tips[activeRow.y];
    ctx.beginPath();
    ctx.strokeStyle = '#772900';
    ctx.lineWidth = 2.5;
    ctx.arc(cx + t.x * scale, cy + t.y * scale, dotR + 4, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.font = '12px system-ui'; ctx.fillStyle = '#45596f';
  ctx.fillText(geom.mode === 'phylogram' ? 'Unrooted · Input branch lengths' : 'Unrooted · Unit edges', 12, 16);
  if (geom.mode === 'phylogram' && geom.outerRadius > 0) {
    drawScaleBar(14, h - 14, scale, geom.outerRadius);
  }
}

function drawCircular(w, h) {
  const { geom, trackCount, ringGap, base, ring, branchRadius, cx, cy, outerRing, radius } = circularFrame(w, h);
  const xy = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  if (resolvedHighlights.length) {
    ctx.save();
    for (const hl of resolvedHighlights) {
      const a0 = geom.start + hl.minY * geom.step;
      const a1 = geom.start + (hl.maxY + 1) * geom.step;
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = hl.color;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, ring, a0, a1);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = hl.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, outerRing + 10, a0, a1);
      ctx.stroke();
      if (hl.label) {
        const place = circularCladeLabelPlacement(a0, a1, outerRing + 16, cx, cy);
        ctx.save();
        ctx.translate(place.x, place.y);
        ctx.rotate(place.rotation);
        ctx.font = '600 11px system-ui';
        ctx.fillStyle = '#17283b';
        ctx.textAlign = place.align;
        ctx.textBaseline = 'middle';
        ctx.fillText(hl.label, 0, 0);
        ctx.restore();
      }
    }
    ctx.restore();
  }
  if (branchColorMap.size) {
    ctx.lineWidth = 0.9;
    const edgesByColor = new Map();
    const arcsByColor = new Map();
    for (const p of geom.points) {
      if (!p.parent) continue;
      const c = branchColorMap.get(p.point) ?? '#60738c';
      let list = edgesByColor.get(c);
      if (!list) { list = []; edgesByColor.set(c, list); }
      list.push(p);
    }
    for (const arc of geom.arcs) {
      const c = branchColorMap.get(arc.point) ?? '#60738c';
      let list = arcsByColor.get(c);
      if (!list) { list = []; arcsByColor.set(c, list); }
      list.push(arc);
    }
    const colors = new Set([...edgesByColor.keys(), ...arcsByColor.keys()]);
    for (const color of colors) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const p of edgesByColor.get(color) ?? []) {
        const r0 = radius(p.parent.radius), r1 = radius(p.radius);
        const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
        ctx.moveTo(cx + r0 * cos, cy + r0 * sin);
        ctx.lineTo(cx + r1 * cos, cy + r1 * sin);
      }
      for (const arc of arcsByColor.get(color) ?? []) {
        const r = radius(arc.radius);
        ctx.moveTo(cx + r * Math.cos(arc.start), cy + r * Math.sin(arc.start));
        ctx.arc(cx, cy, r, arc.start, arc.end);
      }
      ctx.stroke();
    }
  } else if (circularPath && branchRadius > 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(branchRadius, branchRadius);
    ctx.strokeStyle = '#60738c';
    ctx.lineWidth = 0.7 / branchRadius;
    ctx.stroke(circularPath);
    ctx.restore();
  }

  if (alignTips.checked && ring > 4) {
    ctx.save();
    ctx.strokeStyle = '#c5d2df';
    ctx.lineWidth = 0.7;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    const targetR = ring - 1;
    for (const tip of geom.tips) {
      const tr = radius(tip.radius);
      if (tr < targetR - 2) {
        const cos = Math.cos(tip.angle), sin = Math.sin(tip.angle);
        ctx.moveTo(cx + tr * cos, cy + tr * sin);
        ctx.lineTo(cx + targetR * cos, cy + targetR * sin);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  for (const tip of geom.tips) {
    if (!tip.point.collapsedKey) continue;
    const r = radius(tip.radius);
    ctx.beginPath();
    ctx.fillStyle = '#47688a';
    ctx.arc(...xy(r, tip.angle), 3.5, 0, 2 * Math.PI);
    ctx.fill();
  }

  if (trackCount) {
    if (circle.scale > 1.5) {
      drawCircularTracksCulled(geom, ring, trackCount, ringGap, cx, cy, w, h);
    } else {
      const sprite = ensureCircularTrackSprite(geom, base, trackCount, ringGap);
      const destHalf = sprite.logicalHalf * (ring / Math.max(1, sprite.base));
      ctx.drawImage(sprite.canvas, cx - destHalf, cy - destHalf, destHalf * 2, destHalf * 2);
    }
  } else {
    ctx.beginPath(); ctx.strokeStyle = '#bdcbd9'; ctx.lineWidth = 2;
    ctx.arc(cx, cy, ring, geom.start, geom.start + geom.step * geom.tips.length); ctx.stroke();
  }

  if (pinnedVariants.length && pinColorMap) {
    ctx.lineWidth = 1.6;
    for (const v of pinnedVariants) {
      const ids = project.annotations.variants.get(v) ?? [];
      ctx.beginPath(); ctx.strokeStyle = pinColorMap.get(v);
      for (const id of ids) {
        const row = visibleRowForTip(id);
        if (!row) continue;
        const { angle } = geom.tips[row.y];
        ctx.moveTo(...xy(outerRing - 2, angle)); ctx.lineTo(...xy(outerRing + 5, angle));
      }
      ctx.stroke();
    }
  } else {
    ctx.beginPath(); ctx.strokeStyle = '#b54a04'; ctx.lineWidth = 1.4;
    for (const id of matches) {
      const row = visibleRowForTip(id);
      if (!row) continue;
      const { angle } = geom.tips[row.y];
      ctx.moveTo(...xy(outerRing - 2, angle)); ctx.lineTo(...xy(outerRing + 5, angle));
    }
    ctx.stroke();
  }
  if (selection) {
    const a0 = geom.tips[selection.minY].angle - geom.step / 2;
    const a1 = geom.tips[selection.maxY].angle + geom.step / 2;
    ctx.beginPath(); ctx.strokeStyle = '#227b99'; ctx.lineWidth = 3;
    ctx.arc(cx, cy, outerRing + 14, a0, a1); ctx.stroke();
  }
  const activeId = focusedTip || (cursor >= 0 ? matches[cursor] : '');
  const activeRow = activeId ? visibleRowForTip(activeId) : null;
  if (activeRow) {
    const { angle } = geom.tips[activeRow.y];
    ctx.beginPath(); ctx.fillStyle = '#772900'; ctx.arc(...xy(outerRing + 9, angle), 4, 0, 2 * Math.PI); ctx.fill();
  }
  const labelRadius = outerRing + 18;
  if (tipLabelMode !== LABEL_NONE && labelsFit(labelRadius, geom.step, labelSize)) {
    ctx.save();
    ctx.font = `${labelSize}px system-ui`;
    ctx.fillStyle = '#17283d';
    ctx.textBaseline = 'middle';
    for (const tip of geom.tips) {
      const px = cx + labelRadius * Math.cos(tip.angle), py = cy + labelRadius * Math.sin(tip.angle);
      if (px < -240 || px > w + 240 || py < -240 || py > h + 240) continue;
      const text = tip.point.collapsedKey ? collapsedLabel(tip.point) : tipLabel(tip.point);
      if (!text) continue;
      const place = radialLabelPlacement(tip.angle);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(place.rotation);
      ctx.textAlign = place.align;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
  ctx.font = '12px system-ui'; ctx.fillStyle = '#45596f';
  ctx.fillText(geom.mode === 'phylogram' ? 'Input branch lengths' : 'Cladogram', 12, 16);
  if (geom.mode === 'phylogram' && geom.outerRadius > 0) {
    drawScaleBar(14, h - 14, branchRadius / geom.outerRadius, geom.outerRadius);
  }
}

function renderTrackHeaders(w) {
  const gutter = Math.floor(w * .62);
  const key = [w, tipLabelMode, activeTracks.join('\u0001')].join('|');
  if (key === headKey) return;
  headKey = key;
  trackHead.style.height = `${headerHeight(activeTracks)}px`;
  trackHeadTree.style.left = '14px';
  trackHeadTip.style.left = `${tipTitleLeft(gutter, activeTracks.length)}px`;
  trackHeadTip.textContent = labelModeTitle(tipLabelMode);
  trackHeadCols.replaceChildren(...trackHeaderSpecs(activeTracks, gutter).map(spec => {
    const span = document.createElement('span');
    span.className = 'th-col';
    span.textContent = spec.col;
    span.title = spec.col;
    span.style.left = `${spec.left}px`;
    span.style.width = `${spec.width}px`;
    return span;
  }));
}

function drawRectangular(w, h) {
  renderTrackHeaders(w);
  const { nodes, tips, maxX, mode: layoutMode } = activeLayout();
  const f = rectFrame(w);
  const { gutter, offset, stride, spanX, xOf: x, yOf } = f;
  const y = p => yOf(p.y);
  const showSupport = supportToggle.checked && stride >= 10;
  const showDots = supportDotsToggle.checked && stride >= 6;
  const minSup = Number(supportMin.value);
  const supportLabels = [];
  const supportDots = [];
  const first = Math.max(0, Math.floor(offset / stride));
  const last = Math.min(tips.length, Math.ceil((offset + h) / stride));
  if (resolvedHighlights.length) {
    ctx.save();
    for (const hl of resolvedHighlights) {
      const top = yOf(hl.minY) - stride / 2;
      const bottom = yOf(hl.maxY) + stride / 2;
      if (bottom < 0 || top > h) continue;
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = hl.color;
      ctx.fillRect(0, top, gutter, bottom - top);
      ctx.globalAlpha = 1;
      ctx.fillRect(gutter - 3, top, 3, bottom - top);
      if (hl.label && bottom - top >= 14) {
        ctx.font = '600 11px system-ui';
        ctx.fillStyle = '#17283b';
        ctx.textAlign = 'right';
        ctx.fillText(hl.label, gutter - 7, Math.max(13, top + 13));
        ctx.textAlign = 'left';
      }
    }
    ctx.restore();
  }
  if (selection) {
    const top = yOf(selection.minY) - stride / 2, bottom = yOf(selection.maxY) + stride / 2;
    ctx.fillStyle = 'rgba(34, 123, 153, 0.12)';
    ctx.fillRect(0, top, w, bottom - top);
  }
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, gutter, h); ctx.clip();
  const segsByColor = new Map();
  const addSeg = (color, x0, y0, x1, y1) => {
    let list = segsByColor.get(color);
    if (!list) { list = []; segsByColor.set(color, list); }
    list.push(x0, y0, x1, y1);
  };
  const collapsedWedges = [];
  if (nodes.length) {
    const stack = [nodes[0]];
    while (stack.length) {
      const p = stack.pop();
      const minYpx = yOf(p.minY), maxYpx = yOf(p.maxY);
      if (maxYpx < 0 || minYpx > h) continue;
      const px = x(p), py = y(p);
      const color = branchColorMap.get(p) ?? '#60738c';
      if (p.parent && py >= 0 && py <= h) addSeg(color, x(p.parent), py, px, py);
      if (p.collapsedKey && py >= -stride && py <= h + stride) {
        collapsedWedges.push([px, py]);
      }
      if (p.children.length) {
        if (maxYpx - minYpx < 0.75) continue;
        const a = y(p.children[0]), b = y(p.children.at(-1));
        if (b >= 0 && a <= h) addSeg(color, px, Math.max(0, a), px, Math.min(h, b));
        if ((showSupport || showDots) && py >= 0 && py <= h) {
          const val = parseSupport(p.node.name);
          if (val !== null && (!Number.isFinite(minSup) || val >= minSup)) {
            if (showDots) {
              const st = supportMarkerStyle(val, minSup);
              if (st) supportDots.push([px, py, st]);
            }
            if (showSupport) supportLabels.push([p.node.name, px + (showDots ? 6 : 3), py - 3]);
          }
        }
        for (let i = p.children.length; i > 0; i -= 1) stack.push(p.children[i - 1]);
      }
    }
  }
  ctx.lineWidth = branchColorMap.size ? 1.2 : 1;
  for (const [color, coords] of segsByColor) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let i = 0; i < coords.length; i += 4) {
      ctx.moveTo(coords[i], coords[i + 1]);
      ctx.lineTo(coords[i + 2], coords[i + 3]);
    }
    ctx.stroke();
  }
  if (alignTips.checked && stride >= 2) {
    ctx.save();
    ctx.strokeStyle = '#c5d2df';
    ctx.lineWidth = 0.8;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    for (let i = first; i < last; i += 1) {
      const p = tips[i], px = x(p) + (p.collapsedKey ? 12 : 0), py = y(p);
      if (px < gutter - 4) { ctx.moveTo(px, py); ctx.lineTo(gutter - 2, py); }
    }
    ctx.stroke();
    ctx.restore();
  }
  if (collapsedWedges.length) {
    const halfH = Math.min(7, Math.max(3, stride * 0.38));
    ctx.fillStyle = '#47688a';
    for (const [wx, wy] of collapsedWedges) {
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(wx + 12, wy - halfH);
      ctx.lineTo(wx + 12, wy + halfH);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (supportDots.length) {
    for (const [dx, dy, st] of supportDots) {
      ctx.beginPath();
      ctx.arc(dx, dy, st.radius, 0, 2 * Math.PI);
      ctx.fillStyle = st.kind === 'filled' ? st.color : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = st.color;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }
  if (supportLabels.length) {
    ctx.font = '10px system-ui'; ctx.fillStyle = '#45596f';
    for (const [text, sx, sy] of supportLabels) ctx.fillText(text, sx, sy);
  }
  if (layoutMode === 'phylogram' && maxX > 0) {
    drawScaleBar(14, h - 14, spanX / maxX, maxX);
  }
  ctx.restore();
  ctx.font = `${labelSize}px system-ui`; ctx.textBaseline = 'middle';
  const activeId = focusedTip || (cursor >= 0 ? matches[cursor] : '');
  const activeRow = activeId ? visibleRowForTip(activeId) : null;
  const trackStripW = 10, trackGap = 2;
  const stripsTotal = trackCache.length * (trackStripW + trackGap);
  const textX = gutter + 22 + stripsTotal;
  const showLabels = tipLabelMode !== LABEL_NONE && stride >= labelSize + 2;
  if (trackCache.length && first < last) {
    const cellPad = stride >= 3 ? 1 : 0;
    for (let t = 0; t < trackCache.length; t += 1) {
      const tx = gutter + 21 + t * (trackStripW + trackGap);
      const colors = trackCache[t].colors;
      let runStart = first, runColor = colors[first];
      for (let i = first + 1; i <= last; i += 1) {
        const c = i < last ? colors[i] : null;
        if (c !== runColor) {
          ctx.fillStyle = runColor;
          ctx.fillRect(tx, runStart * stride - offset, trackStripW, Math.max(1, (i - runStart) * stride - cellPad));
          runStart = i;
          runColor = c;
        }
      }
    }
  }
  for (let i = first; i < last; i += 1) {
    const p = tips[i], py = y(p), active = activeRow === p;
    if (p.collapsedKey) {
      if (active && stride >= 2) { ctx.fillStyle = '#fff0d6'; ctx.fillRect(gutter, py - stride / 2, w - gutter, stride); }
      ctx.fillStyle = active ? '#772900' : '#47688a';
      const markerHeight = Math.max(2, Math.min(8, stride));
      ctx.fillRect(gutter + 3, py - markerHeight / 2, active ? 16 : 8, markerHeight);
      if (showLabels) {
        ctx.fillStyle = '#17283d'; ctx.fillText(collapsedLabel(p), textX, py);
      }
      continue;
    }
    const id = p.node.name, variant = variantsByTip.get(id);
    const pinColor = pinColorMap && variant ? pinColorMap.get(variant) : null;
    const hit = hits.has(id) || Boolean(pinColor);
    if (stride < 2 && !hit && !active) continue;
    if (active && stride >= 2) { ctx.fillStyle = '#fff0d6'; ctx.fillRect(gutter, py - stride / 2, w - gutter, stride); }
    ctx.fillStyle = active ? '#772900' : pinColor ? pinColor : hits.has(id) ? '#b54a04' : variant ? '#287687' : '#a9b5c5';
    const markerHeight = (hit || active) ? Math.max(2, Math.min(8, stride)) : Math.min(8, stride);
    ctx.fillRect(gutter + 3, py - markerHeight / 2, active ? 16 : hit ? 10 : 5, markerHeight);
    if (showLabels) { ctx.fillStyle = '#17283d'; ctx.fillText(tipLabel(p), textX, py); }
  }
  ctx.textBaseline = 'alphabetic';
}

function setStride(value, anchor) {
  const row = (scroll.scrollTop + anchor) / rect.stride;
  rect.stride = value; rect.fit = false; zoom.value = value;
  syncRows(row * value - anchor); schedule();
}
function setWidth(value, anchor) {
  rect.x = anchor - 12 - (anchor - 12 - rect.x) * value / rect.width;
  rect.width = value; rect.fit = false; widthZoom.value = value; schedule();
}
scroll.addEventListener('wheel', event => {
  if (!project || (!radial() && !event.ctrlKey && !event.shiftKey)) return;
  event.preventDefault();
  const bounds = scroll.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1;
  const factor = Math.exp(clamp(-event.deltaY * units * .003, -.6, .6));
  if (radial()) {
    const cam = radialCam();
    const next = clamp(cam.scale * factor, .25, 32), ratio = next / cam.scale;
    const ax = x - scroll.clientWidth / 2, ay = y - scroll.clientHeight / 2;
    cam.x = ax - (ax - cam.x) * ratio; cam.y = ay - (ay - cam.y) * ratio; cam.scale = next;
  } else if (event.shiftKey) setWidth(clamp(rect.width * factor, 1, 16), x);
  else setStride(clamp(rect.stride * factor, Math.min(.001, rect.stride), 80), y);
  schedule();
}, { passive: false });
scroll.addEventListener('pointerdown', event => {
  downAt = { x: event.clientX, y: event.clientY };
  hideTooltip();
  if (!project || event.pointerType !== 'mouse' || event.button !== 0 || event.target !== el('spacer') && event.offsetX >= scroll.clientWidth) return;
  const cam = radial() ? radialCam() : null;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, cam, left: cam ? cam.x : rect.x, top: cam ? cam.y : scroll.scrollTop };
  scroll.setPointerCapture(event.pointerId);
});
scroll.addEventListener('pointermove', event => {
  if (!drag || drag.id !== event.pointerId) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (drag.cam) { drag.cam.x = drag.left + dx; drag.cam.y = drag.top + dy; }
  else { rect.x = drag.left + dx; rect.fit = false; scroll.scrollTop = drag.top - dy; rect.top = scroll.scrollTop; }
  schedule();
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) scroll.addEventListener(name, () => { drag = undefined; });
scroll.addEventListener('scroll', () => { if (!radial()) rect.top = scroll.scrollTop; hideTooltip(); schedule(); }, { passive: true });
scroll.addEventListener('wheel', () => hideTooltip(), { passive: true });
new ResizeObserver(() => { if (rect.fit && !radial()) fitRect(); schedule(); }).observe(scroll);

function hitAt(x, y) {
  if (!project) return null;
  if (polar()) {
    const f = circularFrame(scroll.clientWidth, scroll.clientHeight);
    return hitPolar(f.geom, { cx: f.cx, cy: f.cy, radius: f.radius, ring: f.ring, outer: f.outerRing + 10 }, x, y);
  }
  if (unrooted()) {
    const f = unrootedFrame(scroll.clientWidth, scroll.clientHeight);
    return hitUnrooted(f.geom, { cx: f.cx, cy: f.cy, scale: f.scale }, x, y);
  }
  return hitRect(activeLayout(), rectFrame(scroll.clientWidth), x, y);
}

function cladeInfo(source) {
  let info = cladeInfoCache.get(source);
  if (info) return info;
  const ids = cladeTipIds(source);
  const counts = new Map();
  for (const id of ids) {
    const v = variantsByTip.get(id);
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([v, n]) => `${v} (${n})`);
  info = { count: ids.length, top };
  cladeInfoCache.set(source, info);
  return info;
}

function hideTooltip() {
  hoverKey = null;
  tooltipEl.hidden = true;
  scroll.style.cursor = '';
}

function tooltipContent(hit, ringIndex) {
  const point = hit.point;
  const source = point.source ?? point;
  if (!source.children.length && !point.collapsedKey) {
    const id = source.node.name;
    const content = tooltipLines({
      id,
      row: project.metadata.byTip.get(id),
      columns: activeTracks,
      variant: variantsByTip.get(id) ?? '',
      variantColumn: project.variantColumn,
      hasMetadata: project.hasMetadata
    });
    if (ringIndex >= 0) {
      const marked = activeTracks[ringIndex];
      content.lines = content.lines.map(([k, v]) => (k === marked ? [`\u25b8 ${k}`, v] : [k, v]));
    }
    return content;
  }
  const info = cladeInfo(source);
  const lines = [];
  if (source.node.name) lines.push(['Label', source.node.name]);
  if (project.hasMetadata && project.variantColumn && info.top.length) lines.push([project.variantColumn, info.top.join(', ')]);
  return { title: `${point.collapsedKey ? 'Collapsed clade' : 'Clade'} \u00b7 ${info.count} tips`, lines };
}

function showTooltip(content, x, y) {
  const title = document.createElement('div');
  title.className = 'tt-title';
  title.textContent = content.title;
  const rows = content.lines.map(([key, value]) => {
    const row = document.createElement('div');
    row.className = 'tt-row';
    const k = document.createElement('span');
    k.className = 'tt-key';
    k.textContent = key;
    const v = document.createElement('span');
    v.textContent = value;
    row.append(k, v);
    return row;
  });
  tooltipEl.replaceChildren(title, ...rows);
  tooltipEl.hidden = false;
}

function placeTooltip(x, y) {
  const vw = scroll.clientWidth, vh = scroll.clientHeight;
  const tw = tooltipEl.offsetWidth, th = tooltipEl.offsetHeight;
  let left = x + 14, top = y + 14;
  if (left + tw > vw - 4) left = Math.max(4, x - tw - 14);
  if (top + th > vh - 4) top = Math.max(4, y - th - 14);
  tooltipEl.style.left = `${left}px`;
  tooltipEl.style.top = `${top}px`;
}

function updateHover() {
  hoverFrame = 0;
  if (!hoverPos || !project || drag) { hideTooltip(); return; }
  const bounds = scroll.getBoundingClientRect();
  const x = hoverPos.x - bounds.left, y = hoverPos.y - bounds.top;
  if (x < 0 || y < 0 || x >= scroll.clientWidth || y >= scroll.clientHeight) { hideTooltip(); return; }
  const hit = hitAt(x, y);
  if (!hit) { hideTooltip(); return; }
  let ringIndex = -1;
  if (polar()) {
    const f = circularFrame(scroll.clientWidth, scroll.clientHeight);
    ringIndex = ringIndexAt(Math.hypot(x - f.cx, y - f.cy), f.ring, f.trackCount, f.ringGap);
  }
  const key = `${ringIndex}`;
  if (hoverKey?.point !== hit.point || hoverKey.ring !== key) {
    showTooltip(tooltipContent(hit, ringIndex), x, y);
    hoverKey = { point: hit.point, ring: key };
  }
  scroll.style.cursor = 'pointer';
  placeTooltip(x, y);
}
scroll.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse') return;
  hoverPos = { x: event.clientX, y: event.clientY };
  if (drag) { hideTooltip(); return; }
  if (!hoverFrame) hoverFrame = requestAnimationFrame(updateHover);
});
scroll.addEventListener('pointerleave', () => { hoverPos = null; hideTooltip(); });

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
function actionButton(text, onclick) {
  const button = document.createElement('button');
  button.type = 'button'; button.textContent = text; button.onclick = () => onclick(button);
  return button;
}
function renderInspector(hit) {
  const point = hit.point;
  const source = point.source ?? point;
  const isTip = !source.children.length;
  const ids = cladeTipIds(source);
  const head = document.createElement('div');
  head.className = 'inspector-head';
  const title = document.createElement('span');
  title.textContent = isTip ? ids[0] : `${point.collapsedKey ? 'Collapsed clade' : 'Clade'}: ${ids.length} tips`;
  head.append(title, actionButton('Clear', clearSelection));
  const list = document.createElement('dl');
  const add = (key, value) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = key; dd.textContent = value; list.append(dt, dd);
  };
  if (isTip) {
    const distLabel = project.layout.mode === 'phylogram'
      ? (isFocused() ? 'Distance from focus root' : 'Root-to-tip distance')
      : (isFocused() ? 'Edges from focus root' : 'Root-to-tip edges');
    add(distLabel, formatNumber(source.x));
    const row = project.metadata.byTip.get(ids[0]);
    if (row) for (const [key, value] of Object.entries(row)) add(key, value === '' ? '(empty)' : value);
    else if (project.hasMetadata) add('Metadata', 'No matching row');
  } else {
    if (source.node.name) add('Node label', source.node.name);
    add('Tips', String(ids.length));
    if (project.hasMetadata) {
      const counts = new Map();
      let none = 0;
      for (const id of ids) {
        const v = variantsByTip.get(id);
        if (v) counts.set(v, (counts.get(v) ?? 0) + 1); else none += 1;
      }
      const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([v, n]) => `${v} (${n})`);
      if (none) top.push(`no variant (${none})`);
      if (project.variantColumn) add(`${project.variantColumn} (top)`, top.join(', ') || 'none');
    }
  }
  if (source.node.meta) {
    for (const [key, value] of Object.entries(source.node.meta)) add(`Tree: ${key}`, value);
  }
  const actions = document.createElement('div');
  actions.className = 'inspector-actions';
  actions.append(actionButton(isTip ? 'Copy ID' : 'Copy tip IDs', async button => {
    const label = button.textContent;
    try { await navigator.clipboard.writeText(ids.join('\n')); button.textContent = 'Copied'; }
    catch { button.textContent = 'Copy failed'; }
    setTimeout(() => { button.textContent = label; }, 1200);
  }));
  const extra = [];
  if (!isTip) {
    const headers = project.hasMetadata ? [project.idColumn, ...project.metadata.columns] : ['id'];
    actions.append(
      actionButton('Download TSV', () => download(`clade_${ids.length}_tips.tsv`, cladeTsv(headers, project.metadata.byTip, ids), 'text/tab-separated-values')),
      actionButton('Download Newick', () => download(`clade_${ids.length}_tips.nwk`, `${cladeNewick(source)}\n`, 'text/plain'))
    );
    if (source.parent) {
      const key = point.collapsedKey ?? cladeKey(project.layout, source);
      if (point.collapsedKey) {
        actions.append(actionButton('Expand clade', () => {
          collapsedKeys.delete(point.collapsedKey);
          rebuildViewLayout();
          updateStatusReport();
        }));
      } else if (key) {
        actions.append(actionButton('Collapse clade', () => {
          collapsedKeys.add(key);
          rebuildViewLayout();
          updateStatusReport();
        }));
      }
      if (key) {
        actions.append(actionButton('Focus clade', () => setFocus([...focusStack, key])));
        const hlBox = document.createElement('div');
        hlBox.className = 'selection-box';
        const existing = cladeHighlights.get(key);
        const hlTitle = document.createElement('p');
        hlTitle.textContent = 'Clade highlight';
        const hlRow = document.createElement('div');
        hlRow.style.cssText = 'display:flex;gap:6px;align-items:center;';
        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.value = existing?.color ?? '#fbbf24';
        colorInput.style.cssText = 'width:32px;height:26px;padding:1px;border:1px solid #aebed0;border-radius:4px;';
        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.placeholder = 'Optional label';
        labelInput.value = existing?.label ?? '';
        labelInput.style.cssText = 'flex:1;min-width:0;padding:3px 6px;border:1px solid #aebed0;border-radius:6px;';
        hlRow.append(colorInput, labelInput);
        const hlBtns = document.createElement('div');
        hlBtns.className = 'btn-row';
        hlBtns.append(actionButton(existing ? 'Update' : 'Highlight', () => {
          cladeHighlights.set(key, { color: colorInput.value, label: labelInput.value.trim() });
          resolvedHighlights = resolveHighlights(activeLayout(), cladeHighlights);
          renderHighlightsList();
          renderInspector(hit);
          schedule();
        }));
        if (existing) {
          hlBtns.append(actionButton('Remove', () => {
            cladeHighlights.delete(key);
            resolvedHighlights = resolveHighlights(activeLayout(), cladeHighlights);
            renderHighlightsList();
            renderInspector(hit);
            schedule();
          }));
        }
        hlBox.append(hlTitle, hlRow, hlBtns);
        extra.push(hlBox);
      }
    }
  }
  if (source.parent) actions.append(actionButton('Reroot here', () => rerootHere(source)));
  inspector.replaceChildren(head, list, actions, ...extra);
}
function inspect(hit) {
  const source = hit.point.source ?? hit.point;
  const kind = source.children.length ? 'clade' : 'tip';
  selection = hit.point;
  selectionKind = kind;
  focusedTip = kind === 'tip' ? source.node.name : '';
  renderInspector({ kind, point: hit.point });
  toggleDock(true);
  setTab('inspect');
  schedule();
}
scroll.addEventListener('click', event => {
  if (!project) return;
  if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 4) return;
  const bounds = scroll.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  if (x >= scroll.clientWidth) return;
  const hit = hitAt(x, y);
  if (hit) inspect(hit); else clearSelection();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && selection) { clearSelection(); return; }
  if (event.target.matches('input, select, textarea') || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'f' || event.key === 'F') fitView();
  else if (event.key === '[' || event.key === ']') toggleDock();
  else if (event.key === '1') setTab('tree');
  else if (event.key === '2') setTab('tracks');
  else if (event.key === '3') setTab('explore');
  else if (event.key === '4') setTab('inspect');
});

function legendGroups() {
  const groups = [];
  if (pinnedVariants.length && pinColorMap) {
    groups.push({ title: 'Pinned variants', items: pinnedVariants.map(v => ({ label: v, color: pinColorMap.get(v) })) });
  }
  for (const col of activeTracks) {
    if (trackModes.get(col) === 'continuous') {
      const stats = trackStats.get(col);
      groups.push({
        title: col,
        gradient: {
          stops: rampHexStops(trackRamp),
          minLabel: formatNumber(stats.min),
          maxLabel: formatNumber(stats.max)
        }
      });
    } else {
      const entries = [...(trackColors.get(col) ?? new Map())];
      const items = entries.slice(0, 10).map(([label]) => ({
        label,
        color: resolveCategoryColor(col, label, trackColors, customColors, MISSING_COLOR)
      }));
      if (entries.length > 10) items.push({ label: `${entries.length - 10} other values`, color: OTHER_COLOR });
      items.push({ label: 'missing', color: MISSING_COLOR });
      groups.push({ title: col, items });
    }
  }
  return groups;
}
function svgTracks() {
  const tracks = [];
  if (pinnedVariants.length && pinColorMap) {
    tracks.push({
      name: 'Pinned variants',
      colorOf: id => { const v = variantsByTip.get(id); return v && pinColorMap.has(v) ? pinColorMap.get(v) : MISSING_COLOR; }
    });
  }
  for (const name of activeTracks) {
    tracks.push({
      name,
      colorOf: id => colorForCell(name, project.metadata.byTip.get(id)?.[name])
    });
  }
  return tracks;
}
function exportSvg() {
  if (!project) return;
  const svg = buildSvg({
    layout: activeLayout(),
    geometry: polar() ? ensureGeometry() : unrooted() ? ensureUnrooted() : undefined,
    mode: layoutMode,
    alignTips: alignTips.checked,
    highlights: resolvedHighlights,
    branchColors: branchColorMap.size ? branchColorMap : undefined,
    tracks: svgTracks(),
    legend: legendGroups(),
    support: { show: supportToggle.checked, dots: supportDotsToggle.checked, min: Number(supportMin.value) }
  });
  download('phylo-workbench_tree.svg', svg, 'image/svg+xml');
}
function saveWorkspace() {
  if (!project) return;
  const serializedCustomColors = {};
  for (const [col, map] of customColors) {
    if (map.size) serializedCustomColors[col] = Object.fromEntries(map);
  }
  const state = {
    idColumn: project.idColumn,
    variantColumn: project.variantColumn,
    tracks: activeTracks,
    trackModes: Object.fromEntries(trackModes),
    trackRamp,
    customColors: serializedCustomColors,
    highlights: [...cladeHighlights.entries()].map(([key, item]) => ({ key, color: item.color, label: item.label })),
    pinned: pinnedVariants,
    selectedVariant: selected,
    view: {
      layout: layoutMode,
      order: ladderSelect.value,
      rooting: rootingSelect.value,
      rootSplit,
      collapsed: [...collapsedKeys],
      rectLengths: rectLengths.checked,
      alignTips: alignTips.checked,
      colorBranches: colorBranchesToggle.checked,
      support: supportToggle.checked,
      supportDots: supportDotsToggle.checked,
      minSupport: Number(supportMin.value),
      rotation: Number(rotation.value),
      sweep: Number(sweep.value),
      useLengths: lengths.checked,
      stride: rect.stride,
      width: rect.width,
      circleScale: radialCam().scale,
      tipLabel: tipLabelMode,
      labelSize
    }
  };
  download('phylo-workbench_workspace.json', serializeState(state), 'application/json');
}
function applyWorkspace(text) {
  if (!project) throw new Error('Load a tree first');
  const s = parseState(text);
  const v = s.view;
  const notes = [];
  const known = new Set(project.metadata.columns);
  activeTracks = s.tracks.filter(col => known.has(col));
  for (const [col, mode] of Object.entries(s.trackModes)) {
    if (known.has(col) && (mode === 'categorical' || trackStats.get(col)?.isNumeric)) trackModes.set(col, mode);
  }
  trackRamp = s.trackRamp;
  customColors = new Map();
  for (const [col, entries] of Object.entries(s.customColors ?? {})) {
    if (known.has(col)) customColors.set(col, new Map(Object.entries(entries)));
  }
  cladeHighlights = new Map(s.highlights.map(h => [h.key, { color: h.color, label: h.label }]));
  pinnedVariants = s.pinned.filter(value => project.annotations.variants.has(value));
  let rooting = v.rooting;
  rootSplit = v.rootSplit;
  if (rooting === 'custom') {
    try { rerootAtSplit(project.root, rootSplit); }
    catch { rooting = 'input'; rootSplit = []; notes.push('saved custom root not found in this tree'); }
  }
  customRootOption.disabled = !rootSplit.length;
  rootingSelect.value = rooting;
  collapsedKeys = new Set(v.collapsed);
  focusStack = [];
  layoutMode = ['rect', 'polar', 'unrooted'].includes(v.layout) ? v.layout : 'rect';
  modeRectBtn.classList.toggle('active', layoutMode === 'rect');
  modePolarBtn.classList.toggle('active', layoutMode === 'polar');
  modeUnrootedBtn.classList.toggle('active', layoutMode === 'unrooted');
  ladderSelect.value = v.order;
  const useLen = layoutMode === 'rect' ? v.rectLengths : v.useLengths;
  rectLengths.checked = lengths.checked = unrootedLengths.checked = useLen;
  alignTips.checked = polarAlignTips.checked = v.alignTips;
  colorBranchesToggle.checked = v.colorBranches;
  supportToggle.checked = v.support; supportDotsToggle.checked = v.supportDots; supportMin.value = String(v.minSupport);
  rotation.value = String(v.rotation); sweep.value = String(v.sweep);
  Object.assign(rect, { x: 0, top: 0, width: v.width, stride: v.stride, fit: false });
  Object.assign(circle, { x: 0, y: 0, scale: layoutMode === 'polar' ? v.circleScale : 1 });
  Object.assign(unrootedCam, { x: 0, y: 0, scale: layoutMode === 'unrooted' ? v.circleScale : 1 });
  zoom.value = String(v.stride); widthZoom.value = String(v.width);
  labelSize = v.labelSize; labelSizeInput.value = String(labelSize);
  tipLabelMode = v.tipLabel;
  renderLabelOptions();
  if (tipLabelMode !== v.tipLabel) notes.push('saved tip label column not found');
  renderTracks(); renderLegend(); rebuildLayout();
  if (viewLayout?.unresolved.length) notes.push(`${viewLayout.unresolved.length} saved collapsed clades not found`);
  const variant = project.annotations.variants.has(s.selectedVariant) ? s.selectedVariant : '';
  selectVariant(variant); updateCatalog(); syncMode();
  if (s.idColumn && (s.idColumn !== project.idColumn || s.variantColumn !== project.variantColumn)) {
    notes.push(`saved with columns ${s.idColumn} and ${s.variantColumn}`);
  }
  if (s.tracks.length > activeTracks.length) notes.push(`${s.tracks.length - activeTracks.length} unknown tracks skipped`);
  if (s.pinned.length > pinnedVariants.length) notes.push(`${s.pinned.length - pinnedVariants.length} unknown pins skipped`);
  el('report').textContent = `Workspace applied${notes.length ? ` (${notes.join('; ')})` : ''}`;
}
svgButton.onclick = exportSvg;
saveButton.onclick = saveWorkspace;
loadButton.onclick = () => stateInput.click();
stateInput.addEventListener('change', async () => {
  const file = stateInput.files[0];
  stateInput.value = '';
  if (!file) return;
  try { applyWorkspace(await file.text()); }
  catch (error) { el('report').textContent = `Workspace load failed: ${error.message}`; }
});

function updateTipSearch() {
  if (!project) { tipResults.replaceChildren(); tipStatus.textContent = 'Enter a tip ID to jump.'; return; }
  const { results, total } = findTips(project.layout.tips, tipSearch.value);
  tipResults.replaceChildren(...results.map(tip => {
    const id = tip.node.name, variant = variantsByTip.get(id);
    return new Option(variant ? `${id} · ${variant}` : id, id);
  }));
  tipStatus.textContent = !tipSearch.value.trim()
    ? 'Enter a tip ID to jump.'
    : total ? `Showing ${results.length} of ${total} matching tips` : 'No matching tips.';
}

function updateCatalog() {
  const query = el('search').value.toLowerCase();
  const entries = [...(project?.annotations.variants ?? [])].filter(([id]) => id === selected || id.toLowerCase().includes(query));
  entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  el('catalog').replaceChildren(new Option('No selection', ''), ...entries.map(([id, ids]) => new Option(`${id} (${ids.length})`, id)));
  el('catalog').value = selected;
}
function selectVariant(id) {
  selected = id; matches = project?.annotations.variants.get(id) ?? []; hits = new Set(matches); cursor = -1; focusedTip = '';
  el('prev').disabled = el('next').disabled = !matches.length;
  pinButton.disabled = !id;
  el('match').textContent = id ? `${id}: ${matches.length} matching tips` : 'No variant selected.';
  schedule();
}
function jump(step) {
  if (!matches.length) return;
  cursor = cursor < 0 ? (step > 0 ? 0 : matches.length - 1) : (cursor + step + matches.length) % matches.length;
  const id = matches[cursor];
  focusTip(id);
  el('match').textContent = `${selected}: ${cursor + 1} of ${matches.length} · ${id}`;
}
pinButton.onclick = () => {
  if (!selected) return;
  if (!pinnedVariants.includes(selected) && pinnedVariants.length < 10) pinnedVariants.push(selected);
  renderLegend(); schedule();
};
clearPinsButton.onclick = () => {
  pinnedVariants = []; renderLegend(); schedule();
};
function updateStatusReport() {
  if (!project) return;
  const { layout, annotations, hasMetadata, variantColumn } = project;
  const totalTips = project.fullLayout?.tips.length ?? layout.tips.length;
  const matchedTips = totalTips - annotations.unmatched.length;
  const collapsedNote = collapsedKeys.size ? ` · ${collapsedKeys.size} collapsed` : '';
  const focusNote = isFocused() ? ` · focused (of ${project.fullLayout.tips.length})` : '';
  const variantNote = variantColumn ? ` · ${annotations.variants.size} variants` : '';
  el('report').textContent = hasMetadata
    ? `${layout.tips.length} tips · ${layout.mode}${focusNote}${collapsedNote} · ${matchedTips}/${totalTips} matched${variantNote} · ${annotations.unmatched.length} unmatched`
    : `${layout.tips.length} tips · ${layout.mode}${focusNote}${collapsedNote} · no metadata`;
}
el('table').addEventListener('change', event => populateColumns(event.target.files[0]));
el('import').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try {
    const treeFile = el('tree').files[0];
    const tableFile = el('table').files[0];
    if (!treeFile && !tableFile) throw new Error('Select a tree file (or a metadata table for the current tree)');
    if (!treeFile && !project) throw new Error('Select a Newick or NEXUS tree file');
    const id = el('id').value.trim(), variant = el('variant').value.trim();
    if (treeFile) {
      const [treeText, tableText] = await Promise.all([treeFile.text(), tableFile ? tableFile.text() : Promise.resolve('')]);
      project = importProject(treeText, tableText, id, variant);
      project.fullLayout = project.layout;
      focusStack = [];
      cladeHighlights = new Map();
      resolvedHighlights = [];
      branchColorMap = new Map();
      customColors = new Map();
      cladeInfoCache = new WeakMap();
      hideTooltip();
      geometry = undefined; circularPath = null; circularTrackSprite = null; unrootedGeom = null; unrootedPath = null; focusedTip = '';
      collapsedKeys = new Set();
      clearSelection();
      ladderSelect.value = 'none'; rootingSelect.value = 'input'; rootSplit = []; customRootOption.disabled = true;
      rectLengths.checked = lengths.checked = unrootedLengths.checked = true;
      alignTips.checked = polarAlignTips.checked = false; colorBranchesToggle.checked = false;
      const defaultTrack = project.variantColumn || project.metadata.columns[0] || '';
      activeTracks = project.hasMetadata && defaultTrack ? [defaultTrack] : [];
      pinnedVariants = [];
      tipsById = new Map(project.layout.tips.map(point => [point.node.name, point]));
      viewLayout = collapseLayout(project.layout, collapsedKeys);
      expandAllBtn.disabled = true;
      buildTrackColors(); rebuildTrackCache(); renderTracks(); renderLegend(); renderHighlightsList(); renderLabelOptions();
      variantsByTip = new Map([...project.annotations.variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
      Object.assign(rect, { x: 0, top: 0, width: 1, stride: 20, fit: false });
      Object.assign(circle, { x: 0, y: 0, scale: 1 });
      Object.assign(unrootedCam, { x: 0, y: 0, scale: 1 });
      zoom.value = 20; widthZoom.value = 1;
      el('search').value = ''; tipSearch.value = ''; selectVariant(''); updateCatalog(); updateTipSearch(); syncMode();
      updateFocusBanner();
      fitButton.disabled = svgButton.disabled = saveButton.disabled = loadButton.disabled = false;
    } else {
      const tableText = await tableFile.text();
      Object.assign(project, attachMetadata(project, tableText, id, variant));
      cladeInfoCache = new WeakMap();
      customColors = new Map();
      const defaultTrack = project.variantColumn || project.metadata.columns[0] || '';
      activeTracks = defaultTrack ? [defaultTrack] : []; pinnedVariants = [];
      buildTrackColors(); rebuildTrackCache(); renderTracks(); renderLegend(); renderLabelOptions();
      variantsByTip = new Map([...project.annotations.variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
      selectVariant(''); updateCatalog(); updateTipSearch();
      if (selection) renderInspector({ kind: selectionKind, point: selection });
      schedule();
    }
    updateStatusReport();
    renderAudit(project.annotations);
    el('project').hidePopover();
  } catch (error) {
    el('report').textContent = `Import failed: ${error.message}${project ? ' (previous tree retained)' : ''}`;
  } finally { button.disabled = false; }
});
const setUseLengths = checked => {
  rectLengths.checked = lengths.checked = unrootedLengths.checked = checked;
  rebuildLayout();
};
ladderSelect.onchange = rebuildLayout;
rootingSelect.onchange = () => { focusStack = []; rebuildLayout(); };
rectLengths.onchange = () => setUseLengths(rectLengths.checked);
lengths.oninput = () => setUseLengths(lengths.checked);
unrootedLengths.oninput = () => setUseLengths(unrootedLengths.checked);
alignTips.onchange = () => { polarAlignTips.checked = alignTips.checked; schedule(); };
polarAlignTips.onchange = () => { alignTips.checked = polarAlignTips.checked; schedule(); };
colorBranchesToggle.onchange = () => { rebuildBranchColors(); schedule(); };
supportToggle.onchange = () => { syncMode(); };
supportDotsToggle.onchange = () => { syncMode(); };
supportMin.oninput = () => { schedule(); };
for (const input of [rotation, sweep]) input.oninput = () => { geometry = undefined; circularPath = null; circularTrackSprite = null; schedule(); };
unrootedRotation.oninput = () => { unrootedGeom = null; unrootedPath = null; schedule(); };
widthZoom.oninput = () => setWidth(Number(widthZoom.value), scroll.clientWidth * .31);
zoom.oninput = () => setStride(Number(zoom.value), scroll.clientHeight / 2);
tipLabelSelect.onchange = () => { tipLabelMode = tipLabelSelect.value; headKey = ''; schedule(); };
labelSizeInput.oninput = () => { labelSize = Number(labelSizeInput.value); schedule(); };
el('search').oninput = updateCatalog;
el('catalog').onchange = event => selectVariant(event.target.value);
tipSearch.oninput = updateTipSearch;
tipResults.onchange = event => { if (event.target.value) focusTip(event.target.value); };
el('prev').onclick = () => jump(-1); el('next').onclick = () => jump(1);
renderTracks();
renderLegend();
renderHighlightsList();
syncMode();
