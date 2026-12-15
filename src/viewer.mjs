import { importProject, attachMetadata, previewTableHeaders } from './import.mjs';
import { layoutTree } from './layout.mjs';
import { circularGeometry } from './circular.mjs';
import { unrootedGeometry } from './unrooted.mjs';
import { findTips } from './tip-search.mjs';
import { ladderize, midpointRoot, rerootAtSplit } from './tree-ops.mjs';
import { collapseLayout, focusLayout, resolveHighlights } from './clade-view.mjs';
import { assignColors, analyzeColumn, parseBinary, parseNumeric, MISSING_COLOR } from './palette.mjs';
import { cladeTipIds } from './export.mjs';
import { LABEL_NONE, labelsFit } from './labels.mjs';
import {
  el, dom, state, polar, unrooted, radial, radialCam, clamp,
  activeLayout, isFocused, visibleRowForTip, colorForCell, rebuildBranchColors,
  widthForTrack, polarTrackLayout
} from './viewer-state.mjs';
import { createPanelsUI } from './panels-ui.mjs';
import { download, createInspectorUI } from './inspector-ui.mjs';
import { createWorkspaceIO } from './workspace-io.mjs';
import { drawRectangular } from './render-rect.mjs';
import { drawCircular, drawUnrooted } from './render-radial.mjs';

