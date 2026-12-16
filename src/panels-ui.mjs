import { resolveHighlights } from './clade-view.mjs';
import { assignColors, analyzeColumn, parseBinary, rampHexStops, MISSING_COLOR, BINARY_ABSENT_COLOR } from './palette.mjs';
import { LABEL_ID, LABEL_ID_VARIANT, LABEL_NONE, labelModeForColumn, normalizeLabelMode } from './labels.mjs';
import { resolveCategoryColor } from './annotations-ui.mjs';
import {
  createColumnTrack, createMatrixTrack, defaultTrackWidth,
  detectDelimitedColumn, splitDelimitedColumn, sortMatrixColumns, normalizeTracks
} from './tracks.mjs';
import {
  el, dom, state, clamp, formatNumber, activeLayout, isFocused,
  effectiveTrackSpecs, flatActiveTracks
} from './viewer-state.mjs';

const MODE_OPTIONS = [
  ['categorical', 'Strip'],
  ['binary', 'Binary'],
  ['continuous', 'Heatmap'],
  ['bar', 'Bar'],
  ['text', 'Text']
];

const MODE_LABELS = Object.fromEntries(MODE_OPTIONS);

const RAMP_OPTIONS = [
  ['viridis', 'Viridis'],
  ['blues', 'Blues'],
  ['magma', 'Magma'],
  ['rdbu', 'RdBu (diverging)']
];

