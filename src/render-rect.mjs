import { parseSupport, niceScaleBar } from './tree-ops.mjs';
import { supportMarkerStyle } from './branch-style.mjs';
import { LABEL_NONE, labelModeTitle, headerHeight } from './labels.mjs';
import { BINARY_ABSENT_COLOR, BINARY_PRESENT_COLOR, MISSING_COLOR } from './palette.mjs';
import { cladeTipIds } from './export.mjs';
import { summarizeCollapsedClade } from './tracks.mjs';
import {
  el, dom, state, clamp, activeLayout, visibleRowForTip, collapsedLabel, tipLabel,
  flatActiveTracks, formatNumber, colorForCell
} from './viewer-state.mjs';

function activeGutter(w) {
  const ratio = clamp(state.gutterRatio ?? 0.62, 0.25, 0.85);
  return Math.floor(w * ratio);
}

function rectTrackLayout(gutter, w) {
  const labelsFirst = (state.trackOrder ?? 'tracks-first') === 'labels-first' && state.tipLabelMode !== LABEL_NONE;
  const labelMaxW = labelsFirst ? Math.min(220, Math.max(90, Math.floor((w - gutter) * 0.35))) : 0;
  let left = labelsFirst ? gutter + 22 + labelMaxW + 8 : gutter + 21;
  const flat = flatActiveTracks();
  const cols = flat.map((spec, idx) => {
    const cached = state.trackCache[idx];
    const mode = spec.mode ?? cached?.mode ?? 'categorical';
    const width = spec.width ?? cached?.width ?? 14;
    const gapAfter = spec.gapAfter ?? 3;
    const out = {
      trackId: spec.trackId,
      col: spec.column,
      label: spec.label,
      mode,
      left,
      width,
      gapAfter,
      kind: spec.kind,
      groupLabel: spec.groupLabel,
      isGroupStart: spec.isGroupStart,
      isGroupEnd: spec.isGroupEnd,
      style: spec.style
    };
    left += width + gapAfter;
    return out;
  });
  const tipLeft = labelsFirst ? gutter + 22 : (cols.length ? left + 2 : gutter + 22);
  return { cols, tipLeft, labelMaxW };
}

function fitText(ctx, text, maxWidth) {
  if (maxWidth <= 4 || ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '\u2026';
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo) + ellipsis : '';
}

