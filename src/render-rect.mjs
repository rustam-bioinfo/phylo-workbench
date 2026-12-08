import { parseSupport, niceScaleBar } from './tree-ops.mjs';
import { supportMarkerStyle } from './branch-style.mjs';
import { LABEL_NONE, labelModeTitle, headerHeight, trackHeaderSpecs, tipTitleLeft } from './labels.mjs';
import {
  dom, state, activeLayout, visibleRowForTip, collapsedLabel, tipLabel
} from './viewer-state.mjs';

export function drawScaleBar(x0, y0, pixelsPerUnit, maxX) {
  const ctx = dom.ctx;
  const unit = niceScaleBar(maxX);
  const px = unit * pixelsPerUnit;
  if (!unit || !Number.isFinite(px) || px < 8) return;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillRect(x0 - 6, y0 - 20, Math.max(px + 12, 56), 26);
  ctx.strokeStyle = '#17283b';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x0, y0 - 4);
  ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + px, y0);
  ctx.lineTo(x0 + px, y0 - 4);
  ctx.stroke();
  ctx.font = '11px system-ui';
  ctx.fillStyle = '#17283b';
  ctx.fillText(String(unit), x0, y0 - 7);
  ctx.restore();
}

export function renderTrackHeaders(w) {
  const gutter = Math.floor(w * 0.62);
  const key = [w, state.tipLabelMode, state.activeTracks.join('\u0001')].join('|');
  if (key === state.headKey) return;
  state.headKey = key;
  dom.trackHead.style.height = `${headerHeight(state.activeTracks)}px`;
  dom.trackHeadTree.style.left = '14px';
  dom.trackHeadTip.style.left = `${tipTitleLeft(gutter, state.activeTracks.length)}px`;
  dom.trackHeadTip.textContent = labelModeTitle(state.tipLabelMode);
  dom.trackHeadCols.replaceChildren(...trackHeaderSpecs(state.activeTracks, gutter).map(spec => {
    const span = document.createElement('span');
    span.className = 'th-col';
    span.textContent = spec.col;
    span.title = spec.col;
    span.style.left = `${spec.left}px`;
    span.style.width = `${spec.width}px`;
    return span;
  }));
}

export function drawRectangular(w, h, rectFrame) {
  const ctx = dom.ctx;
  renderTrackHeaders(w);
  const { nodes, tips, maxX, mode: layoutMode } = activeLayout();
  const f = rectFrame(w);
  const { gutter, offset, stride, spanX, xOf: x, yOf } = f;
  const y = p => yOf(p.y);
  const showSupport = dom.supportToggle.checked && stride >= 10;
  const showDots = dom.supportDotsToggle.checked && stride >= 6;
  const minSup = Number(dom.supportMin.value);
  const supportLabels = [];
  const supportDots = [];
  const first = Math.max(0, Math.floor(offset / stride));
  const last = Math.min(tips.length, Math.ceil((offset + h) / stride));
  if (state.resolvedHighlights.length) {
    ctx.save();
    for (const hl of state.resolvedHighlights) {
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
  if (state.selection) {
    const top = yOf(state.selection.minY) - stride / 2, bottom = yOf(state.selection.maxY) + stride / 2;
    ctx.fillStyle = 'rgba(34, 123, 153, 0.12)';
    ctx.fillRect(0, top, w, bottom - top);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, gutter, h);
  ctx.clip();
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
      const color = state.branchColorMap.get(p) ?? '#60738c';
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
  ctx.lineWidth = state.branchColorMap.size ? 1.2 : 1;
  for (const [color, coords] of segsByColor) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let i = 0; i < coords.length; i += 4) {
      ctx.moveTo(coords[i], coords[i + 1]);
      ctx.lineTo(coords[i + 2], coords[i + 3]);
    }
    ctx.stroke();
  }
  if (dom.alignTips.checked && stride >= 2) {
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
    ctx.font = '10px system-ui';
    ctx.fillStyle = '#45596f';
    for (const [text, sx, sy] of supportLabels) ctx.fillText(text, sx, sy);
  }
  if (layoutMode === 'phylogram' && maxX > 0) {
    drawScaleBar(14, h - 14, spanX / maxX, maxX);
  }
  ctx.restore();
  ctx.font = `${state.labelSize}px system-ui`;
  ctx.textBaseline = 'middle';
  const activeId = state.focusedTip || (state.cursor >= 0 ? state.matches[state.cursor] : '');
  const activeRow = activeId ? visibleRowForTip(activeId) : null;
  const trackStripW = 10, trackGap = 2;
  const stripsTotal = state.trackCache.length * (trackStripW + trackGap);
  const textX = gutter + 22 + stripsTotal;
  const showLabels = state.tipLabelMode !== LABEL_NONE && stride >= state.labelSize + 2;
  if (state.trackCache.length && first < last) {
    const cellPad = stride >= 3 ? 1 : 0;
    for (let t = 0; t < state.trackCache.length; t += 1) {
      const tx = gutter + 21 + t * (trackStripW + trackGap);
      const colors = state.trackCache[t].colors;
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
        ctx.fillStyle = '#17283d';
        ctx.fillText(collapsedLabel(p), textX, py);
      }
      continue;
    }
    const id = p.node.name, variant = state.variantsByTip.get(id);
    const pinColor = state.pinColorMap && variant ? state.pinColorMap.get(variant) : null;
    const hit = state.hits.has(id) || Boolean(pinColor);
    if (stride < 2 && !hit && !active) continue;
    if (active && stride >= 2) { ctx.fillStyle = '#fff0d6'; ctx.fillRect(gutter, py - stride / 2, w - gutter, stride); }
    ctx.fillStyle = active ? '#772900' : pinColor ? pinColor : state.hits.has(id) ? '#b54a04' : variant ? '#287687' : '#a9b5c5';
    const markerHeight = (hit || active) ? Math.max(2, Math.min(8, stride)) : Math.min(8, stride);
    ctx.fillRect(gutter + 3, py - markerHeight / 2, active ? 16 : hit ? 10 : 5, markerHeight);
    if (showLabels) {
      ctx.fillStyle = '#17283d';
      ctx.fillText(tipLabel(p), textX, py);
    }
  }
  ctx.textBaseline = 'alphabetic';
}
