import { LABEL_NONE, radialLabelPlacement, labelsFit } from './labels.mjs';
import { circularCladeLabelPlacement } from './annotations-ui.mjs';
import { drawScaleBar } from './render-rect.mjs';
import {
  el, dom, state, visibleRowForTip, collapsedLabel, tipLabel, colorForCell, polarTrackLayout
} from './viewer-state.mjs';

function drawPolarTrackRange(ctx, geom, track, spec, cx, cy, scale, b0, b1) {
  if (track.mode === 'bar') {
    const r0 = spec.rInner * scale;
    const maxLen = spec.thickness * scale;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = Math.max(0.75, 0.8 * scale);
    ctx.beginPath();
    ctx.arc(cx, cy, r0, geom.start + b0 * geom.step, geom.start + b1 * geom.step);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, Math.min(4.5 * scale, r0 * geom.step * 0.78));
    const byColor = new Map();
    for (let i = b0; i < b1; i += 1) {
      const v = track.values[i];
      if (v === null) continue;
      const c = track.colors[i];
      let list = byColor.get(c);
      if (!list) { list = []; byColor.set(c, list); }
      list.push(i, v);
    }
    for (const [color, items] of byColor) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let k = 0; k < items.length; k += 2) {
        const angle = geom.tips[items[k]].angle;
        const r1 = r0 + Math.max(1 * scale, items[k + 1] * maxLen);
        const cos = Math.cos(angle), sin = Math.sin(angle);
        ctx.moveTo(cx + r0 * cos, cy + r0 * sin);
        ctx.lineTo(cx + r1 * cos, cy + r1 * sin);
      }
      ctx.stroke();
    }
    return;
  }
  const rTrack = spec.rCenter * scale;
  ctx.lineWidth = spec.thickness * scale;
  const colors = track.colors;
  const runsByColor = new Map();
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

function ensureCircularTrackSprite(geom, base) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  if (state.circularTrackSprite && Math.abs(state.circularTrackSprite.base - base) < 2 && state.circularTrackSprite.dpr === dpr) {
    return state.circularTrackSprite;
  }
  const { tracks, totalSpan } = polarTrackLayout(base + 4);
  const outer = base + 4 + totalSpan + 8;
  const logicalSize = Math.ceil(outer * 2);
  const pixelSize = Math.min(2048, Math.max(64, Math.ceil(logicalSize * dpr)));
  const scale = pixelSize / logicalSize;
  const half = pixelSize / 2;
  const off = document.createElement('canvas');
  off.width = pixelSize;
  off.height = pixelSize;
  const octx = off.getContext('2d');
  const n = geom.tips.length;
  for (let t = 0; t < state.trackCache.length; t += 1) {
    drawPolarTrackRange(octx, geom, state.trackCache[t], tracks[t], half, half, scale, 0, n);
  }
  state.circularTrackSprite = { canvas: off, logicalHalf: logicalSize / 2, base, dpr };
  return state.circularTrackSprite;
}

function drawCircularTracksCulled(geom, ring, cx, cy, w, h) {
  const ctx = dom.ctx;
  const n = geom.tips.length;
  if (!n) return;
  const { tracks, totalSpan } = polarTrackLayout(ring + 4);
  const blockSize = 64;
  const rOuter = ring + 4 + totalSpan;
  const visibleBlocks = [];
  for (let b0 = 0; b0 < n; b0 += blockSize) {
    const b1 = Math.min(n, b0 + blockSize);
    const a0 = geom.start + b0 * geom.step;
    const a1 = geom.start + b1 * geom.step;
    const am = (a0 + a1) * 0.5;
    const halfSpan = Math.min(Math.PI * 0.5, (a1 - a0) * 0.5);
    const rBound = 2 * rOuter * Math.sin(halfSpan) + totalSpan + 16;
    const bx = cx + rOuter * Math.cos(am);
    const by = cy + rOuter * Math.sin(am);
    if (bx + rBound < 0 || bx - rBound > w || by + rBound < 0 || by - rBound > h) continue;
    visibleBlocks.push([b0, b1]);
  }
  if (!visibleBlocks.length) return;
  for (let t = 0; t < state.trackCache.length; t += 1) {
    for (const [b0, b1] of visibleBlocks) {
      drawPolarTrackRange(ctx, geom, state.trackCache[t], tracks[t], cx, cy, 1, b0, b1);
    }
  }
}