function setTab(name) {
  for (const btn of dom.tabButtons) {
    const active = btn.dataset.tab === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  for (const panel of dom.tabPanels) {
    panel.hidden = panel.dataset.panel !== name;
  }
}
for (const btn of dom.tabButtons) btn.onclick = () => setTab(btn.dataset.tab);

function toggleDock(forceOpen) {
  const collapsed = forceOpen === true ? false : !dom.workbench.classList.contains('dock-collapsed');
  dom.workbench.classList.toggle('dock-collapsed', collapsed);
  dom.dockToggle.textContent = collapsed ? 'Show panel' : 'Hide panel';
  schedule();
}
dom.dockToggle.onclick = () => toggleDock();

function setMode(next) {
  state.layoutMode = ['rect', 'polar', 'unrooted'].includes(next) ? next : 'rect';
  dom.modeRectBtn.classList.toggle('active', state.layoutMode === 'rect');
  dom.modePolarBtn.classList.toggle('active', state.layoutMode === 'polar');
  dom.modeUnrootedBtn.classList.toggle('active', state.layoutMode === 'unrooted');
  state.drag = undefined;
  inspectorUI.hideTooltip();
  syncMode();
  if (state.rect.fit && !radial()) fitRect();
}
dom.modeRectBtn.onclick = () => setMode('rect');
dom.modePolarBtn.onclick = () => setMode('polar');
dom.modeUnrootedBtn.onclick = () => setMode('unrooted');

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

function buildTrackColors() {
  state.trackColors = new Map();
  state.trackStats = new Map();
  state.trackModes = new Map();
  state.trackRamps = new Map();
  state.trackWidths = new Map();
  state.expandedTrack = '';
  state.trackFilter = '';
  if (!state.project) return;
  for (const col of state.project.metadata.columns) {
    const map = state.project.metadata.valuesByColumn.get(col);
    const sorted = [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([v]) => v);
    state.trackColors.set(col, assignColors(sorted));
    const values = [];
    for (const row of state.project.metadata.byTip.values()) values.push(row[col]);
    const stats = analyzeColumn(values);
    state.trackStats.set(col, stats);
    state.trackModes.set(col, stats.defaultMode);
  }
}

function rebuildTrackCache() {
  state.circularTrackSprite = null;
  state.headKey = '';
  const layout = activeLayout();
  if (!state.project || !layout || !state.activeTracks.length) { state.trackCache = []; rebuildBranchColors(); return; }
  const rows = layout.tips;
  const byTip = state.project.metadata.byTip;
  state.trackCache = state.activeTracks.map(col => {
    const mode = state.trackModes.get(col) ?? 'categorical';
    const width = widthForTrack(col, mode);
    const stats = state.trackStats.get(col);
    const colors = new Array(rows.length);
    const binaries = mode === 'binary' ? new Array(rows.length) : null;
    const values = mode === 'bar' ? new Array(rows.length) : null;
    const texts = mode === 'text' ? new Array(rows.length) : null;
    const runsByColor = new Map();
    let runColor = null, runStart = 0, runCount = 0;
    const flush = () => {
      if (!runCount) return;
      let list = runsByColor.get(runColor);
      if (!list) { list = []; runsByColor.set(runColor, list); }
      list.push({ start: runStart, count: runCount });
    };
    const barMin = stats && stats.min >= 0 ? 0 : (stats?.min ?? 0);
    const barSpan = stats ? Math.max(0, stats.max - barMin) : 0;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const raw = row.collapsedKey ? null : byTip.get(row.node.name)?.[col];
      const color = row.collapsedKey ? MISSING_COLOR : colorForCell(col, raw);
      colors[i] = color;
      if (binaries) binaries[i] = row.collapsedKey ? null : parseBinary(raw);
      if (values) {
        const n = row.collapsedKey ? null : parseNumeric(raw);
        values[i] = n === null ? null : (barSpan > 0 ? clamp((n - barMin) / barSpan, 0, 1) : 0.5);
      }
      if (texts) texts[i] = row.collapsedKey || raw == null ? '' : String(raw).trim();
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
    return { col, mode, width, colors, runsByColor, binaries, values, texts };
  });
  rebuildBranchColors();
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
  state.selection = null;
  state.selectionKind = '';
  state.focusedTip = '';
  const hint = document.createElement('p');
  hint.className = 'muted';
  hint.textContent = 'Click any tip or internal branch on the canvas to inspect metadata and export clades.';
  dom.inspector.replaceChildren(hint);
  schedule();
}

function rootedTree() {
  const rooting = dom.rootingSelect.value;
  if (rooting === 'midpoint') return midpointRoot(state.project.root);
  if (rooting === 'custom' && state.rootSplit.length) return rerootAtSplit(state.project.root, state.rootSplit);
  return state.project.root;
}

function rebuildViewLayout() {
  if (!state.project) return;
  state.viewLayout = collapseLayout(state.project.layout, state.collapsedKeys);
  state.resolvedHighlights = resolveHighlights(state.viewLayout, state.cladeHighlights);
  panelsUI.renderHighlightsList();
  dom.expandAllBtn.disabled = !state.collapsedKeys.size;
  state.geometry = undefined;
  state.circularPath = null;
  state.circularTrackSprite = null;
  state.unrootedGeom = null;
  state.unrootedPath = null;
  rebuildTrackCache();
  clearSelection();
  syncRows(state.rect.top);
  schedule();
}

function updateFocusBanner() {
  const focused = isFocused();
  dom.focusBanner.hidden = !focused;
  if (!focused) return;
  const name = state.project.layout.nodes[0].node.name;
  const level = state.focusStack.length > 1 ? ` (level ${state.focusStack.length})` : '';
  dom.focusLabel.textContent = `Focused on ${name ? `${name} \u00b7 ` : ''}${state.project.layout.tips.length} tips${level}`;
  dom.focusBack.hidden = state.focusStack.length < 2;
}

function rebuildLayout() {
  if (!state.project) return;
  let tree = rootedTree();
  if (dom.ladderSelect.value !== 'none') tree = ladderize(tree, dom.ladderSelect.value);
  const options = { branchLengths: dom.rectLengths.checked };
  const full = layoutTree(tree, options);
  state.project.fullLayout = full;
  let layout = full;
  while (state.focusStack.length) {
    const focused = focusLayout(full, state.focusStack.at(-1), options);
    if (focused) { layout = focused; break; }
    state.focusStack.pop();
  }
  state.project.layout = layout;
  state.tipsById = new Map(layout.tips.map(point => [point.node.name, point]));
  rebuildViewLayout();
  updateFocusBanner();
  updateTipSearch();
  panelsUI.updateStatusReport();
}

function setFocus(stack) {
  if (!state.project) return;
  state.focusStack = stack;
  Object.assign(state.circle, { x: 0, y: 0, scale: 1 });
  Object.assign(state.unrootedCam, { x: 0, y: 0, scale: 1 });
  Object.assign(state.rect, { x: 0, top: 0, width: 1 });
  dom.widthZoom.value = 1;
  rebuildLayout();
  fitView();
}
dom.focusBack.onclick = () => setFocus(state.focusStack.slice(0, -1));
dom.focusFull.onclick = () => setFocus([]);

function rerootHere(point) {
  const source = point.source ?? point;
  if (!state.project || !source.parent) return;
  const ids = cladeTipIds(source);
  const all = state.project.fullLayout.tips.map(tip => tip.node.name);
  let split = ids;
  if (ids.length * 2 > all.length) {
    const inside = new Set(ids);
    split = all.filter(id => !inside.has(id));
  }
  if (!split.length || split.length === all.length) return;
  state.rootSplit = split;
  dom.customRootOption.disabled = false;
  dom.rootingSelect.value = 'custom';
  state.focusStack = [];
  rebuildLayout();
  fitView();
}

dom.expandAllBtn.onclick = () => {
  if (!state.collapsedKeys.size) return;
  state.collapsedKeys = new Set();
  rebuildViewLayout();
  panelsUI.updateStatusReport();
};

function ensureGeometry() {
  if (!state.geometry) {
    state.circularTrackSprite = null;
    state.geometry = circularGeometry(activeLayout(), {
      rotation: Number(dom.rotation.value),
      sweep: Number(dom.sweep.value),
      branchLengths: dom.lengths.checked
    });
    const path = new Path2D();
    const scaleR = state.geometry.outerRadius ? 1 / state.geometry.outerRadius : 0;
    for (const p of state.geometry.points) {
      if (!p.parent) continue;
      const r0 = p.parent.radius * scaleR, r1 = p.radius * scaleR;
      const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
      path.moveTo(r0 * cos, r0 * sin);
      path.lineTo(r1 * cos, r1 * sin);
    }
    for (const arc of state.geometry.arcs) {
      const r = arc.radius * scaleR;
      path.moveTo(r * Math.cos(arc.start), r * Math.sin(arc.start));
      path.arc(0, 0, r, arc.start, arc.end);
    }
    state.circularPath = path;
  }
  return state.geometry;
}

function ensureUnrooted() {
  if (!state.unrootedGeom) {
    state.unrootedGeom = unrootedGeometry(activeLayout(), {
      rotation: Number(dom.unrootedRotation.value),
      branchLengths: dom.unrootedLengths.checked
    });
    const path = new Path2D();
    const scaleR = state.unrootedGeom.outerRadius ? 1 / state.unrootedGeom.outerRadius : 0;
    for (const p of state.unrootedGeom.points) {
      if (!p.parent) continue;
      path.moveTo(p.parent.x * scaleR, p.parent.y * scaleR);
      path.lineTo(p.x * scaleR, p.y * scaleR);
    }
    state.unrootedPath = path;
  }
  return state.unrootedGeom;
}

function schedule() {
  if (!state.frame) state.frame = requestAnimationFrame(() => { state.frame = 0; draw(); });
}

function syncRows(top = state.rect.top) {
  el('spacer').style.height = `${radial() ? 0 : (activeLayout()?.tips.length ?? 0) * state.rect.stride}px`;
  if (!radial()) { dom.scroll.scrollTop = top; state.rect.top = dom.scroll.scrollTop; }
}

function syncMode() {
  dom.polarControls.hidden = !polar();
  dom.unrootedControls.hidden = !unrooted();
  dom.rectControls.hidden = radial();
  dom.supportMinWrap.hidden = radial() || (!dom.supportToggle.checked && !dom.supportDotsToggle.checked);
  dom.trackHead.hidden = radial();
  dom.trackHead.style.display = radial() ? 'none' : '';
  dom.scroll.style.overflowY = radial() ? 'hidden' : '';
  syncRows();
  schedule();
}

function fitRect() {
  const layout = activeLayout();
  if (!layout || radial()) return;
  state.rect.stride = Math.min(20, dom.scroll.clientHeight / Math.max(1, layout.tips.length));
  state.rect.x = state.rect.top = 0;
  state.rect.width = 1;
  state.rect.fit = true;
  dom.zoom.value = state.rect.stride;
  dom.widthZoom.value = 1;
  syncRows(0);
}

function fitView() {
  if (!state.project) return;
  if (radial()) Object.assign(radialCam(), { x: 0, y: 0, scale: 1 });
  else fitRect();
  schedule();
}
dom.fitButton.onclick = fitView;

function rectFrame(w) {
  const { maxX } = activeLayout();
  const gutter = Math.floor(w * 0.62), offset = dom.scroll.scrollTop, stride = state.rect.stride;
  const spanX = Math.max(1, gutter - 28) * state.rect.width;
  return {
    gutter, offset, stride, spanX, maxX,
    xOf: p => 12 + state.rect.x + (maxX ? p.x / maxX : 0) * spanX,
    yOf: row => (row + 0.5) * stride - offset,
    rowAt: py => (py + offset) / stride
  };
}

function circularFrame(w, h) {
  const geom = ensureGeometry();
  const trackCount = state.activeTracks.length;
  const { totalSpan } = polarTrackLayout(0);
  const labelReserve = state.tipLabelMode !== LABEL_NONE && labelsFit(Math.min(w, h) * 0.35, geom.step, state.labelSize)
    ? Math.min(Math.min(w, h) * 0.22, 110) : 0;
  const base = Math.max(12, Math.min(w, h) / 2 - 22 - totalSpan - labelReserve);
  const ring = base * state.circle.scale, branchRadius = (base - 10) * state.circle.scale;
  const cx = w / 2 + state.circle.x, cy = h / 2 + state.circle.y;
  const radius = r => (geom.outerRadius ? r / geom.outerRadius * branchRadius : 0);
  const outerRing = ring + (trackCount ? 4 + totalSpan : 2);
  return { geom, trackCount, base, ring, branchRadius, cx, cy, radius, outerRing };
}

function unrootedFrame(w, h) {
  const geom = ensureUnrooted();
  const base = Math.max(12, Math.min(w, h) / 2 - 28);
  const branchRadius = base * state.unrootedCam.scale;
  const scale = geom.outerRadius ? branchRadius / geom.outerRadius : 1;
  const cx = w / 2 + state.unrootedCam.x, cy = h / 2 + state.unrootedCam.y;
  return { geom, branchRadius, scale, cx, cy };
}

function focusTip(id) {
  const row = visibleRowForTip(id);
  if (!row) return;
  state.focusedTip = id;
  if (!radial()) {
    state.rect.stride = Math.max(20, state.rect.stride);
    state.rect.fit = false;
    dom.zoom.value = state.rect.stride;
    syncRows((row.y + 0.5) * state.rect.stride - dom.scroll.clientHeight / 2);
  } else if (polar()) {
    const f = circularFrame(dom.scroll.clientWidth, dom.scroll.clientHeight);
    const { angle } = f.geom.tips[row.y];
    state.circle.x = -f.ring * Math.cos(angle);
    state.circle.y = -f.ring * Math.sin(angle);
  } else {
    const f = unrootedFrame(dom.scroll.clientWidth, dom.scroll.clientHeight);
    const t = f.geom.tips[row.y];
    state.unrootedCam.x = -t.x * f.scale;
    state.unrootedCam.y = -t.y * f.scale;
  }
  schedule();
}

function draw() {
  const w = dom.scroll.clientWidth, h = dom.scroll.clientHeight, dpr = devicePixelRatio || 1;
  if (!w || !h) return;
  const pixelsX = Math.round(w * dpr), pixelsY = Math.round(h * dpr);
  if (dom.canvas.width !== pixelsX || dom.canvas.height !== pixelsY) {
    dom.canvas.width = pixelsX;
    dom.canvas.height = pixelsY;
  }
  dom.canvas.style.width = `${w}px`;
  dom.canvas.style.height = `${h}px`;
  dom.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  dom.ctx.clearRect(0, 0, w, h);
  if (!state.project) return;
  if (polar()) drawCircular(w, h, circularFrame);
  else if (unrooted()) drawUnrooted(w, h, unrootedFrame);
  else drawRectangular(w, h, rectFrame);
}

function setStride(value, anchor) {
  const row = (dom.scroll.scrollTop + anchor) / state.rect.stride;
  state.rect.stride = value;
  state.rect.fit = false;
  dom.zoom.value = value;
  syncRows(row * value - anchor);
  schedule();
}

function setWidth(value, anchor) {
  state.rect.x = anchor - 12 - (anchor - 12 - state.rect.x) * value / state.rect.width;
  state.rect.width = value;
  state.rect.fit = false;
  dom.widthZoom.value = value;
  schedule();
}

function updateTipSearch() {
  if (!state.project) { dom.tipResults.replaceChildren(); dom.tipStatus.textContent = 'Enter a tip ID to jump.'; return; }
  const { results, total } = findTips(state.project.layout.tips, dom.tipSearch.value);
  dom.tipResults.replaceChildren(...results.map(tip => {
    const id = tip.node.name, variant = state.variantsByTip.get(id);
    return new Option(variant ? `${id} · ${variant}` : id, id);
  }));
  dom.tipStatus.textContent = !dom.tipSearch.value.trim()
    ? 'Enter a tip ID to jump.'
    : total ? `Showing ${results.length} of ${total} matching tips` : 'No matching tips.';
}

function updateCatalog() {
  const query = el('search').value.toLowerCase();
  const entries = [...(state.project?.annotations.variants ?? [])].filter(([id]) => id === state.selected || id.toLowerCase().includes(query));
  entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  el('catalog').replaceChildren(new Option('No selection', ''), ...entries.map(([id, ids]) => new Option(`${id} (${ids.length})`, id)));
  el('catalog').value = state.selected;
}

function selectVariant(id) {
  state.selected = id;
  state.matches = state.project?.annotations.variants.get(id) ?? [];
  state.hits = new Set(state.matches);
  state.cursor = -1;
  state.focusedTip = '';
  el('prev').disabled = el('next').disabled = !state.matches.length;
  dom.pinButton.disabled = !id;
  el('match').textContent = id ? `${id}: ${state.matches.length} matching tips` : 'No variant selected.';
  schedule();
}

function jump(step) {
  if (!state.matches.length) return;
  state.cursor = state.cursor < 0
    ? (step > 0 ? 0 : state.matches.length - 1)
    : (state.cursor + step + state.matches.length) % state.matches.length;
  const id = state.matches[state.cursor];
  focusTip(id);
  el('match').textContent = `${state.selected}: ${state.cursor + 1} of ${state.matches.length} · ${id}`;
}

const panelsUI = createPanelsUI({
  rebuildTrackCache,
  schedule,
  inspect: hit => inspectorUI.inspect(hit)
});

const inspectorUI = createInspectorUI({
  circularFrame,
  unrootedFrame,
  rectFrame,
  clearSelection,
  rebuildViewLayout,
  updateStatusReport: () => panelsUI.updateStatusReport(),
  setFocus,
  renderHighlightsList: () => panelsUI.renderHighlightsList(),
  rerootHere,
  toggleDock,
  setTab,
  schedule
});

const workspaceIO = createWorkspaceIO({
  ensureGeometry,
  ensureUnrooted,
  download,
  renderLabelOptions: () => panelsUI.renderLabelOptions(),
  renderTracks: () => panelsUI.renderTracks(),
  renderLegend: () => panelsUI.renderLegend(),
  rebuildLayout,
  selectVariant,
  updateCatalog,
  syncMode
});

dom.scroll.addEventListener('wheel', event => {
  if (!state.project || (!radial() && !event.ctrlKey && !event.shiftKey)) return;
  event.preventDefault();
  const bounds = dom.scroll.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? dom.scroll.clientHeight : 1;
  const factor = Math.exp(clamp(-event.deltaY * units * 0.003, -0.6, 0.6));
  if (radial()) {
    const cam = radialCam();
    const next = clamp(cam.scale * factor, 0.25, 32), ratio = next / cam.scale;
    const ax = x - dom.scroll.clientWidth / 2, ay = y - dom.scroll.clientHeight / 2;
    cam.x = ax - (ax - cam.x) * ratio;
    cam.y = ay - (ay - cam.y) * ratio;
    cam.scale = next;
  } else if (event.shiftKey) setWidth(clamp(state.rect.width * factor, 1, 16), x);
  else setStride(clamp(state.rect.stride * factor, Math.min(0.001, state.rect.stride), 80), y);
  schedule();
}, { passive: false });

dom.scroll.addEventListener('pointerdown', event => {
  state.downAt = { x: event.clientX, y: event.clientY };
  inspectorUI.hideTooltip();
  if (!state.project || event.pointerType !== 'mouse' || event.button !== 0 || (event.target !== el('spacer') && event.offsetX >= dom.scroll.clientWidth)) return;
  const cam = radial() ? radialCam() : null;
  state.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, cam, left: cam ? cam.x : state.rect.x, top: cam ? cam.y : dom.scroll.scrollTop };
  dom.scroll.setPointerCapture(event.pointerId);
});

