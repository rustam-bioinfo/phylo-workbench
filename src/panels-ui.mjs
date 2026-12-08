import { resolveHighlights } from './clade-view.mjs';
import { assignColors, rampHexStops, MISSING_COLOR, BINARY_ABSENT_COLOR } from './palette.mjs';
import { LABEL_ID, LABEL_ID_VARIANT, LABEL_NONE, labelModeForColumn, normalizeLabelMode } from './labels.mjs';
import { resolveCategoryColor } from './annotations-ui.mjs';
import { el, dom, state, formatNumber, activeLayout, isFocused, binaryPresentColor } from './viewer-state.mjs';

const MODE_OPTIONS = [
  ['categorical', 'Strip'],
  ['binary', 'Binary'],
  ['continuous', 'Heatmap'],
  ['bar', 'Bar'],
  ['text', 'Text']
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

  function renderTracks() {
    if (!state.project || !state.project.metadata.columns.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No metadata loaded. Drop a TSV/CSV or open project to attach metadata.';
      dom.trackList.replaceChildren(empty);
      return;
    }
    const nodes = [];
    const hasRamp = state.activeTracks.some(col => {
      const m = state.trackModes.get(col);
      return m === 'continuous' || m === 'bar';
    });
    if (hasRamp) {
      const rampField = document.createElement('label');
      rampField.className = 'field';
      rampField.textContent = 'Continuous ramp';
      const sel = document.createElement('select');
      for (const [val, label] of [['viridis', 'Viridis'], ['blues', 'Blues'], ['magma', 'Magma']]) {
        sel.append(new Option(label, val));
      }
      sel.value = state.trackRamp;
      sel.onchange = () => {
        state.trackRamp = sel.value;
        rebuildTrackCache();
        renderLegend();
        schedule();
      };
      rampField.append(sel);
      nodes.push(rampField);
    }
    for (const col of state.project.metadata.columns) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;';
      const label = document.createElement('label');
      label.className = 'track-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = state.activeTracks.includes(col);
      cb.onchange = () => {
        if (cb.checked) {
          if (!state.activeTracks.includes(col)) state.activeTracks.push(col);
        } else {
          state.activeTracks = state.activeTracks.filter(c => c !== col);
        }
        rebuildTrackCache();
        renderTracks();
        renderLegend();
        schedule();
      };
      label.append(cb, col);
      row.append(label);
      const stats = state.trackStats.get(col);
      const modeSel = document.createElement('select');
      modeSel.title = 'Track encoding';
      modeSel.style.cssText = 'padding:1px 4px;font-size:11px;max-width:78px;';
      for (const [val, text] of MODE_OPTIONS) {
        if ((val === 'continuous' || val === 'bar') && !stats?.isNumeric) continue;
        modeSel.append(new Option(text, val));
      }
      const currentMode = state.trackModes.get(col) ?? 'categorical';
      modeSel.value = currentMode;
      modeSel.onchange = () => {
        state.trackModes.set(col, modeSel.value);
        rebuildTrackCache();
        renderTracks();
        renderLegend();
        schedule();
      };
      row.append(modeSel);
      nodes.push(row);
    }
    dom.trackList.replaceChildren(...nodes);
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
      head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:4px;font-weight:600;';
      const title = document.createElement('span');
      title.textContent = col;
      head.append(title);
      if (state.customColors.get(col)?.size) {
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.textContent = 'Reset';
        reset.style.cssText = 'padding:0 5px;font-size:10px;font-weight:400;';
        reset.onclick = () => {
          state.customColors.delete(col);
          rebuildTrackCache();
          renderLegend();
          schedule();
        };
        head.append(reset);
      }
      nodes.push(head);
      if (mode === 'continuous' || mode === 'bar') {
        const stats = state.trackStats.get(col);
        const bar = document.createElement('div');
        bar.style.cssText = `height:10px;border-radius:2px;border:1px solid rgba(0,0,0,0.12);background:linear-gradient(90deg, ${rampHexStops(state.trackRamp).join(',')});`;
        const ticks = document.createElement('div');
        ticks.style.cssText = 'display:flex;justify-content:space-between;font-size:11px;color:#52677d;';
        const minSpan = document.createElement('span');
        minSpan.textContent = formatNumber(mode === 'bar' && stats.min >= 0 ? 0 : stats.min);
        const maxSpan = document.createElement('span');
        maxSpan.textContent = formatNumber(stats.max);
        ticks.append(minSpan, maxSpan);
        nodes.push(bar, ticks);
      } else if (mode === 'binary') {
        const presentRow = document.createElement('div');
        presentRow.className = 'legend-item';
        const picker = document.createElement('input');
        picker.type = 'color';
        picker.value = binaryPresentColor(col);
        picker.title = `Change present color for ${col}`;
        picker.style.cssText = 'width:15px;height:15px;padding:0;border:0;background:transparent;cursor:pointer;flex:none;';
        picker.onchange = () => {
          let map = state.customColors.get(col);
          if (!map) { map = new Map(); state.customColors.set(col, map); }
          map.set('present', picker.value.toLowerCase());
          rebuildTrackCache();
          renderLegend();
          schedule();
        };
        const pLabel = document.createElement('span');
        pLabel.textContent = 'Present';
        presentRow.append(picker, pLabel);
        const absentRow = document.createElement('div');
        absentRow.className = 'legend-item';
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = BINARY_ABSENT_COLOR;
        const aLabel = document.createElement('span');
        aLabel.textContent = 'Absent';
        absentRow.append(sw, aLabel);
        nodes.push(presentRow, absentRow);
      } else {
        const colorMap = state.trackColors.get(col) ?? new Map();
        let count = 0;
        for (const [val] of colorMap) {
          if (count >= 10) break;
          const currentColor = resolveCategoryColor(col, val, state.trackColors, state.customColors, MISSING_COLOR);
          const row = document.createElement('div');
          row.className = 'legend-item';
          const picker = document.createElement('input');
          picker.type = 'color';
          picker.value = currentColor;
          picker.title = `Change color for ${val}`;
          picker.style.cssText = 'width:15px;height:15px;padding:0;border:0;background:transparent;cursor:pointer;flex:none;';
          picker.onchange = () => {
            let map = state.customColors.get(col);
            if (!map) { map = new Map(); state.customColors.set(col, map); }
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