export function drawUnrooted(w, h, unrootedFrame) {
  const divider = el('tree-divider');
  if (divider) divider.hidden = true;
  const ctx = dom.ctx;
  const { geom, branchRadius, scale, cx, cy } = unrootedFrame(w, h);
  const dotR = geom.tips.length > 1000 ? 2 : 3;
  if (state.resolvedHighlights.length) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    for (const hl of state.resolvedHighlights) {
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
  if (state.branchColorMap.size) {
    ctx.lineWidth = 1.05;
    const byColor = new Map();
    for (const p of geom.points) {
      if (!p.parent) continue;
      const c = state.branchColorMap.get(p.point) ?? '#60738c';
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
  } else if (state.unrootedPath && branchRadius > 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(branchRadius, branchRadius);
    ctx.strokeStyle = '#60738c';
    ctx.lineWidth = 0.85 / branchRadius;
    ctx.stroke(state.unrootedPath);
    ctx.restore();
  }
  const primaryCol = state.activeTracks[0];
  const activeId = state.focusedTip || (state.cursor >= 0 ? state.matches[state.cursor] : '');
  const activeRow = activeId ? visibleRowForTip(activeId) : null;

  for (const t of geom.tips) {
    const p = t.point, tx = cx + t.x * scale, ty = cy + t.y * scale;
    if (tx < -10 || tx > w + 10 || ty < -10 || ty > h + 10) continue;
    let color = '#287687';
    if (p.collapsedKey) {
      color = '#47688a';
    } else {
      const id = p.node.name, variant = state.variantsByTip.get(id);
      const pinColor = state.pinColorMap && variant ? state.pinColorMap.get(variant) : null;
      if (pinColor) color = pinColor;
      else if (state.hits.has(id)) color = '#b54a04';
      else if (primaryCol) {
        color = colorForCell(primaryCol, state.project.metadata.byTip.get(id)?.[primaryCol]);
      } else if (!variant) {
        color = '#60738c';
      }
    }
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(tx, ty, p.collapsedKey ? dotR + 1.5 : dotR, 0, 2 * Math.PI);
    ctx.fill();
  }

  if (state.selection) {
    ctx.strokeStyle = '#227b99';
    ctx.lineWidth = 2;
    for (let i = state.selection.minY; i <= state.selection.maxY; i += 1) {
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
  ctx.font = '12px system-ui';
  ctx.fillStyle = '#45596f';
  ctx.fillText(geom.mode === 'phylogram' ? 'Unrooted · Input branch lengths' : 'Unrooted · Unit edges', 12, 16);
  if (geom.mode === 'phylogram' && geom.outerRadius > 0) {
    drawScaleBar(14, h - 14, scale, geom.outerRadius);
  }
}

export function drawCircular(w, h, circularFrame) {
  const divider = el('tree-divider');
  if (divider) divider.hidden = true;
  const ctx = dom.ctx;
  const { geom, trackCount, base, ring, branchRadius, cx, cy, outerRing, radius } = circularFrame(w, h);
  const xy = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  if (state.resolvedHighlights.length) {
    ctx.save();
    for (const hl of state.resolvedHighlights) {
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
  if (state.branchColorMap.size) {
    ctx.lineWidth = 0.9;
    const edgesByColor = new Map();
    const arcsByColor = new Map();
    for (const p of geom.points) {
      if (!p.parent) continue;
      const c = state.branchColorMap.get(p.point) ?? '#60738c';
      let list = edgesByColor.get(c);
      if (!list) { list = []; edgesByColor.set(c, list); }
      list.push(p);
    }
    for (const arc of geom.arcs) {
      const c = state.branchColorMap.get(arc.point) ?? '#60738c';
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
  } else if (state.circularPath && branchRadius > 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(branchRadius, branchRadius);
    ctx.strokeStyle = '#60738c';
    ctx.lineWidth = 0.7 / branchRadius;
    ctx.stroke(state.circularPath);
    ctx.restore();
  }

  if (dom.alignTips.checked && ring > 4) {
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
    if (state.circle.scale > 1.5) {
      drawCircularTracksCulled(geom, ring, cx, cy, w, h);
    } else {
      const sprite = ensureCircularTrackSprite(geom, base);
      const destHalf = sprite.logicalHalf * (ring / Math.max(1, sprite.base));
      ctx.drawImage(sprite.canvas, cx - destHalf, cy - destHalf, destHalf * 2, destHalf * 2);
    }
  } else {
    ctx.beginPath();
    ctx.strokeStyle = '#bdcbd9';
    ctx.lineWidth = 2;
    ctx.arc(cx, cy, ring, geom.start, geom.start + geom.step * geom.tips.length);
    ctx.stroke();
  }

  if (state.pinnedVariants.length && state.pinColorMap) {
    ctx.lineWidth = 1.6;
    for (const v of state.pinnedVariants) {
      const ids = state.project.annotations.variants.get(v) ?? [];
      ctx.beginPath();
      ctx.strokeStyle = state.pinColorMap.get(v);
      for (const id of ids) {
        const row = visibleRowForTip(id);
        if (!row) continue;
        const { angle } = geom.tips[row.y];
        ctx.moveTo(...xy(outerRing - 2, angle));
        ctx.lineTo(...xy(outerRing + 5, angle));
      }
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    ctx.strokeStyle = '#b54a04';
    ctx.lineWidth = 1.4;
    for (const id of state.matches) {
      const row = visibleRowForTip(id);
      if (!row) continue;
      const { angle } = geom.tips[row.y];
      ctx.moveTo(...xy(outerRing - 2, angle));
      ctx.lineTo(...xy(outerRing + 5, angle));
    }
    ctx.stroke();
  }
  if (state.selection) {
    const a0 = geom.tips[state.selection.minY].angle - geom.step / 2;
    const a1 = geom.tips[state.selection.maxY].angle + geom.step / 2;
    ctx.beginPath();
    ctx.strokeStyle = '#227b99';
    ctx.lineWidth = 3;
    ctx.arc(cx, cy, outerRing + 14, a0, a1);
    ctx.stroke();
  }
  const activeId = state.focusedTip || (state.cursor >= 0 ? state.matches[state.cursor] : '');
  const activeRow = activeId ? visibleRowForTip(activeId) : null;
  if (activeRow) {
    const { angle } = geom.tips[activeRow.y];
    ctx.beginPath();
    ctx.fillStyle = '#772900';
    ctx.arc(...xy(outerRing + 9, angle), 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  const labelRadius = outerRing + 18;
  if (state.tipLabelMode !== LABEL_NONE && labelsFit(labelRadius, geom.step, state.labelSize)) {
    ctx.save();
    ctx.font = `${state.labelSize}px system-ui`;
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
  ctx.font = '12px system-ui';
  ctx.fillStyle = '#45596f';
  ctx.fillText(geom.mode === 'phylogram' ? 'Input branch lengths' : 'Cladogram', 12, 16);
  if (geom.mode === 'phylogram' && geom.outerRadius > 0) {
    drawScaleBar(14, h - 14, branchRadius / geom.outerRadius, geom.outerRadius);
  }
}