dom.scroll.addEventListener('pointermove', event => {
  if (state.drag && state.drag.id === event.pointerId) {
    const dx = event.clientX - state.drag.x, dy = event.clientY - state.drag.y;
    if (state.drag.cam) { state.drag.cam.x = state.drag.left + dx; state.drag.cam.y = state.drag.top + dy; }
    else { state.rect.x = state.drag.left + dx; state.rect.fit = false; dom.scroll.scrollTop = state.drag.top - dy; state.rect.top = dom.scroll.scrollTop; }
    schedule();
    return;
  }
  if (event.pointerType !== 'mouse') return;
  state.hoverPos = { x: event.clientX, y: event.clientY };
  if (state.drag) { inspectorUI.hideTooltip(); return; }
  if (!state.hoverFrame) state.hoverFrame = requestAnimationFrame(() => inspectorUI.updateHover());
});

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  dom.scroll.addEventListener(name, () => { state.drag = undefined; });
}
dom.scroll.addEventListener('pointerleave', () => { state.hoverPos = null; inspectorUI.hideTooltip(); });
dom.scroll.addEventListener('scroll', () => { if (!radial()) state.rect.top = dom.scroll.scrollTop; inspectorUI.hideTooltip(); schedule(); }, { passive: true });
dom.scroll.addEventListener('wheel', () => inspectorUI.hideTooltip(), { passive: true });
new ResizeObserver(() => { if (state.rect.fit && !radial()) fitRect(); schedule(); }).observe(dom.scroll);

