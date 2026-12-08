import { cladeKey, resolveHighlights } from './clade-view.mjs';
import { hitRect, hitPolar, hitUnrooted } from './hit-test.mjs';
import { cladeTipIds, cladeTsv, cladeNewick } from './export.mjs';
import { tooltipLines, ringIndexAt } from './labels.mjs';
import {
  dom, state, polar, unrooted, formatNumber, activeLayout, isFocused
} from './viewer-state.mjs';

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function actionButton(text, onclick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  button.onclick = () => onclick(button);
  return button;
}

export function createInspectorUI(deps) {
  const {
    circularFrame, unrootedFrame, rectFrame, clearSelection,
    rebuildViewLayout, updateStatusReport, setFocus,
    renderHighlightsList, rerootHere, toggleDock, setTab, schedule
  } = deps;

  function hitAt(x, y) {
    if (!state.project) return null;
    if (polar()) {
      const f = circularFrame(dom.scroll.clientWidth, dom.scroll.clientHeight);
      return hitPolar(f.geom, { cx: f.cx, cy: f.cy, radius: f.radius, ring: f.ring, outer: f.outerRing + 10 }, x, y);
    }
    if (unrooted()) {
      const f = unrootedFrame(dom.scroll.clientWidth, dom.scroll.clientHeight);
      return hitUnrooted(f.geom, { cx: f.cx, cy: f.cy, scale: f.scale }, x, y);
    }
    return hitRect(activeLayout(), rectFrame(dom.scroll.clientWidth), x, y);
  }

  function cladeInfo(source) {
    let info = state.cladeInfoCache.get(source);
    if (info) return info;
    const ids = cladeTipIds(source);
    const counts = new Map();
    for (const id of ids) {
      const v = state.variantsByTip.get(id);
      if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([v, n]) => `${v} (${n})`);
    info = { count: ids.length, top };
    state.cladeInfoCache.set(source, info);
    return info;
  }

  function hideTooltip() {
    state.hoverKey = null;
    dom.tooltipEl.hidden = true;
    dom.scroll.style.cursor = '';
  }

  function tooltipContent(hit, ringIndex) {
    const point = hit.point;
    const source = point.source ?? point;
    if (!source.children.length && !point.collapsedKey) {
      const id = source.node.name;
      const content = tooltipLines({
        id,
        row: state.project.metadata.byTip.get(id),
        columns: state.activeTracks,
        variant: state.variantsByTip.get(id) ?? '',
        variantColumn: state.project.variantColumn,
        hasMetadata: state.project.hasMetadata
      });
      if (ringIndex >= 0) {
        const marked = state.activeTracks[ringIndex];
        content.lines = content.lines.map(([k, v]) => (k === marked ? [`\u25b8 ${k}`, v] : [k, v]));
      }
      return content;
    }
    const info = cladeInfo(source);
    const lines = [];
    if (source.node.name) lines.push(['Label', source.node.name]);
    if (state.project.hasMetadata && state.project.variantColumn && info.top.length) {
      lines.push([state.project.variantColumn, info.top.join(', ')]);
    }
    return { title: `${point.collapsedKey ? 'Collapsed clade' : 'Clade'} \u00b7 ${info.count} tips`, lines };
  }

  function showTooltip(content) {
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
    dom.tooltipEl.replaceChildren(title, ...rows);
    dom.tooltipEl.hidden = false;
  }

  function placeTooltip(x, y) {
    const vw = dom.scroll.clientWidth, vh = dom.scroll.clientHeight;
    const tw = dom.tooltipEl.offsetWidth, th = dom.tooltipEl.offsetHeight;
    let left = x + 14, top = y + 14;
    if (left + tw > vw - 4) left = Math.max(4, x - tw - 14);
    if (top + th > vh - 4) top = Math.max(4, y - th - 14);
    dom.tooltipEl.style.left = `${left}px`;
    dom.tooltipEl.style.top = `${top}px`;
  }

  function updateHover() {
    state.hoverFrame = 0;
    if (!state.hoverPos || !state.project || state.drag) { hideTooltip(); return; }
    const bounds = dom.scroll.getBoundingClientRect();
    const x = state.hoverPos.x - bounds.left, y = state.hoverPos.y - bounds.top;
    if (x < 0 || y < 0 || x >= dom.scroll.clientWidth || y >= dom.scroll.clientHeight) { hideTooltip(); return; }
    const hit = hitAt(x, y);
    if (!hit) { hideTooltip(); return; }
    let ringIndex = -1;
    if (polar()) {
      const f = circularFrame(dom.scroll.clientWidth, dom.scroll.clientHeight);
      ringIndex = ringIndexAt(Math.hypot(x - f.cx, y - f.cy), f.ring, f.trackCount, f.ringGap);
    }
    const key = `${ringIndex}`;
    if (state.hoverKey?.point !== hit.point || state.hoverKey.ring !== key) {
      showTooltip(tooltipContent(hit, ringIndex));
      state.hoverKey = { point: hit.point, ring: key };
    }
    dom.scroll.style.cursor = 'pointer';
    placeTooltip(x, y);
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
      const distLabel = state.project.layout.mode === 'phylogram'
        ? (isFocused() ? 'Distance from focus root' : 'Root-to-tip distance')
        : (isFocused() ? 'Edges from focus root' : 'Root-to-tip edges');
      add(distLabel, formatNumber(source.x));
      const row = state.project.metadata.byTip.get(ids[0]);
      if (row) for (const [key, value] of Object.entries(row)) add(key, value === '' ? '(empty)' : value);
      else if (state.project.hasMetadata) add('Metadata', 'No matching row');
    } else {
      if (source.node.name) add('Node label', source.node.name);
      add('Tips', String(ids.length));
      if (state.project.hasMetadata && state.project.variantColumn) {
        const counts = new Map();
        let none = 0;
        for (const id of ids) {
          const v = state.variantsByTip.get(id);
          if (v) counts.set(v, (counts.get(v) ?? 0) + 1); else none += 1;
        }
        const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([v, n]) => `${v} (${n})`);
        if (none) top.push(`no variant (${none})`);
        add(`${state.project.variantColumn} (top)`, top.join(', ') || 'none');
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
      const headers = state.project.hasMetadata ? [state.project.idColumn, ...state.project.metadata.columns] : ['id'];
      actions.append(
        actionButton('Download TSV', () => download(`clade_${ids.length}_tips.tsv`, cladeTsv(headers, state.project.metadata.byTip, ids), 'text/tab-separated-values')),
        actionButton('Download Newick', () => download(`clade_${ids.length}_tips.nwk`, `${cladeNewick(source)}\n`, 'text/plain'))
      );
      if (source.parent) {
        const key = point.collapsedKey ?? cladeKey(state.project.layout, source);
        if (point.collapsedKey) {
          actions.append(actionButton('Expand clade', () => {
            state.collapsedKeys.delete(point.collapsedKey);
            rebuildViewLayout();
            updateStatusReport();
          }));
        } else if (key) {
          actions.append(actionButton('Collapse clade', () => {
            state.collapsedKeys.add(key);
            rebuildViewLayout();
            updateStatusReport();
          }));
        }
        if (key) {
          actions.append(actionButton('Focus clade', () => setFocus([...state.focusStack, key])));
          const hlBox = document.createElement('div');
          hlBox.className = 'selection-box';
          const existing = state.cladeHighlights.get(key);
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
            state.cladeHighlights.set(key, { color: colorInput.value, label: labelInput.value.trim() });
            state.resolvedHighlights = resolveHighlights(activeLayout(), state.cladeHighlights);
            renderHighlightsList();
            renderInspector(hit);
            schedule();
          }));
          if (existing) {
            hlBtns.append(actionButton('Remove', () => {
              state.cladeHighlights.delete(key);
              state.resolvedHighlights = resolveHighlights(activeLayout(), state.cladeHighlights);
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
    dom.inspector.replaceChildren(head, list, actions, ...extra);
  }

  function inspect(hit) {
    const source = hit.point.source ?? hit.point;
    const kind = source.children.length ? 'clade' : 'tip';
    state.selection = hit.point;
    state.selectionKind = kind;
    state.focusedTip = kind === 'tip' ? source.node.name : '';
    renderInspector({ kind, point: hit.point });
    toggleDock(true);
    setTab('inspect');
    schedule();
  }

  return { hitAt, hideTooltip, updateHover, renderInspector, inspect };
}