function drawCollapsedCell(ctx, p, spec, tx, tw, cy, stride, cellPad, byTip) {
  const tipIds = cladeTipIds(p.source ?? p);
  const summary = summarizeCollapsedClade(tipIds, byTip, spec.col, spec.mode);
  const rowH = Math.max(2, stride - cellPad);
  const topY = cy - rowH * 0.5;

  if (summary.kind === 'empty') {
    ctx.fillStyle = MISSING_COLOR;
    ctx.fillRect(tx, topY, tw, rowH);
    return;
  }

  if (summary.kind === 'binary') {
    const box = Math.min(tw - 2, Math.max(3, stride - 3));
    const bx = tx + (tw - box) * 0.5;
    const by = cy - box * 0.5;
    ctx.fillStyle = spec.style?.absentColor ?? BINARY_ABSENT_COLOR;
    ctx.fillRect(bx, by, box, box);
    const fillW = Math.max(summary.present > 0 ? 1 : 0, box * summary.prevalence);
    if (fillW > 0) {
      ctx.fillStyle = spec.style?.presentColor ?? BINARY_PRESENT_COLOR;
      ctx.fillRect(bx, by, fillW, box);
    }
    ctx.strokeStyle = 'rgba(23, 40, 59, 0.25)';
    ctx.lineWidth = 0.75;
    ctx.strokeRect(bx, by, box, box);
    return;
  }

  if (summary.kind === 'numeric') {
    const stats = state.trackStats.get(spec.col);
    const barMin = stats && stats.min >= 0 ? 0 : (stats?.min ?? summary.min);
    const barSpan = stats ? Math.max(0, stats.max - barMin) : Math.max(0, summary.max - summary.min);
    const norm = v => (barSpan > 0 ? clamp((v - barMin) / barSpan, 0, 1) : 0.5);
    const maxBarW = Math.max(2, tw - 2);
    const meanW = Math.max(1, norm(summary.mean) * maxBarW);
    const barH = Math.max(2, stride - (stride >= 4 ? 2 : cellPad));
    ctx.fillStyle = colorForCell(spec.col, summary.mean, spec.style);
    ctx.fillRect(tx + 1, cy - barH * 0.5, meanW, barH);
    const minX = tx + 1 + norm(summary.min) * maxBarW;
    const maxX = tx + 1 + norm(summary.max) * maxBarW;
    if (maxX - minX >= 1) {
      ctx.strokeStyle = '#17283b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(minX, cy);
      ctx.lineTo(maxX, cy);
      ctx.stroke();
    }
    return;
  }

  let cursor = tx;
  for (const seg of summary.segments) {
    const segW = Math.max(0.5, seg.fraction * tw);
    ctx.fillStyle = colorForCell(spec.col, seg.value, spec.style);
    ctx.fillRect(cursor, topY, Math.min(segW, tx + tw - cursor), rowH);
    cursor += segW;
    if (cursor >= tx + tw) break;
  }
}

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
  const gutter = activeGutter(w);
  const divider = el('tree-divider');
  if (divider) {
    divider.hidden = false;
    divider.style.left = `${gutter}px`;
  }
  const flat = flatActiveTracks();
  const modesKey = flat.map(s => `${s.column}:${s.label}:${s.mode}:${s.width}:${s.gapAfter}:${s.groupLabel}`).join('\u0001');
  const key = [w, gutter, state.trackOrder ?? 'tracks-first', state.tipLabelMode, modesKey].join('|');
  if (key === state.headKey) return;
  state.headKey = key;
  const { cols, tipLeft } = rectTrackLayout(gutter, w);
  const hasGroups = cols.some(c => c.kind === 'matrix' && c.groupLabel);
  const baseH = headerHeight(cols.map(c => c.label));
  dom.trackHead.style.height = `${hasGroups ? baseH + 16 : baseH}px`;
  dom.trackHeadTree.style.left = '14px';
  dom.trackHeadTip.style.left = `${tipLeft}px`;
  dom.trackHeadTip.textContent = labelModeTitle(state.tipLabelMode);

  const nodes = [];
  let groupStartLeft = 0;
  for (const spec of cols) {
    if (spec.kind === 'matrix' && spec.isGroupStart) {
      groupStartLeft = spec.left;
    }
    if (spec.kind === 'matrix' && spec.isGroupEnd && spec.groupLabel) {
      const grp = document.createElement('span');
      grp.className = 'th-group';
      grp.textContent = spec.groupLabel;
      grp.style.left = `${groupStartLeft}px`;
      grp.style.width = `${Math.max(12, (spec.left + spec.width) - groupStartLeft)}px`;
      nodes.push(grp);
    }
    const span = document.createElement('span');
    span.className = 'th-col';
    span.textContent = spec.label;
    span.title = spec.groupLabel
      ? `${spec.groupLabel}: ${spec.col} (${spec.mode})`
      : `${spec.col} (${spec.mode})`;
    span.style.left = `${spec.left}px`;
    span.style.width = `${spec.width}px`;
    nodes.push(span);
  }
  dom.trackHeadCols.replaceChildren(...nodes);
}

function drawStripRuns(ctx, colors, first, last, tx, width, stride, offset, cellPad) {
  let runStart = first, runColor = colors[first];
  for (let i = first + 1; i <= last; i += 1) {
    const c = i < last ? colors[i] : null;
    if (c !== runColor) {
      ctx.fillStyle = runColor;
      ctx.fillRect(tx, runStart * stride - offset, width, Math.max(1, (i - runStart) * stride - cellPad));
      runStart = i;
      runColor = c;
    }
  }
}