dom.scroll.addEventListener('click', event => {
  if (!state.project) return;
  if (state.downAt && Math.hypot(event.clientX - state.downAt.x, event.clientY - state.downAt.y) > 4) return;
  const bounds = dom.scroll.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  if (x >= dom.scroll.clientWidth) return;
  const hit = inspectorUI.hitAt(x, y);
  if (hit) inspectorUI.inspect(hit);
  else clearSelection();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && state.selection) { clearSelection(); return; }
  if (event.target.matches('input, select, textarea') || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'f' || event.key === 'F') fitView();
  else if (event.key === '[' || event.key === ']') toggleDock();
  else if (event.key === '1') setTab('tree');
  else if (event.key === '2') setTab('tracks');
  else if (event.key === '3') setTab('explore');
  else if (event.key === '4') setTab('inspect');
});

dom.svgButton.onclick = workspaceIO.exportSvg;
dom.saveButton.onclick = workspaceIO.saveWorkspace;
dom.loadButton.onclick = () => dom.stateInput.click();
dom.stateInput.addEventListener('change', async () => {
  const file = dom.stateInput.files[0];
  dom.stateInput.value = '';
  if (!file) return;
  try { workspaceIO.applyWorkspace(await file.text()); }
  catch (error) { el('report').textContent = `Workspace load failed: ${error.message}`; }
});

