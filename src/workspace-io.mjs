import { rerootAtSplit } from './tree-ops.mjs';
import {
  rampHexStops, parseBinary, parseNumeric, MISSING_COLOR, OTHER_COLOR, BINARY_ABSENT_COLOR
} from './palette.mjs';
import { buildSvg } from './svg-export.mjs';
import { serializeState, parseState } from './state.mjs';
import { resolveCategoryColor } from './annotations-ui.mjs';
import {
  el, dom, state, polar, unrooted, radialCam, clamp, formatNumber, activeLayout,
  colorForCell, effectiveTrackSpecs, flatActiveTracks
} from './viewer-state.mjs';

export function createWorkspaceIO(deps) {
  const {
    ensureGeometry, ensureUnrooted, download, renderLabelOptions,
    renderTracks, renderLegend, rebuildLayout, selectVariant, updateCatalog, syncMode
  } = deps;

  function legendGroups() {
    const groups = [];
    if (state.pinnedVariants.length && state.pinColorMap) {
      groups.push({
        title: 'Pinned values',
        items: state.pinnedVariants.map(v => ({ label: v, color: state.pinColorMap.get(v) }))
      });
    }
    if (state.cladeHighlights.size) {
      const byKey = new Map(state.resolvedHighlights.map(h => [h.key, h]));
      const items = [];
      for (const [key, item] of state.cladeHighlights) {
        const resolved = byKey.get(key);
        const count = resolved ? ` (${resolved.maxY - resolved.minY + 1})` : '';
        items.push({ label: `${item.label || 'Clade'}${count}`, color: item.color });
      }
      groups.push({ title: 'Clade highlights', items });
    }
    for (const track of effectiveTrackSpecs()) {
      if (track.visible === false) continue;
      const scaleNote = (track.mode === 'continuous' || track.mode === 'bar') && track.style.scale === 'log10'
        ? ' [Log10]'
        : '';
      const title = track.kind === 'matrix'
        ? `${track.label} (${track.columns.length})`
        : `${track.label}${scaleNote}`;
      if (track.mode === 'continuous' || track.mode === 'bar') {
        const col = track.kind === 'matrix' ? track.columns[0] : track.column;
        const stats = state.trackStats.get(col);
        const minVal = stats ? (track.mode === 'bar' && stats.min >= 0 ? 0 : stats.min) : 0;
        const maxVal = stats ? stats.max : 1;
        groups.push({
          title,
          gradient: {
            stops: rampHexStops(track.style.ramp),
            minLabel: formatNumber(minVal),
            midLabel: formatNumber((minVal + maxVal) / 2),
            maxLabel: formatNumber(maxVal)
          }
        });
      } else if (track.mode === 'binary') {
        groups.push({
          title,
          items: [
            { label: 'Present', color: track.style.presentColor },
            { label: 'Absent', color: track.style.absentColor ?? BINARY_ABSENT_COLOR },
            { label: 'Missing', color: MISSING_COLOR }
          ]
        });
      } else if (track.kind === 'column') {
        const entries = [...(state.trackColors.get(track.column) ?? new Map())];
        const valCounts = state.project?.metadata.valuesByColumn.get(track.column);
        const limit = track.style.maxCategories ?? 10;
        const items = entries.slice(0, limit).map(([label]) => {
          const n = valCounts?.get(label)?.length;
          return {
            label: n ? `${label} (${n})` : label,
            color: track.style.customColors?.[label]
              ?? resolveCategoryColor(track.column, label, state.trackColors, state.customColors, MISSING_COLOR)
          };
        });
        if (entries.length > limit) items.push({ label: `+ ${entries.length - limit} other values`, color: OTHER_COLOR });
        items.push({ label: 'Missing', color: MISSING_COLOR });
        groups.push({ title, items });
      }
    }
    return groups;
  }

  function svgTracks() {
    const tracks = [];
    if (state.pinnedVariants.length && state.pinColorMap) {
      tracks.push({
        name: 'Pinned values',
        mode: 'categorical',
        width: 10,
        gapAfter: 3,
        colorOf: id => {
          const v = state.variantsByTip.get(id);
          return v && state.pinColorMap.has(v) ? state.pinColorMap.get(v) : MISSING_COLOR;
        }
      });
    }
    for (const spec of flatActiveTracks()) {
      const col = spec.column;
      const stats = state.trackStats.get(col);
      const barMin = stats && stats.min >= 0 ? 0 : (stats?.min ?? 0);
      const barSpan = stats ? Math.max(0, stats.max - barMin) : 0;
      tracks.push({
        name: spec.label,
        mode: spec.mode,
        width: spec.width,
        gapAfter: spec.gapAfter ?? 3,
        absentColor: spec.style?.absentColor ?? BINARY_ABSENT_COLOR,
        groupLabel: spec.groupLabel,
        isGroupStart: spec.isGroupStart,
        isGroupEnd: spec.isGroupEnd,
        colorOf: id => colorForCell(col, state.project.metadata.byTip.get(id)?.[col], spec.style),
        binaryOf: id => parseBinary(state.project.metadata.byTip.get(id)?.[col]),
        valueOf: id => {
          const n = parseNumeric(state.project.metadata.byTip.get(id)?.[col]);
          return n === null ? null : (barSpan > 0 ? clamp((n - barMin) / barSpan, 0, 1) : 0.5);
        },
        textOf: id => {
          const raw = state.project.metadata.byTip.get(id)?.[col];
          return raw == null ? '' : String(raw).trim();
        }
      });
    }
    return tracks;
  }

  function exportSvg() {
    if (!state.project) return;
    const svg = buildSvg({
      layout: activeLayout(),
      geometry: polar() ? ensureGeometry() : unrooted() ? ensureUnrooted() : undefined,
      mode: state.layoutMode,
      alignTips: dom.alignTips.checked,
      trackOrder: state.trackOrder ?? 'tracks-first',
      gutterRatio: state.gutterRatio ?? 0.62,
      highlights: state.resolvedHighlights,
      branchColors: state.branchColorMap.size ? state.branchColorMap : undefined,
      tracks: svgTracks(),
      legend: legendGroups(),
      support: { show: dom.supportToggle.checked, dots: dom.supportDotsToggle.checked, min: Number(dom.supportMin.value) }
    });
    download('phylo-workbench_tree.svg', svg, 'image/svg+xml');
  }

  function saveWorkspace() {
    if (!state.project) return;
    const serializedCustomColors = {};
    for (const [col, map] of state.customColors) {
      if (map.size) serializedCustomColors[col] = Object.fromEntries(map);
    }
    const payload = {
      idColumn: state.project.idColumn,
      variantColumn: state.project.variantColumn,
      tracks: state.activeTracks,
      trackModes: Object.fromEntries(state.trackModes),
      trackRamp: state.trackRamp,
      trackSpecs: effectiveTrackSpecs(),
      customColors: serializedCustomColors,
      highlights: [...state.cladeHighlights.entries()].map(([key, item]) => ({ key, color: item.color, label: item.label })),
      pinned: state.pinnedVariants,
      selectedVariant: state.selected,
      view: {
        layout: state.layoutMode,
        order: dom.ladderSelect.value,
        rooting: dom.rootingSelect.value,
        rootSplit: state.rootSplit,
        collapsed: [...state.collapsedKeys],
        rectLengths: dom.rectLengths.checked,
        alignTips: dom.alignTips.checked,
        colorBranches: dom.colorBranchesToggle.checked,
        support: dom.supportToggle.checked,
        supportDots: dom.supportDotsToggle.checked,
        minSupport: Number(dom.supportMin.value),
        rotation: Number(dom.rotation.value),
        sweep: Number(dom.sweep.value),
        useLengths: dom.lengths.checked,
        stride: state.rect.stride,
        width: state.rect.width,
        circleScale: radialCam().scale,
        tipLabel: state.tipLabelMode,
        labelSize: state.labelSize,
        gutterRatio: state.gutterRatio ?? 0.62,
        trackOrder: state.trackOrder ?? 'tracks-first'
      }
    };
    download('phylo-workbench_workspace.json', serializeState(payload), 'application/json');
  }

  function applyWorkspace(text) {
    if (!state.project) throw new Error('Load a tree first');
    const s = parseState(text);
    const v = s.view;
    const notes = [];
    const known = new Set(state.project.metadata.columns);
    state.trackRamp = s.trackRamp;
    state.customColors = new Map();
    for (const [col, entries] of Object.entries(s.customColors ?? {})) {
      if (known.has(col)) state.customColors.set(col, new Map(Object.entries(entries)));
    }
    const filteredSpecs = [];
    for (const spec of s.trackSpecs) {
      if (spec.kind === 'matrix') {
        const cols = spec.columns.filter(c => known.has(c));
        if (cols.length) filteredSpecs.push({ ...spec, columns: cols });
      } else if (known.has(spec.column)) {
        const numericOnly = spec.mode === 'continuous' || spec.mode === 'bar';
        const mode = numericOnly && !state.trackStats.get(spec.column)?.isNumeric ? 'categorical' : spec.mode;
        filteredSpecs.push({ ...spec, mode });
      }
    }
    state.trackSpecs = filteredSpecs;
    state.selectedTrackId = '';
    const flat = flatActiveTracks();
    state.activeTracks = flat.map(item => item.column);
    for (const item of flat) {
      state.trackModes.set(item.column, item.mode);
      state.trackWidths.set(item.column, item.width);
      state.trackRamps.set(item.column, item.style.ramp);
    }
    state.cladeHighlights = new Map(s.highlights.map(h => [h.key, { color: h.color, label: h.label }]));
    state.pinnedVariants = s.pinned.filter(value => state.project.annotations.variants.has(value));
    let rooting = v.rooting;
    state.rootSplit = v.rootSplit;
    if (rooting === 'custom') {
      try { rerootAtSplit(state.project.root, state.rootSplit); }
      catch { rooting = 'input'; state.rootSplit = []; notes.push('saved custom root not found in this tree'); }
    }
    dom.customRootOption.disabled = !state.rootSplit.length;
    dom.rootingSelect.value = rooting;
    state.collapsedKeys = new Set(v.collapsed);
    state.focusStack = [];
    state.layoutMode = ['rect', 'polar', 'unrooted'].includes(v.layout) ? v.layout : 'rect';
    dom.modeRectBtn.classList.toggle('active', state.layoutMode === 'rect');
    dom.modePolarBtn.classList.toggle('active', state.layoutMode === 'polar');
    dom.modeUnrootedBtn.classList.toggle('active', state.layoutMode === 'unrooted');
    dom.ladderSelect.value = v.order;
    const useLen = state.layoutMode === 'rect' ? v.rectLengths : v.useLengths;
    dom.rectLengths.checked = dom.lengths.checked = dom.unrootedLengths.checked = useLen;
    dom.alignTips.checked = dom.polarAlignTips.checked = v.alignTips;
    dom.colorBranchesToggle.checked = v.colorBranches;
    dom.supportToggle.checked = v.support;
    dom.supportDotsToggle.checked = v.supportDots;
    dom.supportMin.value = String(v.minSupport);
    dom.rotation.value = String(v.rotation);
    dom.sweep.value = String(v.sweep);
    Object.assign(state.rect, { x: 0, top: 0, width: v.width, stride: v.stride, fit: false });
    Object.assign(state.circle, { x: 0, y: 0, scale: state.layoutMode === 'polar' ? v.circleScale : 1 });
    Object.assign(state.unrootedCam, { x: 0, y: 0, scale: state.layoutMode === 'unrooted' ? v.circleScale : 1 });
    dom.zoom.value = String(v.stride);
    dom.widthZoom.value = String(v.width);
    state.labelSize = v.labelSize;
    dom.labelSizeInput.value = String(state.labelSize);
    state.tipLabelMode = v.tipLabel;
    if (typeof v.gutterRatio === 'number') state.gutterRatio = clamp(v.gutterRatio, 0.25, 0.85);
    if (v.trackOrder === 'labels-first' || v.trackOrder === 'tracks-first') {
      state.trackOrder = v.trackOrder;
      const orderSel = el('track-order');
      if (orderSel) orderSel.value = v.trackOrder;
    }
    renderLabelOptions();
    if (state.tipLabelMode !== v.tipLabel) notes.push('saved tip label column not found');
    renderTracks();
    renderLegend();
    rebuildLayout();
    if (state.viewLayout?.unresolved.length) notes.push(`${state.viewLayout.unresolved.length} saved collapsed clades not found`);
    const variant = state.project.annotations.variants.has(s.selectedVariant) ? s.selectedVariant : '';
    selectVariant(variant);
    updateCatalog();
    syncMode();
    if (s.idColumn && (s.idColumn !== state.project.idColumn || s.variantColumn !== state.project.variantColumn)) {
      notes.push(`saved with columns ${s.idColumn} and ${s.variantColumn || '(none)'}`);
    }
    if (s.trackSpecs.length > filteredSpecs.length) notes.push(`${s.trackSpecs.length - filteredSpecs.length} unknown tracks skipped`);
    if (s.pinned.length > state.pinnedVariants.length) notes.push(`${s.pinned.length - state.pinnedVariants.length} unknown pins skipped`);
    el('report').textContent = `Workspace applied${notes.length ? ` (${notes.join('; ')})` : ''}`;
  }

  return { legendGroups, svgTracks, exportSvg, saveWorkspace, applyWorkspace };
}