export function drawRectangular(w, h, rectFrame) {
  const ctx = dom.ctx;
  renderTrackHeaders(w);
  const { nodes, tips, maxX, mode: layoutMode } = activeLayout();
  const f = rectFrame(w);
  const gutter = activeGutter(w);
  const { offset, stride, yOf } = f;
  const spanX = Math.max(1, gutter - 28) * state.rect.width;
  const x = p => 12 + state.rect.x + (maxX ? p.x / maxX : 0) * spanX;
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
  const { cols: trackCols, tipLeft: textX, labelMaxW } = rectTrackLayout(gutter, w);
  const showLabels = state.tipLabelMode !== LABEL_NONE && stride >= state.labelSize + 2;
  if (state.trackCache.length && first < last) {
    const cellPad = stride >= 3 ? 1 : 0;
    const count = Math.min(state.trackCache.length, trackCols.length);
    const byTip = state.project.metadata.byTip;
    for (let t = 0; t < count; t += 1) {
      const track = state.trackCache[t];
      const spec = trackCols[t];
      const tx = spec.left, tw = spec.width;
      if (track.mode === 'binary' && stride >= 4) {
        const box = Math.min(tw - 2, Math.max(3, stride - 3));
        const bx = tx + (tw - box) * 0.5;
        const absentColor = spec.style?.absentColor ?? BINARY_ABSENT_COLOR;
        for (let i = first; i < last; i += 1) {
          const cy = yOf(i);
          if (tips[i].collapsedKey) {
            drawCollapsedCell(ctx, tips[i], spec, tx, tw, cy, stride, cellPad, byTip);
            continue;
          }
          const b = track.binaries[i];
          if (b === true) {
            ctx.fillStyle = track.colors[i];
            ctx.fillRect(bx, cy - box * 0.5, box, box);
          } else if (b === false) {
            ctx.fillStyle = absentColor;
            ctx.fillRect(bx, cy - box * 0.5, box, box);
          } else {
            ctx.fillStyle = MISSING_COLOR;
            ctx.fillRect(bx, cy - 0.5, box, 1);
          }
        }
      } else if (track.mode === 'bar') {
        const topY = first * stride - offset;
        const spanH = (last - first) * stride;
        ctx.fillStyle = '#f4f7fa';
        ctx.fillRect(tx, topY, tw, spanH);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(tx, topY, 1, spanH);
        const barH = Math.max(1, stride - (stride >= 4 ? 2 : cellPad));
        const maxBarW = Math.max(2, tw - 2);
        for (let i = first; i < last; i += 1) {
          if (tips[i].collapsedKey) {
            drawCollapsedCell(ctx, tips[i], spec, tx, tw, yOf(i), stride, cellPad, byTip);
            continue;
          }
          const v = track.values[i];
          if (v === null) continue;
          ctx.fillStyle = track.colors[i];
          ctx.fillRect(tx + 1, yOf(i) - barH * 0.5, Math.max(1, v * maxBarW), barH);
        }
        const stats = state.trackStats.get(spec.col);
        if (stats && tw >= 28 && h >= 30) {
          ctx.save();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.fillRect(tx, h - 14, tw, 14);
          ctx.font = '9px system-ui';
          ctx.fillStyle = '#52677d';
          ctx.textBaseline = 'bottom';
          ctx.fillText(formatNumber(stats.min >= 0 ? 0 : stats.min), tx + 2, h - 2);
          ctx.textAlign = 'right';
          ctx.fillText(formatNumber(stats.max), tx + tw - 2, h - 2);
          ctx.restore();
        }
      } else if (track.mode === 'text' && stride >= 11) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(tx, 0, tw, h);
        ctx.clip();
        ctx.font = `${Math.min(11, state.labelSize)}px system-ui`;
        const maxTextW = Math.max(0, tw - 7);
        for (let i = first; i < last; i += 1) {
          const cy = yOf(i);
          if (tips[i].collapsedKey) {
            drawCollapsedCell(ctx, tips[i], spec, tx, tw, cy, stride, cellPad, byTip);
            continue;
          }
          const txt = track.texts[i];
          if (!txt) continue;
          ctx.fillStyle = track.colors[i];
          ctx.fillRect(tx, cy - Math.min(stride - 2, 10) * 0.5, 3, Math.min(stride - 2, 10));
          ctx.fillStyle = '#17283d';
          const fitted = fitText(ctx, txt, maxTextW);
          if (fitted) ctx.fillText(fitted, tx + 5, cy);
        }
        ctx.restore();
        ctx.font = `${state.labelSize}px system-ui`;
      } else {
        drawStripRuns(ctx, track.colors, first, last, tx, tw, stride, offset, cellPad);
        for (let i = first; i < last; i += 1) {
          if (tips[i].collapsedKey) {
            drawCollapsedCell(ctx, tips[i], spec, tx, tw, yOf(i), stride, cellPad, byTip);
          }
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
        const txt = collapsedLabel(p);
        ctx.fillText(labelMaxW ? fitText(ctx, txt, labelMaxW) : txt, textX, py);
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
      const txt = tipLabel(p);
      ctx.fillText(labelMaxW ? fitText(ctx, txt, labelMaxW) : txt, textX, py);
    }
  }
  ctx.textBaseline = 'alphabetic';
}