dom.pinButton.onclick = () => {
  if (!state.selected) return;
  if (!state.pinnedVariants.includes(state.selected) && state.pinnedVariants.length < 10) state.pinnedVariants.push(state.selected);
  panelsUI.renderLegend();
  schedule();
};
dom.clearPinsButton.onclick = () => {
  state.pinnedVariants = [];
  panelsUI.renderLegend();
  schedule();
};

el('table').addEventListener('change', event => populateColumns(event.target.files[0]));
el('import').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const treeFile = el('tree').files[0];
    const tableFile = el('table').files[0];
    if (!treeFile && !tableFile) throw new Error('Select a tree file (or a metadata table for the current tree)');
    if (!treeFile && !state.project) throw new Error('Select a Newick or NEXUS tree file');
    const id = el('id').value.trim(), variant = el('variant').value.trim();
    if (treeFile) {
      const [treeText, tableText] = await Promise.all([treeFile.text(), tableFile ? tableFile.text() : Promise.resolve('')]);
      state.project = importProject(treeText, tableText, id, variant);
      state.project.fullLayout = state.project.layout;
      state.focusStack = [];
      state.cladeHighlights = new Map();
      state.resolvedHighlights = [];
      state.branchColorMap = new Map();
      state.customColors = new Map();
      state.cladeInfoCache = new WeakMap();
      inspectorUI.hideTooltip();
      state.geometry = undefined;
      state.circularPath = null;
      state.circularTrackSprite = null;
      state.unrootedGeom = null;
      state.unrootedPath = null;
      state.focusedTip = '';
      state.collapsedKeys = new Set();
      clearSelection();
      dom.ladderSelect.value = 'none';
      dom.rootingSelect.value = 'input';
      state.rootSplit = [];
      dom.customRootOption.disabled = true;
      dom.rectLengths.checked = dom.lengths.checked = dom.unrootedLengths.checked = true;
      dom.alignTips.checked = dom.polarAlignTips.checked = false;
      dom.colorBranchesToggle.checked = false;
      const defaultTrack = state.project.variantColumn || state.project.metadata.columns[0] || '';
      state.activeTracks = state.project.hasMetadata && defaultTrack ? [defaultTrack] : [];
      state.pinnedVariants = [];
      state.tipsById = new Map(state.project.layout.tips.map(point => [point.node.name, point]));
      state.viewLayout = collapseLayout(state.project.layout, state.collapsedKeys);
      dom.expandAllBtn.disabled = true;
      buildTrackColors();
      rebuildTrackCache();
      panelsUI.renderTracks();
      panelsUI.renderLegend();
      panelsUI.renderHighlightsList();
      panelsUI.renderLabelOptions();
      state.variantsByTip = new Map([...state.project.annotations.variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
      Object.assign(state.rect, { x: 0, top: 0, width: 1, stride: 20, fit: false });
      Object.assign(state.circle, { x: 0, y: 0, scale: 1 });
      Object.assign(state.unrootedCam, { x: 0, y: 0, scale: 1 });
      dom.zoom.value = 20;
      dom.widthZoom.value = 1;
      el('search').value = '';
      dom.tipSearch.value = '';
      selectVariant('');
      updateCatalog();
      updateTipSearch();
      syncMode();
      updateFocusBanner();
      dom.fitButton.disabled = dom.svgButton.disabled = dom.saveButton.disabled = dom.loadButton.disabled = false;
    } else {
      const tableText = await tableFile.text();
      Object.assign(state.project, attachMetadata(state.project, tableText, id, variant));
      state.cladeInfoCache = new WeakMap();
      state.customColors = new Map();
      const defaultTrack = state.project.variantColumn || state.project.metadata.columns[0] || '';
      state.activeTracks = defaultTrack ? [defaultTrack] : [];
      state.pinnedVariants = [];
      buildTrackColors();
      rebuildTrackCache();
      panelsUI.renderTracks();
      panelsUI.renderLegend();
      panelsUI.renderLabelOptions();
      state.variantsByTip = new Map([...state.project.annotations.variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
      selectVariant('');
      updateCatalog();
      updateTipSearch();
      if (state.selection) inspectorUI.renderInspector({ kind: state.selectionKind, point: state.selection });
      schedule();
    }
    panelsUI.updateStatusReport();
    panelsUI.renderAudit(state.project.annotations);
    el('project').hidePopover();
  } catch (error) {
    el('report').textContent = `Import failed: ${error.message}${state.project ? ' (previous tree retained)' : ''}`;
  } finally {
    button.disabled = false;
  }
});

const setUseLengths = checked => {
  dom.rectLengths.checked = dom.lengths.checked = dom.unrootedLengths.checked = checked;
  rebuildLayout();
};
dom.ladderSelect.onchange = rebuildLayout;
dom.rootingSelect.onchange = () => { state.focusStack = []; rebuildLayout(); };
dom.rectLengths.onchange = () => setUseLengths(dom.rectLengths.checked);
dom.lengths.oninput = () => setUseLengths(dom.lengths.checked);
dom.unrootedLengths.oninput = () => setUseLengths(dom.unrootedLengths.checked);
dom.alignTips.onchange = () => { dom.polarAlignTips.checked = dom.alignTips.checked; schedule(); };
dom.polarAlignTips.onchange = () => { dom.alignTips.checked = dom.polarAlignTips.checked; schedule(); };
dom.colorBranchesToggle.onchange = () => { rebuildBranchColors(); schedule(); };
dom.supportToggle.onchange = () => { syncMode(); };
dom.supportDotsToggle.onchange = () => { syncMode(); };
dom.supportMin.oninput = () => { schedule(); };
for (const input of [dom.rotation, dom.sweep]) {
  input.oninput = () => { state.geometry = undefined; state.circularPath = null; state.circularTrackSprite = null; schedule(); };
}
dom.unrootedRotation.oninput = () => { state.unrootedGeom = null; state.unrootedPath = null; schedule(); };
dom.widthZoom.oninput = () => setWidth(Number(dom.widthZoom.value), dom.scroll.clientWidth * 0.31);
dom.zoom.oninput = () => setStride(Number(dom.zoom.value), dom.scroll.clientHeight / 2);
dom.tipLabelSelect.onchange = () => { state.tipLabelMode = dom.tipLabelSelect.value; state.headKey = ''; schedule(); };
dom.labelSizeInput.oninput = () => { state.labelSize = Number(dom.labelSizeInput.value); schedule(); };
el('search').oninput = updateCatalog;
el('catalog').onchange = event => selectVariant(event.target.value);
dom.tipSearch.oninput = updateTipSearch;
dom.tipResults.onchange = event => { if (event.target.value) focusTip(event.target.value); };
el('prev').onclick = () => jump(-1);
el('next').onclick = () => jump(1);

panelsUI.renderTracks();
panelsUI.renderLegend();
panelsUI.renderHighlightsList();
syncMode();
