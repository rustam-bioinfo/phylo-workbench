import { resolveHighlights } from './clade-view.mjs';
import { assignColors, rampHexStops, MISSING_COLOR, BINARY_ABSENT_COLOR } from './palette.mjs';
import { LABEL_ID, LABEL_ID_VARIANT, LABEL_NONE, labelModeForColumn, normalizeLabelMode } from './labels.mjs';
import { resolveCategoryColor } from './annotations-ui.mjs';
import {
  el, dom, state, formatNumber, activeLayout, isFocused,
  binaryPresentColor, rampForTrack, widthForTrack
} from './viewer-state.mjs';

const MODE_OPTIONS = [
  ['categorical', 'Strip'],
  ['binary', 'Binary'],
  ['continuous', 'Heatmap'],
  ['bar', 'Bar'],
  ['text', 'Text']
];

const RAMP_OPTIONS = [
  ['viridis', 'Viridis'],
  ['blues', 'Blues'],
  ['magma', 'Magma']
];

export function createPanelsUI(deps) {
  const { rebuildTrackCache, schedule, inspect } = deps;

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

  function buildTrackSettingsDrawer(col, mode) {
    const drawer = document.createElement('div');
    drawer.style.cssText = 'display:flex;flex-direction:column;gap:8px;padding:8px;background:#f8fafc;border-top:1px solid #d2dce6;';

    const widthRow = document.createElement('label');
    widthRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;';
    const widthVal = widthForTrack(col, mode);
    const widthLabel = document.createElement('span');
    widthLabel.textContent = `Width: ${widthVal}px`;
    const widthInput = document.createElement('input');
    widthInput.type = 'range';
    widthInput.min = '6';
    widthInput.max = '120';
    widthInput.step = '2';
    widthInput.value = String(widthVal);
    widthInput.style.cssText = 'flex:1;margin:0;';
    widthInput.oninput = () => {
      state.trackWidths.set(col, Number(widthInput.value));
      widthLabel.textContent = `Width: ${widthInput.value}px`;
      rebuildTrackCache();
      schedule();
    };
    widthRow.append(widthLabel, widthInput);
    drawer.append(widthRow);

    if (mode === 'continuous' || mode === 'bar') {
      const rampRow = document.createElement('label');
      rampRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;';
      rampRow.textContent = 'Color ramp';
      const sel = document.createElement('select');
      sel.style.cssText = 'padding:2px 4px;font-size:11px;';
      for (const [val, label] of RAMP_OPTIONS) sel.append(new Option(label, val));
      sel.value = rampForTrack(col);
      sel.onchange = () => {
        state.trackRamps.set(col, sel.value);
        rebuildTrackCache();
        renderLegend();
        schedule();
      };
      rampRow.append(sel);
      drawer.append(rampRow);
    } else if (mode === 'binary') {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;';
      const left = document.createElement('label');
      left.style.cssText = 'display:flex;align-items:center;gap:6px;';
      const picker = document.createElement('input');
      picker.type = 'color';
      picker.value = binaryPresentColor(col);
      picker.style.cssText = 'width:18px;height:18px;padding:0;border:0;background:transparent;cursor:pointer;';
      picker.onchange = () => {
        let map = state.customColors.get(col);
        if (!map) { map = new Map(); state.customColors.set(col, map); }
        map.set('present', picker.value.toLowerCase());
        rebuildTrackCache();
        renderLegend();
        schedule();
      };
      left.append(picker, 'Present color');
      row.append(left);
      if (state.customColors.get(col)?.has('present')) {
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.textContent = 'Reset';
        reset.style.cssText = 'padding:1px 6px;font-size:10px;';
        reset.onclick = () => {
          state.customColors.delete(col);
          rebuildTrackCache();
          renderTracks();
          renderLegend();
          schedule();
        };
        row.append(reset);
      }
      drawer.append(row);
    } else {
      const colorMap = state.trackColors.get(col) ?? new Map();
      const colorHead = document.createElement('div');
      colorHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#52677d;';
      const cTitle = document.createElement('span');
      cTitle.textContent = 'Category colors';
      colorHead.append(cTitle);
      if (state.customColors.get(col)?.size) {
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.textContent = 'Reset colors';
        reset.style.cssText = 'padding:1px 6px;font-size:10px;';
        reset.onclick = () => {
          state.customColors.delete(col);
          rebuildTrackCache();
          renderTracks();
          renderLegend();
          schedule();
        };
        colorHead.append(reset);
      }
      drawer.append(colorHead);
      const grid = document.createElement('div');
      grid.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:140px;overflow:auto;';
      let count = 0;
      for (const [val] of colorMap) {
        if (count >= 10) break;
        const currentColor = resolveCategoryColor(col, val, state.trackColors, state.customColors, MISSING_COLOR);
        const item = document.createElement('label');
        item.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:11px;';
        const picker = document.createElement('input');
        picker.type = 'color';
        picker.value = currentColor;
        picker.style.cssText = 'width:15px;height:15px;padding:0;border:0;background:transparent;cursor:pointer;flex:none;';
        picker.onchange = () => {
          let map = state.customColors.get(col);
          if (!map) { map = new Map(); state.customColors.set(col, map); }
          map.set(val, picker.value.toLowerCase());
          rebuildTrackCache();
          renderLegend();
          schedule();
        };
        const txt = document.createElement('span');
        txt.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        txt.textContent = val;
        item.append(picker, txt);
        grid.append(item);
        count += 1;
      }
      drawer.append(grid);
    }

    return drawer;
  }

  function renderTracks() {
    if (!state.project || !state.project.metadata.columns.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No metadata loaded. Drop a TSV/CSV or open project to attach metadata.';
      dom.trackList.replaceChildren(empty);
      return;
    }

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:12px;';

    // Section 1: Active tracks (ordered)
    const activeSec = document.createElement('div');
    activeSec.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
    const activeHead = document.createElement('div');
    activeHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:600;color:#52677d;text-transform:uppercase;letter-spacing:0.04em;';
    const activeTitle = document.createElement('span');
    activeTitle.textContent = `Active (${state.activeTracks.length})`;
    activeHead.append(activeTitle);
    if (state.activeTracks.length) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.textContent = 'Clear all';
      clearBtn.style.cssText = 'padding:1px 6px;font-size:10px;text-transform:none;letter-spacing:0;';
      clearBtn.onclick = () => {
        state.activeTracks = [];
        state.expandedTrack = '';
        rebuildTrackCache();
        renderTracks();
        renderLegend();
        schedule();
      };
      activeHead.append(clearBtn);
    }
    activeSec.append(activeHead);

    if (!state.activeTracks.length) {
      const none = document.createElement('p');
      none.className = 'muted';
      none.textContent = 'No active tracks. Add columns below.';
      activeSec.append(none);
    } else {
      state.activeTracks.forEach((col, idx) => {
        const mode = state.trackModes.get(col) ?? 'categorical';
        const stats = state.trackStats.get(col);
        const card = document.createElement('div');
        card.style.cssText = 'background:#ffffff;border:1px solid #d2dce6;border-radius:6px;overflow:hidden;';

        const top = document.createElement('div');
        top.style.cssText = 'display:flex;align-items:center;gap:4px;padding:5px 6px;';
        const name = document.createElement('span');
        name.textContent = col;
        name.title = col;
        name.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:500;';

        const modeSel = document.createElement('select');
        modeSel.title = 'Track encoding';
        modeSel.style.cssText = 'padding:1px 3px;font-size:11px;max-width:74px;';
        for (const [val, text] of MODE_OPTIONS) {
          if ((val === 'continuous' || val === 'bar') && !stats?.isNumeric) continue;
          modeSel.append(new Option(text, val));
        }
        modeSel.value = mode;
        modeSel.onchange = () => {
          state.trackModes.set(col, modeSel.value);
          state.trackWidths.delete(col);
          rebuildTrackCache();
          renderTracks();
          renderLegend();
          schedule();
        };

        const up = document.createElement('button');
        up.type = 'button';
        up.textContent = '\u2191';
        up.title = 'Move up (left / inner)';
        up.disabled = idx === 0;
        up.style.cssText = 'padding:1px 4px;font-size:11px;';
        up.onclick = () => {
          [state.activeTracks[idx - 1], state.activeTracks[idx]] = [state.activeTracks[idx], state.activeTracks[idx - 1]];
          rebuildTrackCache();
          renderTracks();
          renderLegend();
          schedule();
        };

        const down = document.createElement('button');
        down.type = 'button';
        down.textContent = '\u2193';
        down.title = 'Move down (right / outer)';
        down.disabled = idx === state.activeTracks.length - 1;
        down.style.cssText = 'padding:1px 4px;font-size:11px;';
        down.onclick = () => {
          [state.activeTracks[idx + 1], state.activeTracks[idx]] = [state.activeTracks[idx], state.activeTracks[idx + 1]];
          rebuildTrackCache();
          renderTracks();
          renderLegend();
          schedule();
        };

        const edit = document.createElement('button');
        edit.type = 'button';
        const isOpen = state.expandedTrack === col;
        edit.textContent = isOpen ? 'Done' : 'Edit';
        edit.style.cssText = 'padding:1px 5px;font-size:10px;';
        edit.onclick = () => {
          state.expandedTrack = isOpen ? '' : col;
          renderTracks();
        };

        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '\u00d7';
        del.title = 'Remove track';
        del.style.cssText = 'padding:1px 5px;font-size:11px;';
        del.onclick = () => {
          state.activeTracks = state.activeTracks.filter(c => c !== col);
          if (state.expandedTrack === col) state.expandedTrack = '';
          rebuildTrackCache();
          renderTracks();
          renderLegend();
          schedule();
        };

        top.append(name, modeSel, up, down, edit, del);
        card.append(top);
        if (isOpen) card.append(buildTrackSettingsDrawer(col, mode));
        activeSec.append(card);
      });
    }
    wrap.append(activeSec);

    // Section 2: Add columns (searchable)
    const availSec = document.createElement('div');
    availSec.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px solid #d2dce6;';
    const availHead = document.createElement('div');
    availHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:600;color:#52677d;text-transform:uppercase;letter-spacing:0.04em;';
    const availTitle = document.createElement('span');
    availTitle.textContent = 'Add columns';
    availHead.append(availTitle);

    const inactiveBinary = state.project.metadata.columns.filter(
      c => !state.activeTracks.includes(c) && state.trackStats.get(c)?.isBinary
    );
    if (inactiveBinary.length) {
      const addBin = document.createElement('button');
      addBin.type = 'button';
      addBin.textContent = `+ Binary (${inactiveBinary.length})`;
      addBin.style.cssText = 'padding:1px 6px;font-size:10px;text-transform:none;letter-spacing:0;';
      addBin.onclick = () => {
        for (const c of inactiveBinary) {
          if (!state.activeTracks.includes(c)) state.activeTracks.push(c);
        }
        rebuildTrackCache();
        renderTracks();
        renderLegend();
        schedule();
      };
      availHead.append(addBin);
    }
    availSec.append(availHead);

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.placeholder = 'Filter columns...';
    filterInput.value = state.trackFilter;
    filterInput.style.cssText = 'width:100%;padding:4px 6px;border:1px solid #aebed0;border-radius:6px;background:#ffffff;font-size:12px;';
    const availList = document.createElement('div');
    availList.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:220px;overflow:auto;';

    const fillAvailable = () => {
      const q = state.trackFilter.trim().toLowerCase();
      const remaining = state.project.metadata.columns.filter(
        c => !state.activeTracks.includes(c) && (!q || c.toLowerCase().includes(q))
      );
      if (!remaining.length) {
        const msg = document.createElement('p');
        msg.className = 'muted';
        msg.textContent = q ? 'No matching columns.' : 'All columns are active.';
        availList.replaceChildren(msg);
        return;
      }
      availList.replaceChildren(...remaining.map(col => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px;font-size:12px;text-align:left;';
        const left = document.createElement('span');
        left.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        left.textContent = `+ ${col}`;
        const badge = document.createElement('span');
        badge.style.cssText = 'font-size:10px;color:#52677d;flex:none;';
        badge.textContent = state.trackModes.get(col) ?? 'categorical';
        btn.append(left, badge);
        btn.onclick = () => {
          state.activeTracks.push(col);
          rebuildTrackCache();
          renderTracks();
          renderLegend();
          schedule();
        };
        return btn;
      }));
    };

    filterInput.oninput = () => {
      state.trackFilter = filterInput.value;
      fillAvailable();
    };
    fillAvailable();
    availSec.append(filterInput, availList);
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
  }

  function renderLegend() {
    state.pinColorMap = state.pinnedVariants.length ? assignColors(state.pinnedVariants) : null;
    const nodes = [];
    if (state.pinnedVariants.length) {
      const title = document.createElement('div');
      title.textContent = 'Pinned variants';
      title.style.fontWeight = '600';
      nodes.push(title);
      for (const v of state.pinnedVariants) {
        const row = document.createElement('div');
        row.className = 'legend-item';
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = state.pinColorMap.get(v);
        const label = document.createElement('span');
        label.textContent = v;
        row.append(sw, label);
        nodes.push(row);
      }
    }
    for (const col of state.activeTracks) {
      const mode = state.trackModes.get(col) ?? 'categorical';
      const head = document.createElement('div');
      head.style.cssText = 'margin-top:4px;font-weight:600;';
      head.textContent = col;
      nodes.push(head);
      if (mode === 'continuous' || mode === 'bar') {
        const stats = state.trackStats.get(col);
        const bar = document.createElement('div');
        bar.style.cssText = `height:10px;border-radius:2px;border:1px solid rgba(0,0,0,0.12);background:linear-gradient(90deg, ${rampHexStops(rampForTrack(col)).join(',')});`;
        const ticks = document.createElement('div');
        ticks.style.cssText = 'display:flex;justify-content:space-between;font-size:11px;color:#52677d;';
        const minSpan = document.createElement('span');
        minSpan.textContent = formatNumber(mode === 'bar' && stats.min >= 0 ? 0 : stats.min);
        const maxSpan = document.createElement('span');
        maxSpan.textContent = formatNumber(stats.max);
        ticks.append(minSpan, maxSpan);
        nodes.push(bar, ticks);
      } else if (mode === 'binary') {
        for (const [labelText, bg] of [['Present', binaryPresentColor(col)], ['Absent', BINARY_ABSENT_COLOR]]) {
          const row = document.createElement('div');
          row.className = 'legend-item';
          const sw = document.createElement('span');
          sw.className = 'swatch';
          sw.style.background = bg;
          const label = document.createElement('span');
          label.textContent = labelText;
          row.append(sw, label);
          nodes.push(row);
        }
      } else {
        const colorMap = state.trackColors.get(col) ?? new Map();
        let count = 0;
        for (const [val] of colorMap) {
          if (count >= 10) break;
          const currentColor = resolveCategoryColor(col, val, state.trackColors, state.customColors, MISSING_COLOR);
          const row = document.createElement('div');
          row.className = 'legend-item';
          const sw = document.createElement('span');
          sw.className = 'swatch';
          sw.style.background = currentColor;
          const label = document.createElement('span');
          label.textContent = val;
          row.append(sw, label);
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
    dom.legendList.replaceChildren(...nodes);
    dom.clearPinsButton.disabled = !state.pinnedVariants.length;
  }

  function updateStatusReport() {
    if (!state.project) return;
    const { layout, annotations, hasMetadata, variantColumn } = state.project;
    const totalTips = state.project.fullLayout?.tips.length ?? layout.tips.length;
    const matchedTips = totalTips - annotations.unmatched.length;
    const collapsedNote = state.collapsedKeys.size ? ` · ${state.collapsedKeys.size} collapsed` : '';
    const focusNote = isFocused() ? ` · focused (of ${state.project.fullLayout.tips.length})` : '';
    const variantNote = variantColumn ? ` · ${annotations.variants.size} variants` : '';
    el('report').textContent = hasMetadata
      ? `${layout.tips.length} tips · ${layout.mode}${focusNote}${collapsedNote} · ${matchedTips}/${totalTips} matched${variantNote} · ${annotations.unmatched.length} unmatched`
      : `${layout.tips.length} tips · ${layout.mode}${focusNote}${collapsedNote} · no metadata`;
  }

  return { renderLabelOptions, renderAudit, renderTracks, renderHighlightsList, renderLegend, updateStatusReport };
}
