import { parseSupport, niceScaleBar } from './tree-ops.mjs';
import { supportMarkerStyle } from './branch-style.mjs';

const FONT = 'font-family="Arial, Helvetica, sans-serif"';
const DEFAULT_BRANCH = '#3c4b5e';
const num = n => String(Math.round(n * 100) / 100);
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const shorten = (text, limit = 26) => (text.length > limit ? `${text.slice(0, limit - 3)}...` : text);

function runs(tips, colorOf) {
  const out = [];
  tips.forEach((tip, i) => {
    const color = colorOf(tip.node.name);
    const last = out.at(-1);
    if (last && last.color === color && last.start + last.count === i) last.count += 1;
    else out.push({ color, start: i, count: 1 });
  });
  return out;
}

function pushPathByColor(map, color, segment) {
  let list = map.get(color);
  if (!list) { list = []; map.set(color, list); }
  list.push(segment);
}

function legendSvg(groups, x0, y0) {
  if (!groups.length) return { parts: [], height: 0, width: 0 };
  const parts = [];
  const cardW = 196, colGap = 14, rowGap = 12, cols = Math.min(4, groups.length);
  const heights = groups.map(g => (g.gradient ? 58 : 26 + g.items.length * 14 + 6));
  const rowCount = Math.ceil(groups.length / cols);
  let curY = y0;
  for (let r = 0; r < rowCount; r += 1) {
    let rowH = 0;
    for (let c = 0; c < cols; c += 1) {
      const idx = r * cols + c;
      if (idx >= groups.length) break;
      rowH = Math.max(rowH, heights[idx]);
    }
    for (let c = 0; c < cols; c += 1) {
      const idx = r * cols + c;
      if (idx >= groups.length) break;
      const group = groups[idx];
      const gx = x0 + c * (cardW + colGap);
      parts.push(`<rect x="${num(gx)}" y="${num(curY)}" width="${num(cardW)}" height="${num(rowH)}" rx="5" fill="#f8fafc" stroke="#d2dce6" stroke-width="0.8"/>`);
      parts.push(`<text x="${num(gx + 8)}" y="${num(curY + 15)}" font-size="11" font-weight="bold" fill="#17283b">${esc(shorten(group.title, 26))}</text>`);
      if (group.gradient) {
        const gid = `lg_${idx}`;
        const stops = group.gradient.stops.map((clr, sIdx, arr) =>
          `<stop offset="${num((sIdx / Math.max(1, arr.length - 1)) * 100)}%" stop-color="${esc(clr)}"/>`
        ).join('');
        parts.push(`<defs><linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="0%">${stops}</linearGradient></defs>`);
        parts.push(`<rect x="${num(gx + 8)}" y="${num(curY + 24)}" width="${num(cardW - 16)}" height="11" rx="2" fill="url(#${gid})" stroke="#cbd5e1" stroke-width="0.5"/>`);
        parts.push(`<text x="${num(gx + 8)}" y="${num(curY + 47)}" font-size="9.5" fill="#52677d">${esc(group.gradient.minLabel)}</text>`);
        if (group.gradient.midLabel != null) {
          parts.push(`<text x="${num(gx + cardW / 2)}" y="${num(curY + 47)}" font-size="9.5" text-anchor="middle" fill="#52677d">${esc(group.gradient.midLabel)}</text>`);
        }
        parts.push(`<text x="${num(gx + cardW - 8)}" y="${num(curY + 47)}" font-size="9.5" text-anchor="end" fill="#52677d">${esc(group.gradient.maxLabel)}</text>`);
      } else {
        group.items.forEach((item, j) => {
          const y = curY + 24 + j * 14;
          parts.push(`<rect x="${num(gx + 8)}" y="${num(y)}" width="9" height="9" rx="1.5" fill="${esc(item.color)}"/>`);
          parts.push(`<text x="${num(gx + 22)}" y="${num(y + 8)}" font-size="10" fill="#17283b">${esc(shorten(item.label, 24))}</text>`);
        });
      }
    }
    curY += rowH + rowGap;
  }
  return {
    parts,
    height: curY - y0,
    width: cols * cardW + Math.max(0, cols - 1) * colGap
  };
}