export function createPanelsUI(deps) {
  const { rebuildTrackCache, schedule, inspect } = deps;
  const checkedColumns = new Set();
  const expandedLegend = new Set();
  let catFilter = '';
  let dragTrackId = '';
  let activeLegendKey = '';
  let lastProject = null;

  const legendModeBtn = el('legend-mode-btn');
  const legendCard = el('legend-card');
  if (legendModeBtn && legendCard) {
    legendModeBtn.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      const docked = legendCard.classList.toggle('legend-docked');
      legendCard.classList.toggle('legend-floating', !docked);
      legendModeBtn.textContent = docked ? 'Float' : 'Dock';
      schedule();
    };
  }

  const trackOrderSel = el('track-order');
  if (trackOrderSel) {
    trackOrderSel.onchange = () => {
      state.trackOrder = trackOrderSel.value;
      state.headKey = '';
      schedule();
    };
  }

  const divider = el('tree-divider');
  if (divider) {
    let dragging = false;
    divider.addEventListener('pointerdown', event => {
      dragging = true;
      divider.classList.add('dragging');
      divider.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    divider.addEventListener('pointermove', event => {
      if (!dragging) return;
      const bounds = dom.scroll.getBoundingClientRect();
      if (!bounds.width) return;
      state.gutterRatio = clamp((event.clientX - bounds.left) / bounds.width, 0.25, 0.85);
      state.headKey = '';
      schedule();
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      divider.classList.remove('dragging');
    };
    divider.addEventListener('pointerup', stopDrag);
    divider.addEventListener('pointercancel', stopDrag);
    divider.addEventListener('lostpointercapture', stopDrag);
  }

  function makeLegendSection(titleText, tagText = '') {
    const sec = document.createElement('div');
    sec.className = 'legend-sec';
    const head = document.createElement('div');
    head.className = 'legend-sec-head';
    const title = document.createElement('span');
    title.className = 'legend-sec-title';
    title.textContent = titleText;
    title.title = titleText;
    head.append(title);
    if (tagText) {
      const tag = document.createElement('span');
      tag.className = 'legend-sec-tag';
      tag.textContent = tagText;
      head.append(tag);
    }
    sec.append(head);
    return sec;
  }

  function setExploreColumn(col, { clearPins = false } = {}) {
    if (!state.project) return;
    state.project.variantColumn = col || '';
    const variants = new Map();
    const byTip = state.project.metadata.byTip;
    const tips = state.project.fullLayout?.tips ?? state.project.layout?.tips ?? [];
    if (col) {
      for (const tip of tips) {
        const id = tip.node.name;
        const raw = byTip.get(id)?.[col];
        const val = raw == null ? '' : String(raw).trim();
        if (!val) continue;
        let list = variants.get(val);
        if (!list) { list = []; variants.set(val, list); }
        list.push(id);
      }
    }
    state.project.annotations.variants = variants;
    state.variantsByTip = new Map([...variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
    if (clearPins) state.pinnedVariants = [];
    activeLegendKey = '';
    state.selected = '';
    state.matches = [];
    state.hits = new Set();
    state.cursor = -1;
    el('search').value = '';
    const entries = [...variants].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    el('catalog').replaceChildren(
      new Option('No selection', ''),
      ...entries.map(([id, ids]) => new Option(`${id} (${ids.length})`, id))
    );
    el('catalog').value = '';
    el('prev').disabled = el('next').disabled = true;
    dom.pinButton.disabled = true;
    el('match').textContent = entries.length
      ? `Select a value from ${col} (${entries.length} values).`
      : 'No values in this column.';
    renderLegend();
    updateStatusReport();
    schedule();
  }

  function syncExploreColumnSelect() {
    const sel = el('explore-column');
    if (!sel) return;
    const cols = state.project?.metadata.columns ?? [];
    if (!cols.length) {
      sel.replaceChildren(new Option('(no metadata)', ''));
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    sel.replaceChildren(...cols.map(c => new Option(c, c)));
    const target = (state.project.variantColumn && cols.includes(state.project.variantColumn))
      ? state.project.variantColumn
      : cols[0];
    sel.value = target;
    sel.onchange = () => setExploreColumn(sel.value, { clearPins: true });
    if (state.project.variantColumn !== target) {
      setExploreColumn(target);
    }
  }

  function toggleLegendHighlight(key, label, matcher) {
    if (!state.project) return;
    if (activeLegendKey === key) {
      activeLegendKey = '';
      state.selected = '';
      state.matches = [];
      state.hits = new Set();
      state.cursor = -1;
      el('catalog').value = '';
      el('prev').disabled = el('next').disabled = true;
      dom.pinButton.disabled = true;
      el('match').textContent = 'Select a value below to highlight tips.';
      renderLegend();
      schedule();
      return;
    }
    const matched = [];
    for (const [tipId, row] of state.project.metadata.byTip.entries()) {
      if (matcher(row)) matched.push(tipId);
    }
    activeLegendKey = key;
    state.selected = label;
    state.matches = matched;
    state.hits = new Set(matched);
    state.cursor = -1;
    el('catalog').value = '';
    el('prev').disabled = el('next').disabled = !matched.length;
    dom.pinButton.disabled = true;
    el('match').textContent = `${label}: ${matched.length} matching tips`;
    renderLegend();
    schedule();
  }

  function ensureTrackSpecs() {
    if (!state.trackSpecs.length && state.activeTracks.length) {
      state.trackSpecs = effectiveTrackSpecs();
    }
    return state.trackSpecs;
  }

  function syncLegacyFromSpecs() {
    const flat = flatActiveTracks();
    state.activeTracks = flat.map(s => s.column);
    for (const s of flat) {
      state.trackModes.set(s.column, s.mode);
      state.trackWidths.set(s.column, s.width);
      state.trackRamps.set(s.column, s.style.ramp);
      if (s.mode === 'binary') {
        let map = state.customColors.get(s.column);
        if (!map) { map = new Map(); state.customColors.set(s.column, map); }
        map.set('present', s.style.presentColor);
      } else if (s.style.customColors) {
        const entries = Object.entries(s.style.customColors);
        if (entries.length) state.customColors.set(s.column, new Map(entries));
      }
    }
  }

  function commitTracks({ rerender = true } = {}) {
    syncLegacyFromSpecs();
    rebuildTrackCache();
    if (rerender) renderTracks();
    renderLegend();
    schedule();
  }

  function downloadPreset() {
    const payload = {
      app: 'phylo-workbench-tracks',
      version: 1,
      trackSpecs: effectiveTrackSpecs()
    };
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'phylo-workbench_tracks.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importPreset() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file || !state.project) return;
      try {
        const raw = JSON.parse(await file.text());
        const list = Array.isArray(raw) ? raw : raw?.trackSpecs;
        const normalized = normalizeTracks(list);
        const known = new Set(state.project.metadata.columns);
        const filtered = [];
        for (const spec of normalized) {
          if (spec.kind === 'matrix') {
            const cols = spec.columns.filter(c => known.has(c));
            if (cols.length) filtered.push({ ...spec, columns: cols });
          } else if (known.has(spec.column)) {
            filtered.push(spec);
          }
        }
        state.trackSpecs = filtered;
        state.selectedTrackId = '';
        commitTracks();
      } catch (err) {
        el('report').textContent = `Track preset error: ${err.message}`;
      }
    };
    input.click();
  }

  function renderLabelOptions() {
    const cols = state.project?.metadata.columns ?? [];
    dom.tipLabelSelect.replaceChildren(
      new Option('Tip ID \u00b7 Variant', LABEL_ID_VARIANT),
      new Option('Tip ID', LABEL_ID),
      new Option('No labels', LABEL_NONE),
      ...cols.map(col => new Option(`Column: ${col}`, labelModeForColumn(col)))
    );
    state.tipLabelMode = normalizeLabelMode(state.tipLabelMode, cols);
    dom.tipLabelSelect.value = state.tipLabelMode;
    state.headKey = '';
  }

  function renderAudit(annotations) {
    if (!state.project?.hasMetadata) { dom.auditBtn.hidden = true; return; }
    const summary = el('audit-summary'), body = el('audit-body');
    const hasVariant = Boolean(state.project.variantColumn);
    const totalTips = state.project.fullLayout?.tips.length ?? state.project.layout.tips.length;
    const matchedTips = totalTips - annotations.unmatched.length;
    const groups = [
      ['Unmatched tips', annotations.unmatched],
      ...(hasVariant ? [['Empty variants', annotations.missing]] : []),
      ['Unused metadata IDs', annotations.unused]
    ];
    const totalIssues = groups.reduce((sum, [, items]) => sum + items.length, 0);
    dom.auditBtn.hidden = false;
    dom.auditBtn.textContent = totalIssues ? `Audit (${totalIssues})` : 'Audit (OK)';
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

  function buildTrackInspector(track) {
    const box = document.createElement('div');
    box.className = 'trk-inspector';

    const head = document.createElement('div');
    head.className = 'trk-insp-head';
    const title = document.createElement('span');
    title.textContent = track.kind === 'matrix'
      ? `Matrix: ${track.label} (${track.columns.length})`
      : `Track: ${track.column}`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'trk-mini-btn';
    closeBtn.textContent = 'Close';
    closeBtn.onclick = () => {
      state.selectedTrackId = '';
      renderTracks();
    };
    head.append(title, closeBtn);
    box.append(head);

    const labelRow = document.createElement('label');
    labelRow.className = 'trk-insp-row';
    labelRow.textContent = 'Label';
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.value = track.label;
    labelInput.onchange = () => {
      track.label = labelInput.value.trim().slice(0, 80) || (track.kind === 'matrix' ? 'Matrix' : track.column);
      commitTracks();
    };
    labelRow.append(labelInput);
    box.append(labelRow);

    const modeRow = document.createElement('label');
    modeRow.className = 'trk-insp-row';
    modeRow.textContent = 'Encoding';
    const modeSel = document.createElement('select');
    const options = track.kind === 'matrix'
      ? [['binary', 'Binary'], ['continuous', 'Heatmap']]
      : MODE_OPTIONS.filter(([val]) => {
        if (val === 'continuous' || val === 'bar') return Boolean(state.trackStats.get(track.column)?.isNumeric);
        return true;
      });
    for (const [val, text] of options) modeSel.append(new Option(text, val));
    modeSel.value = track.mode;
    modeSel.onchange = () => {
      track.mode = modeSel.value;
      if (track.kind === 'column') track.width = defaultTrackWidth(track.mode);
      commitTracks();
    };
    modeRow.append(modeSel);
    box.append(modeRow);

    const isMatrix = track.kind === 'matrix';
    if (isMatrix) {
      const sortRow = document.createElement('div');
      sortRow.className = 'trk-insp-row';
      const sortLbl = document.createElement('span');
      sortLbl.textContent = 'Sort columns';
      const sortBtns = document.createElement('span');
      sortBtns.className = 'trk-sec-actions';
      const byPrev = document.createElement('button');
      byPrev.type = 'button';
      byPrev.className = 'trk-mini-btn';
      byPrev.textContent = 'Prevalence';
      byPrev.onclick = () => {
        track.columns = sortMatrixColumns(track.columns, state.project.metadata.byTip, 'prevalence');
        commitTracks();
      };
      const byAlpha = document.createElement('button');
      byAlpha.type = 'button';
      byAlpha.className = 'trk-mini-btn';
      byAlpha.textContent = 'A-Z';
      byAlpha.onclick = () => {
        track.columns = sortMatrixColumns(track.columns, state.project.metadata.byTip, 'alpha');
        commitTracks();
      };
      sortBtns.append(byPrev, byAlpha);
      sortRow.append(sortLbl, sortBtns);
      box.append(sortRow);
    }

    const widthRow = document.createElement('label');
    widthRow.className = 'trk-insp-row';
    const curW = isMatrix ? track.cellWidth : track.width;
    const widthLabel = document.createElement('span');
    widthLabel.textContent = isMatrix ? `Cell: ${curW}px` : `Width: ${curW}px`;
    const widthInput = document.createElement('input');
    widthInput.type = 'range';
    widthInput.min = '6';
    widthInput.max = isMatrix ? '48' : '120';
    widthInput.step = '1';
    widthInput.value = String(curW);
    widthInput.oninput = () => {
      const next = Number(widthInput.value);
      if (isMatrix) track.cellWidth = next;
      else track.width = next;
      widthLabel.textContent = isMatrix ? `Cell: ${next}px` : `Width: ${next}px`;
      commitTracks({ rerender: false });
    };
    widthRow.append(widthLabel, widthInput);
    box.append(widthRow);

    const gapRow = document.createElement('label');
    gapRow.className = 'trk-insp-row';
    const gapLabel = document.createElement('span');
    gapLabel.textContent = `Gap: ${track.gapAfter}px`;
    const gapInput = document.createElement('input');
    gapInput.type = 'range';
    gapInput.min = '0';
    gapInput.max = '24';
    gapInput.step = '1';
    gapInput.value = String(track.gapAfter);
    gapInput.oninput = () => {
      track.gapAfter = Number(gapInput.value);
      gapLabel.textContent = `Gap: ${track.gapAfter}px`;
      commitTracks({ rerender: false });
    };
    gapRow.append(gapLabel, gapInput);
    box.append(gapRow);

    if (track.mode === 'continuous' || track.mode === 'bar') {
      const rampRow = document.createElement('label');
      rampRow.className = 'trk-insp-row';
      rampRow.textContent = 'Color ramp';
      const rampSel = document.createElement('select');
      for (const [val, text] of RAMP_OPTIONS) rampSel.append(new Option(text, val));
      rampSel.value = track.style.ramp;
      const preview = document.createElement('div');
      preview.className = 'trk-ramp-preview';
      preview.style.background = `linear-gradient(90deg, ${rampHexStops(track.style.ramp).join(',')})`;
      rampSel.onchange = () => {
        track.style.ramp = rampSel.value;
        preview.style.background = `linear-gradient(90deg, ${rampHexStops(track.style.ramp).join(',')})`;
        commitTracks({ rerender: false });
      };
      rampRow.append(rampSel);
      box.append(rampRow, preview);

      const scaleRow = document.createElement('label');
      scaleRow.className = 'trk-insp-row';
      scaleRow.textContent = 'Scale';
      const scaleSel = document.createElement('select');
      scaleSel.append(new Option('Linear', 'linear'), new Option('Log10', 'log10'));
      scaleSel.value = track.style.scale ?? 'linear';
      scaleSel.onchange = () => {
        track.style.scale = scaleSel.value;
        commitTracks({ rerender: false });
      };
      scaleRow.append(scaleSel);
      box.append(scaleRow);
    } else if (track.mode === 'binary') {
      const presRow = document.createElement('label');
      presRow.className = 'trk-insp-row';
      presRow.textContent = 'Present color';
      const presPicker = document.createElement('input');
      presPicker.type = 'color';
      presPicker.className = 'trk-color-input';
      presPicker.value = track.style.presentColor;
      presPicker.onchange = () => {
        track.style.presentColor = presPicker.value.toLowerCase();
        commitTracks({ rerender: false });
      };
      presRow.append(presPicker);
      box.append(presRow);

      const absRow = document.createElement('label');
      absRow.className = 'trk-insp-row';
      absRow.textContent = 'Absent color';
      const absPicker = document.createElement('input');
      absPicker.type = 'color';
      absPicker.className = 'trk-color-input';
      absPicker.value = track.style.absentColor ?? BINARY_ABSENT_COLOR;
      absPicker.onchange = () => {
        track.style.absentColor = absPicker.value.toLowerCase();
        commitTracks({ rerender: false });
      };
      absRow.append(absPicker);
      box.append(absRow);
    } else if (track.kind === 'column') {
      const colorMap = state.trackColors.get(track.column) ?? new Map();
      const catHead = document.createElement('div');
      catHead.className = 'trk-insp-row';
      const cTitle = document.createElement('span');
      cTitle.textContent = `Categories (${colorMap.size})`;
      catHead.append(cTitle);
      if (Object.keys(track.style.customColors).length) {
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'trk-mini-btn';
        reset.textContent = 'Reset colors';
        reset.onclick = () => {
          track.style.customColors = {};
          state.customColors.delete(track.column);
          commitTracks();
        };
        catHead.append(reset);
      }
      box.append(catHead);

      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'trk-cat-search';
      search.placeholder = 'Filter categories...';
      search.value = catFilter;

      const list = document.createElement('div');
      list.className = 'trk-cat-list';

      const fillCats = () => {
        const q = catFilter.trim().toLowerCase();
        const items = [];
        for (const [val] of colorMap) {
          if (q && !val.toLowerCase().includes(q)) continue;
          if (items.length >= 40) break;
          const cur = track.style.customColors[val]
            ?? resolveCategoryColor(track.column, val, state.trackColors, state.customColors, MISSING_COLOR);
          const item = document.createElement('label');
          item.className = 'trk-cat-item';
          const picker = document.createElement('input');
          picker.type = 'color';
          picker.className = 'trk-color-input';
          picker.value = cur;
          picker.onchange = () => {
            track.style.customColors[val] = picker.value.toLowerCase();
            commitTracks({ rerender: false });
          };
          const txt = document.createElement('span');
          txt.className = 'trk-cat-label';
          txt.textContent = val;
          item.append(picker, txt);
          items.push(item);
        }
        list.replaceChildren(...items);
      };

      search.oninput = () => {
        catFilter = search.value;
        fillCats();
      };
      fillCats();
      box.append(search, list);
    }

    return box;
  }

  function renderTracks() {
    if (state.project !== lastProject) {
      lastProject = state.project;
      state.trackSpecs = [];
      state.selectedTrackId = '';
      activeLegendKey = '';
      checkedColumns.clear();
      expandedLegend.clear();
    }
    syncExploreColumnSelect();
    if (!state.project || !state.project.metadata.columns.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No metadata loaded. Drop a TSV/CSV or open project to attach metadata.';
      dom.trackList.replaceChildren(empty);
      return;
    }

    const specs = ensureTrackSpecs();
    const usedCols = new Set(specs.flatMap(t => (t.kind === 'matrix' ? t.columns : [t.column])));

    const wrap = document.createElement('div');
    wrap.className = 'trk-wrap';

    const activeSec = document.createElement('div');
    activeSec.className = 'trk-sec';
    const activeHead = document.createElement('div');
    activeHead.className = 'trk-sec-head';
    const activeTitle = document.createElement('span');
    activeTitle.textContent = `Active (${specs.length})`;
    const activeActions = document.createElement('span');
    activeActions.className = 'trk-sec-actions';

    const expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'trk-mini-btn';
    expBtn.textContent = 'Export';
    expBtn.title = 'Save track preset JSON';
    expBtn.disabled = !specs.length;
    expBtn.onclick = downloadPreset;

    const impBtn = document.createElement('button');
    impBtn.type = 'button';
    impBtn.className = 'trk-mini-btn';
    impBtn.textContent = 'Import';
    impBtn.title = 'Load track preset JSON';
    impBtn.onclick = importPreset;

    activeActions.append(expBtn, impBtn);
    if (specs.length) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'trk-mini-btn';
      clearBtn.textContent = 'Clear';
      clearBtn.onclick = () => {
        state.trackSpecs = [];
        state.selectedTrackId = '';
        commitTracks();
      };
      activeActions.append(clearBtn);
    }
    activeHead.append(activeTitle, activeActions);
    activeSec.append(activeHead);

    if (!specs.length) {
      const none = document.createElement('p');
      none.className = 'muted';
      none.textContent = 'No active tracks. Add columns below.';
      activeSec.append(none);
    } else {
      const list = document.createElement('div');
      list.className = 'trk-list';
      specs.forEach((track, idx) => {
        const row = document.createElement('div');
        row.className = 'trk-row';
        if (state.selectedTrackId === track.id) row.classList.add('selected');
        if (track.visible === false) row.classList.add('hidden-trk');
        row.draggable = true;

        row.ondragstart = event => {
          dragTrackId = track.id;
          event.dataTransfer.effectAllowed = 'move';
        };
        row.ondragover = event => {
          event.preventDefault();
          row.classList.add('drag-over');
        };
        row.ondragleave = () => row.classList.remove('drag-over');
        row.ondrop = event => {
          event.preventDefault();
          row.classList.remove('drag-over');
          if (!dragTrackId || dragTrackId === track.id) return;
          const from = specs.findIndex(t => t.id === dragTrackId);
          if (from < 0) return;
          const [moved] = specs.splice(from, 1);
          specs.splice(idx, 0, moved);
          dragTrackId = '';
          commitTracks();
        };

        row.onclick = () => {
          state.selectedTrackId = state.selectedTrackId === track.id ? '' : track.id;
          catFilter = '';
          renderTracks();
        };

        const handle = document.createElement('span');
        handle.className = 'trk-handle';
        handle.textContent = '\u22ee\u22ee';
        handle.title = 'Drag to reorder';

        const name = document.createElement('span');
        name.className = 'trk-name';
        name.textContent = track.label;
        name.title = track.kind === 'matrix' ? track.columns.join(', ') : track.column;

        const badge = document.createElement('span');
        badge.className = 'trk-badge';
        badge.textContent = track.kind === 'matrix'
          ? `Matrix (${track.columns.length})`
          : (MODE_LABELS[track.mode] ?? track.mode);

        const visBtn = document.createElement('button');
        visBtn.type = 'button';
        visBtn.className = 'trk-icon-btn';
        visBtn.textContent = track.visible === false ? 'Show' : 'Hide';
        visBtn.title = track.visible === false ? 'Show track' : 'Hide track';
        visBtn.onclick = event => {
          event.stopPropagation();
          track.visible = track.visible === false;
          commitTracks();
        };

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'trk-icon-btn';
        delBtn.textContent = '\u00d7';
        delBtn.title = 'Remove track';
        delBtn.onclick = event => {
          event.stopPropagation();
          state.trackSpecs = specs.filter(t => t.id !== track.id);
          if (state.selectedTrackId === track.id) state.selectedTrackId = '';
          commitTracks();
        };

        row.append(handle, name, badge, visBtn, delBtn);
        list.append(row);
      });
      activeSec.append(list);
    }

    const selected = specs.find(t => t.id === state.selectedTrackId);
    if (selected) activeSec.append(buildTrackInspector(selected));
    wrap.append(activeSec);

    const availSec = document.createElement('div');
    availSec.className = 'trk-sec';
    const availHead = document.createElement('div');
    availHead.className = 'trk-sec-head';
    const availTitle = document.createElement('span');
    availTitle.textContent = 'Add columns';
    availHead.append(availTitle);

    const inactiveBinary = state.project.metadata.columns.filter(
      c => !usedCols.has(c) && state.trackStats.get(c)?.isBinary
    );
    if (inactiveBinary.length >= 2) {
      const addBinMat = document.createElement('button');
      addBinMat.type = 'button';
      addBinMat.className = 'trk-mini-btn';
      addBinMat.textContent = `+ Binary matrix (${inactiveBinary.length})`;
      addBinMat.onclick = () => {
        const mat = createMatrixTrack(inactiveBinary, {
          id: `mat:binary_${Date.now()}`,
          label: `Binary (${inactiveBinary.length})`,
          mode: 'binary'
        });
        specs.push(mat);
        state.selectedTrackId = mat.id;
        checkedColumns.clear();
        commitTracks();
      };
      availHead.append(addBinMat);
    }
    availSec.append(availHead);

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.className = 'trk-add-search';
    filterInput.placeholder = 'Filter columns...';
    filterInput.value = state.trackFilter;

    const batchBar = document.createElement('div');
    batchBar.className = 'trk-add-bar';
    batchBar.hidden = checkedColumns.size < 2;

    const availList = document.createElement('div');
    availList.className = 'trk-add-list';

    const updateBatchBar = () => {
      const cols = [...checkedColumns].filter(c => !usedCols.has(c));
      if (cols.length < 2) {
        batchBar.hidden = true;
        return;
      }
      batchBar.hidden = false;
      const allNumeric = cols.every(c => state.trackStats.get(c)?.isNumeric);
      const allBinary = cols.every(c => state.trackStats.get(c)?.isBinary);
      const label = document.createElement('span');
      label.textContent = `${cols.length} selected`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'trk-mini-btn';
      btn.textContent = 'Add as Matrix';
      btn.onclick = () => {
        const mode = allBinary ? 'binary' : (allNumeric ? 'continuous' : 'binary');
        const mat = createMatrixTrack(cols, {
          id: `mat:group_${Date.now()}`,
          label: `${mode === 'binary' ? 'Binary' : 'Heatmap'} (${cols.length})`,
          mode
        });
        specs.push(mat);
        state.selectedTrackId = mat.id;
        checkedColumns.clear();
        commitTracks();
      };
      batchBar.replaceChildren(label, btn);
    };

    const fillAvailable = () => {
      const q = state.trackFilter.trim().toLowerCase();
      const remaining = state.project.metadata.columns.filter(
        c => !usedCols.has(c) && (!q || c.toLowerCase().includes(q))
      );
      if (!remaining.length) {
        const msg = document.createElement('p');
        msg.className = 'muted';
        msg.textContent = q ? 'No matching columns.' : 'All columns are active.';
        availList.replaceChildren(msg);
        return;
      }
      availList.replaceChildren(...remaining.map(col => {
        const item = document.createElement('div');
        item.className = 'trk-add-item';
        const lbl = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checkedColumns.has(col);
        cb.onchange = () => {
          if (cb.checked) checkedColumns.add(col);
          else checkedColumns.delete(col);
          updateBatchBar();
        };
        const txt = document.createElement('span');
        txt.className = 'trk-name';
        txt.textContent = col;
        lbl.append(cb, txt);

        const mode = state.trackModes.get(col) ?? 'categorical';
        const badge = document.createElement('span');
        badge.className = 'trk-badge';
        badge.textContent = MODE_LABELS[mode] ?? mode;

        item.append(lbl, badge);

        if (detectDelimitedColumn(state.project.metadata.byTip, col)) {
          const splitBtn = document.createElement('button');
          splitBtn.type = 'button';
          splitBtn.className = 'trk-mini-btn';
          splitBtn.textContent = 'Split';
          splitBtn.title = `Split delimited values in ${col} into a Binary Matrix`;
          splitBtn.onclick = () => {
            const { columns } = splitDelimitedColumn(state.project.metadata.byTip, col, { maxColumns: 30 });
            if (!columns.length) return;
            for (const c of columns) {
              if (!state.project.metadata.columns.includes(c)) state.project.metadata.columns.push(c);
              const vals = [];
              for (const row of state.project.metadata.byTip.values()) vals.push(row[c]);
              state.trackStats.set(c, analyzeColumn(vals));
              state.trackModes.set(c, 'binary');
            }
            const mat = createMatrixTrack(columns, {
              id: `mat:${col}_${Date.now()}`,
              label: col,
              mode: 'binary'
            });
            specs.push(mat);
            state.selectedTrackId = mat.id;
            commitTracks();
          };
          item.append(splitBtn);
        }

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'trk-icon-btn';
        addBtn.textContent = '+';
        addBtn.title = `Add ${col}`;
        addBtn.onclick = () => {
          const trk = createColumnTrack(col, {
            id: `col:${col}_${Date.now()}`,
            mode,
            style: { ramp: state.trackRamp }
          });
          specs.push(trk);
          state.selectedTrackId = trk.id;
          checkedColumns.delete(col);
          commitTracks();
        };

        item.append(addBtn);
        return item;
      }));
    };

    filterInput.oninput = () => {
      state.trackFilter = filterInput.value;
      fillAvailable();
    };
    updateBatchBar();
    fillAvailable();
    availSec.append(filterInput, batchBar, availList);
    wrap.append(availSec);

    dom.trackList.replaceChildren(wrap);
  }

  function renderHighlightsList() {
    if (!dom.highlightList) return;
    if (!state.cladeHighlights.size) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No clade highlights. Click an internal branch to add one.';
      dom.highlightList.replaceChildren(empty);
      renderLegend();
      return;
    }
    const byKey = new Map(state.resolvedHighlights.map(h => [h.key, h]));
    const rows = [];
    for (const [key, item] of state.cladeHighlights) {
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
        state.cladeHighlights.delete(key);
        state.resolvedHighlights = resolveHighlights(activeLayout(), state.cladeHighlights);
        renderHighlightsList();
        schedule();
      };
      row.append(left, del);
      rows.push(row);
    }
    dom.highlightList.replaceChildren(...rows);
    renderLegend();
  }

  function renderLegend() {
    state.pinColorMap = state.pinnedVariants.length ? assignColors(state.pinnedVariants) : null;
    const sections = [];

    if (state.pinnedVariants.length) {
      const sec = makeLegendSection('Pinned values', String(state.pinnedVariants.length));
      const wrap = document.createElement('div');
      wrap.className = 'legend-cats';
      for (const v of state.pinnedVariants) {
        const row = document.createElement('div');
        row.className = 'legend-item';
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = state.pinColorMap.get(v);
        const label = document.createElement('span');
        label.textContent = v;
        row.append(sw, label);
        wrap.append(row);
      }
      sec.append(wrap);
      sections.push(sec);
    }

    if (state.cladeHighlights.size) {
      const sec = makeLegendSection('Clade highlights', String(state.cladeHighlights.size));
      const wrap = document.createElement('div');
      wrap.className = 'legend-cats';
      const byKey = new Map(state.resolvedHighlights.map(h => [h.key, h]));
      for (const [key, item] of state.cladeHighlights) {
        const resolved = byKey.get(key);
        const row = document.createElement('div');
        row.className = 'legend-item';
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = item.color;
        const label = document.createElement('span');
        label.textContent = item.label || 'Clade';
        row.append(sw, label);
        if (resolved) {
          const cnt = document.createElement('span');
          cnt.className = 'legend-count';
          cnt.textContent = `(${resolved.maxY - resolved.minY + 1})`;
          row.append(cnt);
        }
        wrap.append(row);
      }
      sec.append(wrap);
      sections.push(sec);
    }

    for (const track of effectiveTrackSpecs()) {
      if (track.visible === false) continue;
      const modeLabel = MODE_LABELS[track.mode] ?? track.mode;
      const scaleTag = (track.mode === 'continuous' || track.mode === 'bar') && track.style.scale === 'log10'
        ? ' · Log10'
        : '';
      const tag = track.kind === 'matrix'
        ? `Matrix · ${track.columns.length}`
        : `${modeLabel}${scaleTag}`;
      const sec = makeLegendSection(track.label, tag);

      if (track.mode === 'continuous' || track.mode === 'bar') {
        const col = track.kind === 'matrix' ? track.columns[0] : track.column;
        const stats = state.trackStats.get(col);
        const minVal = stats ? (track.mode === 'bar' && stats.min >= 0 ? 0 : stats.min) : 0;
        const maxVal = stats ? stats.max : 1;
        const midVal = (minVal + maxVal) / 2;
        const bar = document.createElement('div');
        bar.className = 'legend-ramp-bar';
        bar.style.background = `linear-gradient(90deg, ${rampHexStops(track.style.ramp).join(',')})`;
        const ticks = document.createElement('div');
        ticks.className = 'legend-ramp-ticks';
        for (const v of [minVal, midVal, maxVal]) {
          const sp = document.createElement('span');
          sp.textContent = formatNumber(v);
          ticks.append(sp);
        }
        sec.append(bar, ticks);
      } else if (track.mode === 'binary') {
        const cols = track.kind === 'matrix' ? track.columns : [track.column];
        const binRow = document.createElement('div');
        binRow.className = 'legend-bin-row';
        for (const [labelText, bg, target] of [
          ['Present', track.style.presentColor, true],
          ['Absent', track.style.absentColor ?? BINARY_ABSENT_COLOR, false]
        ]) {
          const key = `${track.id}:bin:${target}`;
          const row = document.createElement('div');
          row.className = `legend-item clickable${activeLegendKey === key ? ' active-filter' : ''}`;
          row.title = 'Click to highlight matching tips on tree';
          row.onclick = () => toggleLegendHighlight(key, `${track.label}: ${labelText}`, r => cols.some(c => parseBinary(r?.[c]) === target));
          const sw = document.createElement('span');
          sw.className = 'swatch';
          sw.style.background = bg;
          const label = document.createElement('span');
          label.textContent = labelText;
          row.append(sw, label);
          binRow.append(row);
        }
        const missRow = document.createElement('div');
        missRow.className = 'legend-item';
        const missSw = document.createElement('span');
        missSw.className = 'swatch';
        missSw.style.background = MISSING_COLOR;
        const missLbl = document.createElement('span');
        missLbl.textContent = 'Missing';
        missRow.append(missSw, missLbl);
        binRow.append(missRow);
        sec.append(binRow);
      } else if (track.kind === 'column') {
        const colorMap = state.trackColors.get(track.column) ?? new Map();
        const valCounts = state.project?.metadata.valuesByColumn.get(track.column);
        const isExpanded = expandedLegend.has(track.id);
        const limit = isExpanded ? colorMap.size : (track.style.maxCategories ?? 8);
        const wrap = document.createElement('div');
        wrap.className = 'legend-cats';
        let count = 0;
        for (const [val] of colorMap) {
          if (count >= limit) break;
          const key = `${track.id}:cat:${val}`;
          const currentColor = track.style.customColors?.[val]
            ?? resolveCategoryColor(track.column, val, state.trackColors, state.customColors, MISSING_COLOR);
          const row = document.createElement('div');
          row.className = `legend-item clickable${activeLegendKey === key ? ' active-filter' : ''}`;
          row.title = 'Click to highlight matching tips on tree';
          row.onclick = () => toggleLegendHighlight(key, `${track.label}: ${val}`, r => String(r?.[track.column] ?? '').trim() === val);
          const sw = document.createElement('span');
          sw.className = 'swatch';
          sw.style.background = currentColor;
          const label = document.createElement('span');
          label.textContent = val;
          row.append(sw, label);
          const n = valCounts?.get(val)?.length;
          if (n) {
            const cnt = document.createElement('span');
            cnt.className = 'legend-count';
            cnt.textContent = `(${n})`;
            row.append(cnt);
          }
          wrap.append(row);
          count += 1;
        }
        sec.append(wrap);
        if (colorMap.size > (track.style.maxCategories ?? 8)) {
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'legend-more-btn';
          toggle.textContent = isExpanded
            ? 'Show less'
            : `+ ${colorMap.size - (track.style.maxCategories ?? 8)} more`;
          toggle.onclick = () => {
            if (isExpanded) expandedLegend.delete(track.id);
            else expandedLegend.add(track.id);
            renderLegend();
          };
          sec.append(toggle);
        }
      }
      sections.push(sec);
    }

    if (!sections.length) {
      const empty = document.createElement('span');
      empty.className = 'muted';
      empty.textContent = 'No active tracks or pins.';
      sections.push(empty);
    }
    dom.legendList.replaceChildren(...sections);
    dom.clearPinsButton.disabled = !state.pinnedVariants.length;
  }

  function updateStatusReport() {
    if (!state.project) return;
    const { layout, annotations, hasMetadata, variantColumn } = state.project;
    const totalTips = state.project.fullLayout?.tips.length ?? layout.tips.length;
    const matchedTips = totalTips - annotations.unmatched.length;
    const collapsedNote = state.collapsedKeys.size ? ` · ${state.collapsedKeys.size} collapsed` : '';
    const focusNote = isFocused() ? ` · focused (of ${state.project.fullLayout.tips.length})` : '';
    const variantNote = variantColumn ? ` · ${annotations.variants.size} values (${variantColumn})` : '';
    el('report').textContent = hasMetadata
      ? `${layout.tips.length} tips · ${layout.mode}${focusNote}${collapsedNote} · ${matchedTips}/${totalTips} matched${variantNote} · ${annotations.unmatched.length} unmatched`
      : `${layout.tips.length} tips · ${layout.mode}${focusNote}${collapsedNote} · no metadata`;
  }

  return { renderLabelOptions, renderAudit, renderTracks, renderHighlightsList, renderLegend, updateStatusReport };
}