function scaleBar(parts, x, y, px, unit) {
  parts.push(`<path d="M${num(x)} ${num(y - 4)}V${num(y)}H${num(x + px)}V${num(y - 4)}" fill="none" stroke="#17283b" stroke-width="1.5"/>`);
  parts.push(`<text x="${num(x)}" y="${num(y - 8)}" font-size="10">${esc(unit)}</text>`);
}

function arcPath(cx, cy, r, a0, a1) {
  if (a1 - a0 >= Math.PI * 2 - 1e-6) {
    const mid = a0 + Math.PI;
    return `${arcPath(cx, cy, r, a0, mid)}${arcPath(cx, cy, r, mid, a1)}`;
  }
  const sx = cx + r * Math.cos(a0), sy = cy + r * Math.sin(a0);
  const ex = cx + r * Math.cos(a1), ey = cy + r * Math.sin(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${num(sx)} ${num(sy)}A${num(r)} ${num(r)} 0 ${large} 1 ${num(ex)} ${num(ey)}`;
}

function sectorPath(cx, cy, r, a0, a1) {
  const sx = cx + r * Math.cos(a0), sy = cy + r * Math.sin(a0);
  const ex = cx + r * Math.cos(a1), ey = cy + r * Math.sin(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${num(cx)} ${num(cy)}L${num(sx)} ${num(sy)}A${num(r)} ${num(r)} 0 ${large} 1 ${num(ex)} ${num(ey)}Z`;
}

function rectSvg(o) {
  const { layout, tracks, legend, highlights = [], branchColors } = o;
  const { nodes, tips, maxX, mode } = layout;
  const n = tips.length;
  const rowH = o.rowHeight ?? (n <= 150 ? 16 : n <= 600 ? 10 : 5);
  const labels = o.showLabels !== false && rowH >= 8;
  const margin = 20, treeW = 600;
  const hasGroups = tracks.some(t => t.groupLabel);
  const headerH = tracks.length ? (hasGroups ? 44 : 28) : 10;
  const treeTop = margin + headerH;
  const stripsX = margin + treeW + 16;
  let maxChars = 0;
  if (labels) for (const p of tips) maxChars = Math.max(maxChars, p.node.name.length);
  const labelW = labels ? Math.min(220, Math.max(60, maxChars * 6.2)) : 0;
  const labelsFirst = o.trackOrder === 'labels-first' && labels;
  let trackCursor = labelsFirst ? stripsX + labelW + 10 : stripsX;
  const trackSpecs = tracks.map(track => {
    const tw = track.width ?? 10;
    const gap = track.gapAfter ?? 3;
    const spec = { track, left: trackCursor, width: tw };
    trackCursor += tw + gap;
    return spec;
  });
  const labelX = labelsFirst ? stripsX : (tracks.length ? trackCursor + 4 : stripsX + 6);
  const rightEdge = labelsFirst ? trackCursor + margin : labelX + maxChars * 6.2 + margin;
  const treeBottom = treeTop + n * rowH;
  const unit = mode === 'phylogram' ? niceScaleBar(maxX) : 0;
  const scaleY = treeBottom + 24;
  const legendTop = scaleY + (unit ? 16 : 0);
  const lg = legendSvg(legend, margin, legendTop);
  const width = Math.max(rightEdge, margin * 2 + lg.width);
  const height = legendTop + lg.height + margin;
  const x = p => margin + (maxX ? p.x / maxX : 0) * treeW;
  const y = p => treeTop + (p.y + 0.5) * rowH;
  const parts = [];
  if (trackSpecs.length) {
    let groupStartLeft = 0;
    for (const { track, left: tx, width: tw } of trackSpecs) {
      if (track.isGroupStart) groupStartLeft = tx;
      if (track.isGroupEnd && track.groupLabel) {
        const gw = (tx + tw) - groupStartLeft;
        const gy = margin + 12;
        parts.push(`<text x="${num(groupStartLeft + gw / 2)}" y="${num(gy)}" font-size="9.5" font-weight="bold" text-anchor="middle" fill="#1f5a78">${esc(shorten(track.groupLabel, 24))}</text>`);
        parts.push(`<line x1="${num(groupStartLeft)}" y1="${num(gy + 3)}" x2="${num(tx + tw)}" y2="${num(gy + 3)}" stroke="#1f5a78" stroke-width="1.2"/>`);
      }
      parts.push(`<text x="${num(tx + tw / 2)}" y="${num(treeTop - 6)}" font-size="8.5" text-anchor="middle" fill="#52677d">${esc(shorten(track.name ?? '', Math.max(3, Math.floor(tw / 5))))}</text>`);
    }
  }
  for (const h of highlights) {
    const top = treeTop + h.minY * rowH;
    const bh = (h.maxY - h.minY + 1) * rowH;
    parts.push(`<rect class="clade-highlight" x="${num(margin)}" y="${num(top)}" width="${num(treeW)}" height="${num(bh)}" fill="${esc(h.color)}" fill-opacity="0.22"/>`);
    parts.push(`<rect x="${num(margin + treeW - 3)}" y="${num(top)}" width="3" height="${num(bh)}" fill="${esc(h.color)}"/>`);
    if (h.label && bh >= 12) {
      parts.push(`<text x="${num(margin + treeW - 6)}" y="${num(top + 11)}" text-anchor="end" font-size="10" font-weight="bold" fill="#17283b">${esc(shorten(h.label, 28))}</text>`);
    }
  }
  const byColor = new Map();
  for (const p of nodes) {
    const c = branchColors?.get(p) ?? DEFAULT_BRANCH;
    if (p.parent) pushPathByColor(byColor, c, `M${num(x(p.parent))} ${num(y(p))}H${num(x(p))}`);
    if (p.children.length) pushPathByColor(byColor, c, `M${num(x(p))} ${num(y(p.children[0]))}V${num(y(p.children.at(-1)))}`);
  }
  for (const [color, segs] of byColor) {
    parts.push(`<path d="${segs.join('')}" fill="none" stroke="${esc(color)}" stroke-width="1" stroke-linecap="square"/>`);
  }
  if (o.alignTips) {
    const right = margin + treeW;
    const leaders = [];
    for (const p of tips) {
      const px = x(p);
      if (px < right - 2) leaders.push(`M${num(px)} ${num(y(p))}H${num(right)}`);
    }
    if (leaders.length) {
      parts.push(`<path d="${leaders.join('')}" fill="none" stroke="#c5d2df" stroke-width="0.8" stroke-dasharray="2,3"/>`);
    }
  }
  if ((o.support?.show || o.support?.dots) && rowH >= 6) {
    for (const p of nodes) {
      if (!p.parent || !p.children.length) continue;
      const value = parseSupport(p.node.name);
      if (value === null || (Number.isFinite(o.support.min) && value < o.support.min)) continue;
      if (o.support.dots) {
        const st = supportMarkerStyle(value, o.support.min);
        if (st) {
          parts.push(`<circle class="support-dot" cx="${num(x(p))}" cy="${num(y(p))}" r="${num(st.radius)}" fill="${st.kind === 'filled' ? esc(st.color) : '#ffffff'}" stroke="${esc(st.color)}" stroke-width="1"/>`);
        }
      }
      if (o.support.show && rowH >= 8) {
        parts.push(`<text x="${num(x(p) + 4)}" y="${num(y(p) - 2)}" font-size="7" fill="#45596f">${esc(p.node.name)}</text>`);
      }
    }
  }
  for (const { track, left: tx, width: tw } of trackSpecs) {
    if (track.mode === 'binary' && track.binaryOf && rowH >= 4) {
      const box = Math.min(tw - 2, Math.max(3, rowH - 3));
      const bx = tx + (tw - box) * 0.5;
      const absentColor = track.absentColor ?? '#eef2f6';
      tips.forEach((tip, i) => {
        const b = track.binaryOf(tip.node.name);
        const cy = treeTop + (i + 0.5) * rowH;
        if (b === true) {
          parts.push(`<rect class="track" x="${num(bx)}" y="${num(cy - box * 0.5)}" width="${num(box)}" height="${num(box)}" fill="${esc(track.colorOf(tip.node.name))}"/>`);
        } else if (b === false) {
          parts.push(`<rect class="track" x="${num(bx)}" y="${num(cy - box * 0.5)}" width="${num(box)}" height="${num(box)}" fill="${esc(absentColor)}"/>`);
        }
      });
    } else if (track.mode === 'bar' && track.valueOf) {
      const totalH = n * rowH;
      parts.push(`<rect x="${num(tx)}" y="${num(treeTop)}" width="${num(tw)}" height="${num(totalH)}" fill="#f4f7fa"/>`);
      parts.push(`<rect x="${num(tx)}" y="${num(treeTop)}" width="1" height="${num(totalH)}" fill="#cbd5e1"/>`);
      const barH = Math.max(1, rowH - (rowH >= 4 ? 2 : 0));
      const maxBarW = Math.max(2, tw - 2);
      tips.forEach((tip, i) => {
        const v = track.valueOf(tip.node.name);
        if (v === null) return;
        const cy = treeTop + (i + 0.5) * rowH;
        parts.push(`<rect class="track" x="${num(tx + 1)}" y="${num(cy - barH * 0.5)}" width="${num(Math.max(1, v * maxBarW))}" height="${num(barH)}" fill="${esc(track.colorOf(tip.node.name))}"/>`);
      });
    } else if (track.mode === 'text' && track.textOf && rowH >= 9) {
      const fontSize = Math.min(10, rowH - 2);
      const maxLen = Math.max(4, Math.floor((tw - 6) / (fontSize * 0.6)));
      tips.forEach((tip, i) => {
        const txt = track.textOf(tip.node.name);
        if (!txt) return;
        const cy = treeTop + (i + 0.5) * rowH;
        const bh = Math.min(rowH - 2, 10);
        parts.push(`<rect class="track" x="${num(tx)}" y="${num(cy - bh * 0.5)}" width="3" height="${num(bh)}" fill="${esc(track.colorOf(tip.node.name))}"/>`);
        parts.push(`<text x="${num(tx + 5)}" y="${num(cy + fontSize / 3)}" font-size="${num(fontSize)}" fill="#17283d">${esc(shorten(txt, maxLen))}</text>`);
      });
    } else {
      for (const run of runs(tips, track.colorOf)) {
        parts.push(`<rect class="track" x="${num(tx)}" y="${num(treeTop + run.start * rowH)}" width="${num(tw)}" height="${num(run.count * rowH)}" fill="${esc(run.color)}"/>`);
      }
    }
  }
  if (labels) {
    const size = Math.min(11, rowH - 2);
    const maxLen = labelsFirst ? Math.max(8, Math.floor(labelW / (size * 0.6))) : 999;
    tips.forEach(p => {
      parts.push(`<text x="${num(labelX)}" y="${num(y(p) + size / 3)}" font-size="${num(size)}">${esc(shorten(p.node.name, maxLen))}</text>`);
    });
  }
  if (unit) scaleBar(parts, margin, scaleY, (unit * treeW) / maxX, unit);
  parts.push(...lg.parts);
  return { width, height, parts };
}

function polarSvg(o) {
  const { geometry: g, tracks, legend, highlights = [], branchColors } = o;
  const n = g.tips.length;
  const labels = o.showLabels !== false && n <= 250;
  const R = 360, margin = 20;
  const trackStart = R + 8;
  let rCursor = trackStart;
  const trackSpecs = tracks.map(track => {
    const thickness = track.mode === 'bar' ? 24 : 6;
    const tGap = track.mode === 'bar' ? 4 : 2;
    const spec = { track, rInner: rCursor, thickness, rCenter: rCursor + thickness * 0.5 };
    rCursor += thickness + tGap;
    return spec;
  });
  const outer = tracks.length ? rCursor : trackStart;
  let maxChars = 0;
  if (labels) for (const t of g.tips) maxChars = Math.max(maxChars, t.point.node.name.length);
  const labelSpace = labels ? maxChars * 5.2 + 8 : 6;
  const half = outer + labelSpace + margin;
  const size = half * 2;
  const unit = g.mode === 'phylogram' ? niceScaleBar(g.outerRadius) : 0;
  const lg = legendSvg(legend, margin, size);
  const width = Math.max(size, margin * 2 + lg.width);
  const height = size + lg.height + margin;
  const cx = width / 2, cy = half;
  const radius = r => (g.outerRadius ? (r / g.outerRadius) * R : 0);
  const xy = (r, a) => `${num(cx + r * Math.cos(a))} ${num(cy + r * Math.sin(a))}`;
  const parts = [];
  for (const h of highlights) {
    const a0 = g.start + h.minY * g.step;
    const a1 = g.start + (h.maxY + 1) * g.step;
    if (a1 - a0 > 1e-9) {
      parts.push(`<path class="clade-highlight" d="${sectorPath(cx, cy, R, a0, a1)}" fill="${esc(h.color)}" fill-opacity="0.18"/>`);
      parts.push(`<path d="${arcPath(cx, cy, outer + 3, a0, a1)}" fill="none" stroke="${esc(h.color)}" stroke-width="3"/>`);
    }
  }
  const byColor = new Map();
  for (const p of g.points) {
    if (!p.parent) continue;
    const c = branchColors?.get(p.point) ?? DEFAULT_BRANCH;
    pushPathByColor(byColor, c, `M${xy(radius(p.parent.radius), p.angle)}L${xy(radius(p.radius), p.angle)}`);
  }
  for (const arc of g.arcs) {
    if (arc.end - arc.start <= 1e-9) continue;
    const c = branchColors?.get(arc.point) ?? DEFAULT_BRANCH;
    pushPathByColor(byColor, c, arcPath(cx, cy, radius(arc.radius), arc.start, arc.end));
  }
  for (const [color, segs] of byColor) {
    parts.push(`<path d="${segs.join('')}" fill="none" stroke="${esc(color)}" stroke-width="0.8"/>`);
  }
  if (o.alignTips) {
    const leaders = [];
    for (const t of g.tips) {
      const tr = radius(t.radius);
      if (tr < R - 2) leaders.push(`M${xy(tr, t.angle)}L${xy(R, t.angle)}`);
    }
    if (leaders.length) {
      parts.push(`<path d="${leaders.join('')}" fill="none" stroke="#c5d2df" stroke-width="0.7" stroke-dasharray="2,3"/>`);
    }
  }
  for (const { track, rInner, thickness, rCenter } of trackSpecs) {
    if (track.mode === 'bar' && track.valueOf) {
      parts.push(`<path d="${arcPath(cx, cy, rInner, g.start, g.start + g.step * n)}" fill="none" stroke="#cbd5e1" stroke-width="0.8"/>`);
      const barW = Math.max(1, Math.min(4.5, rInner * g.step * 0.78));
      const barsByColor = new Map();
      o.layout.tips.forEach((tip, i) => {
        const v = track.valueOf(tip.node.name);
        if (v === null) return;
        const a = g.tips[i].angle;
        const r1 = rInner + Math.max(1, v * thickness);
        pushPathByColor(barsByColor, track.colorOf(tip.node.name), `M${xy(rInner, a)}L${xy(r1, a)}`);
      });
      for (const [color, segs] of barsByColor) {
        parts.push(`<path class="track" d="${segs.join('')}" fill="none" stroke="${esc(color)}" stroke-width="${num(barW)}"/>`);
      }
    } else {
      for (const run of runs(o.layout.tips, track.colorOf)) {
        const a0 = g.start + run.start * g.step, a1 = g.start + (run.start + run.count) * g.step;
        parts.push(`<path class="track" d="${arcPath(cx, cy, rCenter, a0, a1)}" fill="none" stroke="${esc(run.color)}" stroke-width="${num(thickness)}"/>`);
      }
    }
  }
  if (labels) {
    const fontSize = Math.max(3, Math.min(9, g.step * outer * 0.9));
    for (const t of g.tips) {
      const deg = ((((t.angle * 180) / Math.PI) % 360) + 360) % 360;
      const flip = deg > 90 && deg < 270;
      parts.push(`<text transform="translate(${xy(outer + 4, t.angle)}) rotate(${num(flip ? deg + 180 : deg)})" text-anchor="${flip ? 'end' : 'start'}" font-size="${num(fontSize)}" dy="${num(fontSize / 3)}">${esc(t.point.node.name)}</text>`);
    }
  }
  if (unit) scaleBar(parts, margin, margin + 14, (unit * R) / g.outerRadius, unit);
  parts.push(...lg.parts);
  return { width, height, parts };
}

function unrootedSvg(o) {
  const { geometry: g, tracks, legend, highlights = [], branchColors } = o;
  const n = g.tips.length;
  const labels = o.showLabels !== false && n <= 200;
  const R = 360, margin = 24;
  const labelSpace = labels ? 80 : 12;
  const half = R + labelSpace + margin;
  const size = half * 2;
  const scale = g.outerRadius ? R / g.outerRadius : 1;
  const unit = g.mode === 'phylogram' ? niceScaleBar(g.outerRadius) : 0;
  const lg = legendSvg(legend, margin, size);
  const width = Math.max(size, margin * 2 + lg.width);
  const height = size + lg.height + margin;
  const cx = width / 2, cy = half;
  const parts = [];
  for (const h of highlights) {
    for (let i = h.minY; i <= h.maxY; i += 1) {
      const t = g.tips[i];
      if (!t) continue;
      parts.push(`<circle class="clade-highlight" cx="${num(cx + t.x * scale)}" cy="${num(cy + t.y * scale)}" r="6" fill="${esc(h.color)}" fill-opacity="0.35"/>`);
    }
  }
  const byColor = new Map();
  for (const p of g.points) {
    if (!p.parent) continue;
    const c = branchColors?.get(p.point) ?? DEFAULT_BRANCH;
    pushPathByColor(byColor, c, `M${num(cx + p.parent.x * scale)} ${num(cy + p.parent.y * scale)}L${num(cx + p.x * scale)} ${num(cy + p.y * scale)}`);
  }
  for (const [color, segs] of byColor) {
    parts.push(`<path d="${segs.join('')}" fill="none" stroke="${esc(color)}" stroke-width="0.9"/>`);
  }
  const primaryTrack = tracks[0];
  for (const t of g.tips) {
    const tx = cx + t.x * scale, ty = cy + t.y * scale;
    const color = primaryTrack ? primaryTrack.colorOf(t.point.node.name) : '#287687';
    parts.push(`<circle cx="${num(tx)}" cy="${num(ty)}" r="${n > 500 ? 1.5 : 2.5}" fill="${esc(color)}"/>`);
    if (labels) {
      const deg = ((((t.angle * 180) / Math.PI) % 360) + 360) % 360;
      const flip = deg > 90 && deg < 270;
      const lx = tx + Math.cos(t.angle) * 5, ly = ty + Math.sin(t.angle) * 5;
      parts.push(`<text transform="translate(${num(lx)} ${num(ly)}) rotate(${num(flip ? deg + 180 : deg)})" text-anchor="${flip ? 'end' : 'start'}" font-size="8" dy="2.5">${esc(t.point.node.name)}</text>`);
    }
  }
  if (unit) scaleBar(parts, margin, margin + 14, unit * scale, unit);
  parts.push(...lg.parts);
  return { width, height, parts };
}

export function buildSvg(options) {
  const body = options.mode === 'polar'
    ? polarSvg(options)
    : options.mode === 'unrooted'
      ? unrootedSvg(options)
      : rectSvg(options);
  const w = num(body.width), h = num(body.height);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" ${FONT}>\n<rect width="100%" height="100%" fill="#ffffff"/>\n${body.parts.join('\n')}\n</svg>\n`;
}
