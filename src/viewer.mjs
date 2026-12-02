import { importProject, previewTableHeaders } from './import.mjs';
import { layoutTree } from './layout.mjs';
import { circularGeometry } from './circular.mjs';
import { findTips } from './tip-search.mjs';
import { ladderize, midpointRoot, parseSupport, niceScaleBar } from './tree-ops.mjs';
import { assignColors, MISSING_COLOR, OTHER_COLOR } from './palette.mjs';
import { hitRect, hitPolar } from './hit-test.mjs';
import { cladeTipIds, cladeTsv, cladeNewick } from './export.mjs';
import { buildSvg } from './svg-export.mjs';
import { serializeState, parseState } from './state.mjs';

const el = id => document.getElementById(id);
const scroll = el('scroll'), canvas = el('canvas'), ctx = canvas.getContext('2d');
const toolbar = el('zoom').closest('.panel-head');
toolbar.style.flexWrap = 'wrap';
function control(text, input) {
  const label = document.createElement('label');
  label.append(text, input); toolbar.append(label);
  return label;
}
function range(text, min, max, value) {
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min, max, value });
  return [input, control(text, input)];
}
const mode = document.createElement('select');
mode.append(new Option('Rectangular', 'rect'), new Option('Circular / fan', 'polar'));
control('Layout', mode);
const ladderSelect = document.createElement('select');
ladderSelect.append(new Option('Input order', 'none'), new Option('Ladderize down', 'desc'), new Option('Ladderize up', 'asc'));
control('Order', ladderSelect);
const midpointToggle = document.createElement('input');
Object.assign(midpointToggle, { type: 'checkbox', checked: false });
control('Midpoint root', midpointToggle);
const supportToggle = document.createElement('input');
Object.assign(supportToggle, { type: 'checkbox', checked: false });
control('Support', supportToggle);
const supportMin = document.createElement('input');
Object.assign(supportMin, { type: 'number', value: '70', step: 'any', style: 'width: 64px' });
const supportMinLabel = control('Min support', supportMin);
const [rotation, rotationLabel] = range('Rotation', 0, 360, 0);
const [sweep, sweepLabel] = range('Arc angle', 90, 360, 360);
const [widthZoom, widthLabel] = range('Branch width', 1, 16, 1);
widthZoom.step = '0.1';
const lengths = document.createElement('input');
Object.assign(lengths, { type: 'checkbox', checked: true });
const lengthLabel = control('Use branch lengths', lengths);
function toolButton(text) {
  const button = document.createElement('button');
  button.type = 'button'; button.textContent = text; button.disabled = true;
  toolbar.append(button);
  return button;
}
const fitButton = toolButton('Fit tree');
const svgButton = toolButton('Export SVG');
const saveButton = toolButton('Save workspace');
const loadButton = toolButton('Load workspace');
const stateInput = document.createElement('input');
Object.assign(stateInput, { type: 'file', accept: '.json,application/json', hidden: true });
toolbar.append(stateInput);
const zoom = el('zoom');
zoom.min = '0.001'; zoom.max = '80'; zoom.step = 'any';

const selectionBox = document.querySelector('.selection');
const pinBar = document.createElement('div');
pinBar.className = 'pin-bar';
const pinButton = document.createElement('button');
pinButton.type = 'button'; pinButton.textContent = 'Pin variant'; pinButton.disabled = true;
const clearPinsButton = document.createElement('button');
clearPinsButton.type = 'button'; clearPinsButton.textContent = 'Clear pins'; clearPinsButton.disabled = true;
pinBar.append(pinButton, clearPinsButton);
selectionBox.append(pinBar);

const sidebar = document.querySelector('.variants');
const trackBox = document.createElement('div');
trackBox.className = 'track-box';
const trackTitle = document.createElement('strong');
trackTitle.textContent = 'Metadata tracks';
const trackList = document.createElement('div');
trackList.className = 'track-list';
trackBox.append(trackTitle, trackList);

const legendBox = document.createElement('div');
legendBox.className = 'legend-box';
const legendTitle = document.createElement('strong');
legendTitle.textContent = 'Color legend';
const legendList = document.createElement('div');
legendList.className = 'legend-list';
legendBox.append(legendTitle, legendList);

const tipSearchLabel = document.createElement('label');
const tipSearch = document.createElement('input');
Object.assign(tipSearch, { id: 'tip-search', type: 'search', placeholder: 'Find genome / tip ID' });
tipSearchLabel.append('Find tip ID', tipSearch);
const tipStatus = document.createElement('p');
tipStatus.id = 'tip-status';
tipStatus.setAttribute('role', 'status');
tipStatus.textContent = 'Enter a tip ID to jump.';
const tipResults = document.createElement('select');
tipResults.id = 'tip-results';
tipResults.size = 5;
sidebar.append(trackBox, legendBox, tipSearchLabel, tipStatus, tipResults);

const inspector = document.createElement('div');
inspector.className = 'inspector';
inspector.hidden = true;
scroll.parentElement.append(inspector);

const polar = () => mode.value === 'polar';
const rect = { x: 0, top: 0, width: 1, stride: 20, fit: false };
const circle = { x: 0, y: 0, scale: 1 };
let project, geometry, circularPath = null, frame = 0, drag, downAt = null, selected = '', matches = [], hits = new Set(), cursor = -1, focusedTip = '';
let variantsByTip = new Map(), tipsById = new Map();
let activeTracks = [], trackColors = new Map(), trackCache = [], pinnedVariants = [], pinColorMap = null, selection = null;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const formatNumber = n => String(Number(n.toPrecision(6)));

async function populateColumns(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const { headers } = previewTableHeaders(text);
    const idSelect = el('id'), variantSelect = el('variant');
    idSelect.replaceChildren(...headers.map(h => new Option(h, h)));
    variantSelect.replaceChildren(...headers.map(h => new Option(h, h)));
    const defaultId = headers.find(h => /^(id|tip|genome|accession|sample|strain|name)$/i.test(h)) ?? headers[0];
    const defaultVariant = headers.find(h => h !== defaultId && /^(variant|allele|cluster|lineage|type|group)$/i.test(h))
      ?? headers.find(h => h !== defaultId)
      ?? headers[0];
    idSelect.value = defaultId;
    variantSelect.value = defaultVariant;
  } catch (error) {
    el('report').textContent = `Table header error: ${error.message}`;
  }
}

function renderAudit(annotations) {
  const audit = el('audit'), summary = el('audit-summary'), body = el('audit-body');
  const groups = [
    ['Unmatched tips', annotations.unmatched],
    ['Empty variants', annotations.missing],
    ['Unused metadata IDs', annotations.unused]
  ];
  const totalIssues = groups.reduce((sum, [, items]) => sum + items.length, 0);
  audit.hidden = false;
  summary.textContent = totalIssues
    ? `Import audit (${totalIssues} items to review)`
    : 'Import audit (all tips matched with non-empty variants)';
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

function buildTrackColors() {
  trackColors = new Map();
  if (!project) return;
  for (const col of project.metadata.columns) {
    const map = project.metadata.valuesByColumn.get(col);
    const sorted = [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([v]) => v);
    trackColors.set(col, assignColors(sorted));
  }
}

function rebuildTrackCache() {
  if (!project || !activeTracks.length) { trackCache = []; return; }
  const { tips } = project.layout;
  const byTip = project.metadata.byTip;
  trackCache = activeTracks.map(col => {
    const colorMap = trackColors.get(col) ?? new Map();
    const runsByColor = new Map();
    let runColor = null, runStart = 0, runCount = 0;
    const flush = () => {
      if (!runCount) return;
      let list = runsByColor.get(runColor);
      if (!list) { list = []; runsByColor.set(runColor, list); }
      list.push({ start: runStart, count: runCount });
    };
    for (let i = 0; i < tips.length; i += 1) {
      const val = byTip.get(tips[i].node.name)?.[col];
      const color = val ? (colorMap.get(val) ?? MISSING_COLOR) : MISSING_COLOR;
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
    return { col, runsByColor };
  });
}

function renderTracks() {
  if (!project) { trackList.replaceChildren(); return; }
  trackList.replaceChildren(...project.metadata.columns.map(col => {
    const label = document.createElement('label');
    label.className = 'track-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = activeTracks.includes(col);
    cb.onchange = () => {
      if (cb.checked) {
        if (!activeTracks.includes(col)) activeTracks.push(col);
      } else {
        activeTracks = activeTracks.filter(c => c !== col);
      }
      rebuildTrackCache();
      renderLegend();
      schedule();
    };
    label.append(cb, col);
    return label;
  }));
}

function renderLegend() {
  pinColorMap = pinnedVariants.length ? assignColors(pinnedVariants) : null;
  const items = [];
  if (pinnedVariants.length) {
    for (const v of pinnedVariants) {
      items.push([`Pinned: ${v}`, pinColorMap.get(v)]);
    }
  } else if (activeTracks.length) {
    const primary = activeTracks[0];
    const colorMap = trackColors.get(primary) ?? new Map();
    let count = 0;
    for (const [val, color] of colorMap) {
      if (count >= 10) break;
      items.push([`${primary}: ${val}`, color]);
      count += 1;
    }
  }
  legendList.replaceChildren(...items.map(([text, color]) => {
    const row = document.createElement('div');
    row.className = 'legend-item';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = color;
    const label = document.createElement('span');
    label.textContent = text;
    row.append(sw, label);
    return row;
  }));
  if (!items.length) {
    const empty = document.createElement('span');
    empty.textContent = 'No active tracks or pins.';
    legendList.replaceChildren(empty);
  }
  clearPinsButton.disabled = !pinnedVariants.length;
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
    if (/\.(nwk|newick|tree|treefile)$/.test(lower)) {
      assignFile(el('tree'), file); assigned = true;
    } else if (/\.(tsv|csv|txt)$/.test(lower)) {
      assignFile(el('table'), file); await populateColumns(file); assigned = true;
    }
  }
  if (assigned) el('project').showPopover();
});

function clearSelection() {
  selection = null; focusedTip = ''; inspector.hidden = true; inspector.replaceChildren();
  schedule();
}

function rebuildLayout() {
  if (!project) return;
  let tree = project.root;
  if (midpointToggle.checked) tree = midpointRoot(tree);
  if (ladderSelect.value !== 'none') tree = ladderize(tree, ladderSelect.value);
  project.layout = layoutTree(tree);
  tipsById = new Map(project.layout.tips.map(point => [point.node.name, point]));
  geometry = undefined; circularPath = null;
  rebuildTrackCache();
  clearSelection();
  syncRows(rect.top);
  updateTipSearch();
  schedule();
}

function ensureGeometry() {
  if (!geometry) {
    geometry = circularGeometry(project.layout, {
      rotation: Number(rotation.value),
      sweep: Number(sweep.value),
      branchLengths: lengths.checked
    });
    const path = new Path2D();
    const scaleR = geometry.outerRadius ? 1 / geometry.outerRadius : 0;
    for (const p of geometry.points) {
      if (!p.parent) continue;
      const r0 = p.parent.radius * scaleR, r1 = p.radius * scaleR;
      const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
      path.moveTo(r0 * cos, r0 * sin);
      path.lineTo(r1 * cos, r1 * sin);
    }
    for (const arc of geometry.arcs) {
      const r = arc.radius * scaleR;
      path.moveTo(r * Math.cos(arc.start), r * Math.sin(arc.start));
      path.arc(0, 0, r, arc.start, arc.end);
    }
    circularPath = path;
  }
  return geometry;
}
function schedule() {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
}
function syncRows(top = rect.top) {
  el('spacer').style.height = `${polar() ? 0 : (project?.layout.tips.length ?? 0) * rect.stride}px`;
  if (!polar()) { scroll.scrollTop = top; rect.top = scroll.scrollTop; }
}
function syncMode() {
  rotationLabel.hidden = sweepLabel.hidden = lengthLabel.hidden = !polar();
  widthLabel.hidden = polar();
  supportMinLabel.hidden = polar() || !supportToggle.checked;
  zoom.closest('label').style.display = polar() ? 'none' : '';
  document.querySelector('.track-head').hidden = polar();
  document.querySelector('.track-head').style.display = polar() ? 'none' : '';
  scroll.style.overflowY = polar() ? 'hidden' : '';
  syncRows(); schedule();
}
function fitRect() {
  if (!project || polar()) return;
  rect.stride = Math.min(20, scroll.clientHeight / project.layout.tips.length);
  rect.x = rect.top = 0; rect.width = 1; rect.fit = true;
  zoom.value = rect.stride; widthZoom.value = 1; syncRows(0);
}
fitButton.onclick = () => {
  if (polar()) Object.assign(circle, { x: 0, y: 0, scale: 1 });
  else fitRect();
  schedule();
};

function rectFrame(w) {
  const { maxX } = project.layout;
  const gutter = Math.floor(w * .62), offset = scroll.scrollTop, stride = rect.stride;
  const spanX = Math.max(1, gutter - 28) * rect.width;
  return {
    gutter, offset, stride, spanX, maxX,
    xOf: p => 12 + rect.x + (maxX ? p.x / maxX : 0) * spanX,
    yOf: row => (row + .5) * stride - offset,
    rowAt: py => (py + offset) / stride
  };
}
function circularFrame(w, h) {
  const geom = ensureGeometry();
  const trackCount = activeTracks.length, ringGap = 7;
  const base = Math.max(12, Math.min(w, h) / 2 - 22 - trackCount * ringGap);
  const ring = base * circle.scale, branchRadius = (base - 10) * circle.scale;
  const cx = w / 2 + circle.x, cy = h / 2 + circle.y;
  const radius = r => geom.outerRadius ? r / geom.outerRadius * branchRadius : 0;
  const outerRing = ring + (trackCount ? 4 + trackCount * ringGap : 2);
  return { geom, trackCount, ringGap, ring, branchRadius, cx, cy, radius, outerRing };
}

function focusTip(id) {
  const tip = tipsById.get(id);
  if (!tip) return;
  focusedTip = id;
  if (!polar()) {
    rect.stride = Math.max(20, rect.stride); rect.fit = false; zoom.value = rect.stride;
    syncRows((tip.y + .5) * rect.stride - scroll.clientHeight / 2);
  } else {
    const f = circularFrame(scroll.clientWidth, scroll.clientHeight);
    const { angle } = f.geom.tips[tip.y];
    circle.x = -f.ring * Math.cos(angle);
    circle.y = -f.ring * Math.sin(angle);
  }
  schedule();
}

function drawScaleBar(x0, y0, pixelsPerUnit, maxX) {
  const unit = niceScaleBar(maxX);
  const px = unit * pixelsPerUnit;
  if (!unit || !Number.isFinite(px) || px < 8) return;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillRect(x0 - 6, y0 - 20, Math.max(px + 12, 56), 26);
  ctx.strokeStyle = '#17283b';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x0, y0 - 4); ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + px, y0); ctx.lineTo(x0 + px, y0 - 4);
  ctx.stroke();
  ctx.font = '11px system-ui';
  ctx.fillStyle = '#17283b';
  ctx.fillText(String(unit), x0, y0 - 7);
  ctx.restore();
}

function draw() {
  const w = scroll.clientWidth, h = scroll.clientHeight, dpr = devicePixelRatio || 1;
  if (!w || !h) return;
  const pixelsX = Math.round(w * dpr), pixelsY = Math.round(h * dpr);
  if (canvas.width !== pixelsX || canvas.height !== pixelsY) { canvas.width = pixelsX; canvas.height = pixelsY; }
  canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  if (project) (polar() ? drawCircular : drawRectangular)(w, h);
}
function drawCircular(w, h) {
  const { geom, trackCount, ringGap, ring, branchRadius, cx, cy, outerRing } = circularFrame(w, h);
  const xy = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  if (circularPath && branchRadius > 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(branchRadius, branchRadius);
    ctx.strokeStyle = '#60738c';
    ctx.lineWidth = 0.7 / branchRadius;
    ctx.stroke(circularPath);
    ctx.restore();
  }

  if (trackCount) {
    ctx.lineWidth = 4.5;
    for (let t = 0; t < trackCount; t += 1) {
      const rTrack = ring + 4 + t * ringGap;
      for (const [color, runs] of trackCache[t].runsByColor) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (const run of runs) {
          const a0 = geom.start + run.start * geom.step;
          const a1 = geom.start + (run.start + run.count) * geom.step;
          ctx.moveTo(cx + rTrack * Math.cos(a0), cy + rTrack * Math.sin(a0));
          ctx.arc(cx, cy, rTrack, a0, a1);
        }
        ctx.stroke();
      }
    }
  } else {
    ctx.beginPath(); ctx.strokeStyle = '#bdcbd9'; ctx.lineWidth = 2;
    ctx.arc(cx, cy, ring, geom.start, geom.start + geom.step * geom.tips.length); ctx.stroke();
  }

  if (pinnedVariants.length && pinColorMap) {
    ctx.lineWidth = 1.6;
    for (const v of pinnedVariants) {
      const ids = project.annotations.variants.get(v) ?? [];
      ctx.beginPath(); ctx.strokeStyle = pinColorMap.get(v);
      for (const id of ids) {
        const { angle } = geom.tips[tipsById.get(id).y];
        ctx.moveTo(...xy(outerRing - 2, angle)); ctx.lineTo(...xy(outerRing + 5, angle));
      }
      ctx.stroke();
    }
  } else {
    ctx.beginPath(); ctx.strokeStyle = '#b54a04'; ctx.lineWidth = 1.4;
    for (const id of matches) {
      const { angle } = geom.tips[tipsById.get(id).y];
      ctx.moveTo(...xy(outerRing - 2, angle)); ctx.lineTo(...xy(outerRing + 5, angle));
    }
    ctx.stroke();
  }
  if (selection) {
    const a0 = geom.tips[selection.minY].angle - geom.step / 2;
    const a1 = geom.tips[selection.maxY].angle + geom.step / 2;
    ctx.beginPath(); ctx.strokeStyle = '#227b99'; ctx.lineWidth = 3;
    ctx.arc(cx, cy, outerRing + 14, a0, a1); ctx.stroke();
  }
  const activeId = focusedTip || (cursor >= 0 ? matches[cursor] : '');
  if (activeId && tipsById.has(activeId)) {
    const { angle } = geom.tips[tipsById.get(activeId).y];
    ctx.beginPath(); ctx.fillStyle = '#772900'; ctx.arc(...xy(outerRing + 9, angle), 4, 0, 2 * Math.PI); ctx.fill();
  }
  ctx.font = '12px system-ui'; ctx.fillStyle = '#45596f';
  ctx.fillText(geom.mode === 'phylogram' ? 'Input branch lengths' : 'Unit edges', 12, 16);
  if (geom.mode === 'phylogram' && geom.outerRadius > 0) {
    drawScaleBar(14, h - 14, branchRadius / geom.outerRadius, geom.outerRadius);
  }
}
function drawRectangular(w, h) {
  const { nodes, tips, maxX, mode: layoutMode } = project.layout;
  const f = rectFrame(w);
  const { gutter, offset, stride, spanX, xOf: x, yOf } = f;
  const y = p => yOf(p.y);
  const showSupport = supportToggle.checked && stride >= 10;
  const minSup = Number(supportMin.value);
  const supportLabels = [];
  if (selection) {
    const top = yOf(selection.minY) - stride / 2, bottom = yOf(selection.maxY) + stride / 2;
    ctx.fillStyle = 'rgba(34, 123, 153, 0.12)';
    ctx.fillRect(0, top, w, bottom - top);
  }
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, gutter, h); ctx.clip();
  ctx.beginPath(); ctx.strokeStyle = '#60738c'; ctx.lineWidth = 1;
  if (nodes.length) {
    const stack = [nodes[0]];
    while (stack.length) {
      const p = stack.pop();
      const minYpx = yOf(p.minY), maxYpx = yOf(p.maxY);
      if (maxYpx < 0 || minYpx > h) continue;
      const px = x(p), py = y(p);
      if (p.parent && py >= 0 && py <= h) { ctx.moveTo(x(p.parent), py); ctx.lineTo(px, py); }
      if (p.children.length) {
        if (maxYpx - minYpx < 0.75) continue;
        const a = y(p.children[0]), b = y(p.children.at(-1));
        if (b >= 0 && a <= h) { ctx.moveTo(px, Math.max(0, a)); ctx.lineTo(px, Math.min(h, b)); }
        if (showSupport && py >= 0 && py <= h) {
          const val = parseSupport(p.node.name);
          if (val !== null && (!Number.isFinite(minSup) || val >= minSup)) {
            supportLabels.push([p.node.name, px + 3, py - 3]);
          }
        }
        for (let i = p.children.length; i > 0; i -= 1) stack.push(p.children[i - 1]);
      }
    }
  }
  ctx.stroke();
  if (supportLabels.length) {
    ctx.font = '10px system-ui'; ctx.fillStyle = '#45596f';
    for (const [text, sx, sy] of supportLabels) ctx.fillText(text, sx, sy);
  }
  if (layoutMode === 'phylogram' && maxX > 0) {
    drawScaleBar(14, h - 14, spanX / maxX, maxX);
  }
  ctx.restore();
  ctx.font = '12px system-ui'; ctx.textBaseline = 'middle';
  const activeId = focusedTip || (cursor >= 0 ? matches[cursor] : '');
  const trackStripW = 10, trackGap = 2;
  const stripsTotal = trackCache.length * (trackStripW + trackGap);
  const textX = gutter + 22 + stripsTotal;
  const first = Math.max(0, Math.floor(offset / stride));
  const last = Math.min(tips.length, Math.ceil((offset + h) / stride));
  if (trackCache.length) {
    const cellPad = stride >= 3 ? 1 : 0;
    for (let t = 0; t < trackCache.length; t += 1) {
      const tx = gutter + 21 + t * (trackStripW + trackGap);
      for (const [color, runs] of trackCache[t].runsByColor) {
        ctx.fillStyle = color;
        for (const run of runs) {
          const end = run.start + run.count;
          if (end <= first || run.start >= last) continue;
          const s = Math.max(run.start, first), e = Math.min(end, last);
          ctx.fillRect(tx, s * stride - offset, trackStripW, Math.max(1, (e - s) * stride - cellPad));
        }
      }
    }
  }
  for (let i = first; i < last; i += 1) {
    const p = tips[i], id = p.node.name, py = y(p), variant = variantsByTip.get(id);
    const pinColor = pinColorMap && variant ? pinColorMap.get(variant) : null;
    const hit = hits.has(id) || Boolean(pinColor), active = id === activeId;
    if (stride < 2 && !hit && !active) continue;
    if (active && stride >= 2) { ctx.fillStyle = '#fff0d6'; ctx.fillRect(gutter, py - stride / 2, w - gutter, stride); }
    ctx.fillStyle = active ? '#772900' : pinColor ? pinColor : hits.has(id) ? '#b54a04' : variant ? '#287687' : '#a9b5c5';
    const markerHeight = (hit || active) ? Math.max(2, Math.min(8, stride)) : Math.min(8, stride);
    ctx.fillRect(gutter + 3, py - markerHeight / 2, active ? 16 : hit ? 10 : 5, markerHeight);
    if (stride >= 14) { ctx.fillStyle = '#17283d'; ctx.fillText(`${id}${variant ? ' · ' + variant : ''}`, textX, py); }
  }
  ctx.textBaseline = 'alphabetic';
}

function setStride(value, anchor) {
  const row = (scroll.scrollTop + anchor) / rect.stride;
  rect.stride = value; rect.fit = false; zoom.value = value;
  syncRows(row * value - anchor); schedule();
}
function setWidth(value, anchor) {
  rect.x = anchor - 12 - (anchor - 12 - rect.x) * value / rect.width;
  rect.width = value; rect.fit = false; widthZoom.value = value; schedule();
}
scroll.addEventListener('wheel', event => {
  if (!project || (!polar() && !event.ctrlKey && !event.shiftKey)) return;
  event.preventDefault();
  const bounds = scroll.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1;
  const factor = Math.exp(clamp(-event.deltaY * units * .003, -.6, .6));
  if (polar()) {
    const next = clamp(circle.scale * factor, .25, 32), ratio = next / circle.scale;
    const ax = x - scroll.clientWidth / 2, ay = y - scroll.clientHeight / 2;
    circle.x = ax - (ax - circle.x) * ratio; circle.y = ay - (ay - circle.y) * ratio; circle.scale = next;
  } else if (event.shiftKey) setWidth(clamp(rect.width * factor, 1, 16), x);
  else setStride(clamp(rect.stride * factor, Math.min(.001, rect.stride), 80), y);
  schedule();
}, { passive: false });
scroll.addEventListener('pointerdown', event => {
  downAt = { x: event.clientX, y: event.clientY };
  if (!project || event.pointerType !== 'mouse' || event.button !== 0 || event.target !== el('spacer') && event.offsetX >= scroll.clientWidth) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, polar: polar(), left: polar() ? circle.x : rect.x, top: polar() ? circle.y : scroll.scrollTop };
  scroll.setPointerCapture(event.pointerId);
});
scroll.addEventListener('pointermove', event => {
  if (!drag || drag.id !== event.pointerId) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (drag.polar) { circle.x = drag.left + dx; circle.y = drag.top + dy; }
  else { rect.x = drag.left + dx; rect.fit = false; scroll.scrollTop = drag.top - dy; rect.top = scroll.scrollTop; }
  schedule();
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) scroll.addEventListener(name, () => { drag = undefined; });
scroll.addEventListener('scroll', () => { if (!polar()) rect.top = scroll.scrollTop; schedule(); }, { passive: true });
new ResizeObserver(() => { if (rect.fit && !polar()) fitRect(); schedule(); }).observe(scroll);

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
function actionButton(text, onclick) {
  const button = document.createElement('button');
  button.type = 'button'; button.textContent = text; button.onclick = () => onclick(button);
  return button;
}
function renderInspector(hit) {
  const point = hit.point, isTip = hit.kind === 'tip';
  const ids = cladeTipIds(point);
  const head = document.createElement('div');
  head.className = 'inspector-head';
  const title = document.createElement('span');
  title.textContent = isTip ? ids[0] : `Clade: ${ids.length} tips`;
  head.append(title, actionButton('Close', clearSelection));
  const list = document.createElement('dl');
  const add = (key, value) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = key; dd.textContent = value; list.append(dt, dd);
  };
  if (isTip) {
    add(project.layout.mode === 'phylogram' ? 'Root-to-tip distance' : 'Root-to-tip edges', formatNumber(point.x));
    const row = project.metadata.byTip.get(ids[0]);
    if (row) for (const [key, value] of Object.entries(row)) add(key, value === '' ? '(empty)' : value);
    else add('Metadata', 'No matching row');
  } else {
    if (point.node.name) add('Node label', point.node.name);
    add('Tips', String(ids.length));
    const counts = new Map();
    let none = 0;
    for (const id of ids) {
      const v = variantsByTip.get(id);
      if (v) counts.set(v, (counts.get(v) ?? 0) + 1); else none += 1;
    }
    const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([v, n]) => `${v} (${n})`);
    if (none) top.push(`no variant (${none})`);
    add(`${project.variantColumn} (top)`, top.join(', ') || 'none');
  }
  const actions = document.createElement('div');
  actions.className = 'inspector-actions';
  actions.append(actionButton(isTip ? 'Copy ID' : 'Copy tip IDs', async button => {
    const label = button.textContent;
    try { await navigator.clipboard.writeText(ids.join('\n')); button.textContent = 'Copied'; }
    catch { button.textContent = 'Copy failed'; }
    setTimeout(() => { button.textContent = label; }, 1200);
  }));
  if (!isTip) {
    const headers = [project.idColumn, ...project.metadata.columns];
    actions.append(
      actionButton('Download TSV', () => download(`clade_${ids.length}_tips.tsv`, cladeTsv(headers, project.metadata.byTip, ids), 'text/tab-separated-values')),
      actionButton('Download Newick', () => download(`clade_${ids.length}_tips.nwk`, `${cladeNewick(point)}\n`, 'text/plain'))
    );
  }
  inspector.replaceChildren(head, list, actions);
  inspector.hidden = false;
}
function inspect(hit) {
  selection = hit.point;
  focusedTip = hit.kind === 'tip' ? hit.point.node.name : '';
  renderInspector(hit);
  schedule();
}
scroll.addEventListener('click', event => {
  if (!project) return;
  if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 4) return;
  const bounds = scroll.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  if (x >= scroll.clientWidth) return;
  let hit;
  if (polar()) {
    const f = circularFrame(scroll.clientWidth, scroll.clientHeight);
    hit = hitPolar(f.geom, { cx: f.cx, cy: f.cy, radius: f.radius, ring: f.ring, outer: f.outerRing + 10 }, x, y);
  } else {
    hit = hitRect(project.layout, rectFrame(scroll.clientWidth), x, y);
  }
  if (hit) inspect(hit); else clearSelection();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && selection) clearSelection(); });

function legendGroups() {
  const groups = [];
  if (pinnedVariants.length && pinColorMap) {
    groups.push({ title: 'Pinned variants', items: pinnedVariants.map(v => ({ label: v, color: pinColorMap.get(v) })) });
  }
  for (const col of activeTracks) {
    const entries = [...(trackColors.get(col) ?? new Map())];
    const items = entries.slice(0, 10).map(([label, color]) => ({ label, color }));
    if (entries.length > 10) items.push({ label: `${entries.length - 10} other values`, color: OTHER_COLOR });
    items.push({ label: 'missing', color: MISSING_COLOR });
    groups.push({ title: col, items });
  }
  return groups;
}
function svgTracks() {
  const tracks = [];
  if (pinnedVariants.length && pinColorMap) {
    tracks.push({
      name: 'Pinned variants',
      colorOf: id => { const v = variantsByTip.get(id); return v && pinColorMap.has(v) ? pinColorMap.get(v) : MISSING_COLOR; }
    });
  }
  for (const name of activeTracks) {
    const colorMap = trackColors.get(name) ?? new Map();
    tracks.push({
      name,
      colorOf: id => { const v = project.metadata.byTip.get(id)?.[name]; return v ? (colorMap.get(v) ?? MISSING_COLOR) : MISSING_COLOR; }
    });
  }
  return tracks;
}
function exportSvg() {
  if (!project) return;
  const svg = buildSvg({
    layout: project.layout,
    geometry: polar() ? ensureGeometry() : undefined,
    mode: mode.value,
    tracks: svgTracks(),
    legend: legendGroups(),
    support: { show: supportToggle.checked, min: Number(supportMin.value) }
  });
  download('phylo-workbench_tree.svg', svg, 'image/svg+xml');
}
function saveWorkspace() {
  if (!project) return;
  const state = {
    idColumn: project.idColumn,
    variantColumn: project.variantColumn,
    tracks: activeTracks,
    pinned: pinnedVariants,
    selectedVariant: selected,
    view: {
      layout: mode.value,
      order: ladderSelect.value,
      midpoint: midpointToggle.checked,
      support: supportToggle.checked,
      minSupport: Number(supportMin.value),
      rotation: Number(rotation.value),
      sweep: Number(sweep.value),
      useLengths: lengths.checked,
      stride: rect.stride,
      width: rect.width,
      circleScale: circle.scale
    }
  };
  download('phylo-workbench_workspace.json', serializeState(state), 'application/json');
}
function applyWorkspace(text) {
  if (!project) throw new Error('Load a tree and metadata table first');
  const s = parseState(text);
  const v = s.view;
  const known = new Set(project.metadata.columns);
  activeTracks = s.tracks.filter(col => known.has(col));
  pinnedVariants = s.pinned.filter(value => project.annotations.variants.has(value));
  mode.value = v.layout; ladderSelect.value = v.order; midpointToggle.checked = v.midpoint;
  supportToggle.checked = v.support; supportMin.value = String(v.minSupport);
  rotation.value = String(v.rotation); sweep.value = String(v.sweep); lengths.checked = v.useLengths;
  Object.assign(rect, { x: 0, top: 0, width: v.width, stride: v.stride, fit: false });
  Object.assign(circle, { x: 0, y: 0, scale: v.circleScale });
  zoom.value = String(v.stride); widthZoom.value = String(v.width);
  renderTracks(); renderLegend(); rebuildLayout();
  const variant = project.annotations.variants.has(s.selectedVariant) ? s.selectedVariant : '';
  selectVariant(variant); updateCatalog(); syncMode();
  const notes = [];
  if (s.idColumn && (s.idColumn !== project.idColumn || s.variantColumn !== project.variantColumn)) {
    notes.push(`saved with columns ${s.idColumn} and ${s.variantColumn}`);
  }
  if (s.tracks.length > activeTracks.length) notes.push(`${s.tracks.length - activeTracks.length} unknown tracks skipped`);
  if (s.pinned.length > pinnedVariants.length) notes.push(`${s.pinned.length - pinnedVariants.length} unknown pins skipped`);
  el('report').textContent = `Workspace applied${notes.length ? ` (${notes.join('; ')})` : ''}`;
}
svgButton.onclick = exportSvg;
saveButton.onclick = saveWorkspace;
loadButton.onclick = () => stateInput.click();
stateInput.addEventListener('change', async () => {
  const file = stateInput.files[0];
  stateInput.value = '';
  if (!file) return;
  try { applyWorkspace(await file.text()); }
  catch (error) { el('report').textContent = `Workspace load failed: ${error.message}`; }
});

function updateTipSearch() {
  if (!project) { tipResults.replaceChildren(); tipStatus.textContent = 'Enter a tip ID to jump.'; return; }
  const { results, total } = findTips(project.layout.tips, tipSearch.value);
  tipResults.replaceChildren(...results.map(tip => {
    const id = tip.node.name, variant = variantsByTip.get(id);
    return new Option(variant ? `${id} · ${variant}` : id, id);
  }));
  tipStatus.textContent = !tipSearch.value.trim()
    ? 'Enter a tip ID to jump.'
    : total ? `Showing ${results.length} of ${total} matching tips` : 'No matching tips.';
}

function updateCatalog() {
  const query = el('search').value.toLowerCase();
  const entries = [...(project?.annotations.variants ?? [])].filter(([id]) => id === selected || id.toLowerCase().includes(query));
  entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  el('catalog').replaceChildren(new Option('No selection', ''), ...entries.map(([id, ids]) => new Option(`${id} (${ids.length})`, id)));
  el('catalog').value = selected;
}
function selectVariant(id) {
  selected = id; matches = project?.annotations.variants.get(id) ?? []; hits = new Set(matches); cursor = -1; focusedTip = '';
  el('prev').disabled = el('next').disabled = !matches.length;
  pinButton.disabled = !id;
  el('match').textContent = id ? `${id}: ${matches.length} matching tips` : 'No variant selected.';
  schedule();
}
function jump(step) {
  if (!matches.length) return;
  cursor = cursor < 0 ? (step > 0 ? 0 : matches.length - 1) : (cursor + step + matches.length) % matches.length;
  const id = matches[cursor];
  focusTip(id);
  el('match').textContent = `${selected}: ${cursor + 1} of ${matches.length} · ${id}`;
}
pinButton.onclick = () => {
  if (!selected) return;
  if (!pinnedVariants.includes(selected) && pinnedVariants.length < 10) pinnedVariants.push(selected);
  renderLegend(); schedule();
};
clearPinsButton.onclick = () => {
  pinnedVariants = []; renderLegend(); schedule();
};
el('table').addEventListener('change', event => populateColumns(event.target.files[0]));
el('import').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try {
    const id = el('id').value.trim(), variant = el('variant').value.trim();
    const [tree, table] = await Promise.all([el('tree').files[0].text(), el('table').files[0].text()]);
    project = importProject(tree, table, id, variant); geometry = undefined; circularPath = null; focusedTip = '';
    selection = null; inspector.hidden = true; inspector.replaceChildren();
    ladderSelect.value = 'none'; midpointToggle.checked = false;
    activeTracks = [variant]; pinnedVariants = [];
    buildTrackColors(); rebuildTrackCache(); renderTracks(); renderLegend();
    const { layout, annotations } = project;
    tipsById = new Map(layout.tips.map(point => [point.node.name, point]));
    variantsByTip = new Map([...annotations.variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
    Object.assign(rect, { x: 0, top: 0, width: 1, stride: 20, fit: false });
    Object.assign(circle, { x: 0, y: 0, scale: 1 }); zoom.value = 20; widthZoom.value = 1;
    el('report').textContent = `${layout.tips.length} tips · ${layout.mode} input layout · ${annotations.unmatched.length} unmatched tips · ${annotations.missing.length} empty variants · ${annotations.unused.length} unused metadata IDs · ${annotations.variants.size} distinct variants`;
    renderAudit(annotations);
    el('search').value = ''; tipSearch.value = ''; selectVariant(''); updateCatalog(); updateTipSearch(); syncMode();
    fitButton.disabled = svgButton.disabled = saveButton.disabled = loadButton.disabled = false;
    el('project').hidePopover();
  } catch (error) {
    el('report').textContent = `Import failed: ${error.message}${project ? ' (previous tree retained)' : ''}`;
  } finally { button.disabled = false; }
});
mode.onchange = () => { drag = undefined; syncMode(); if (rect.fit && !polar()) fitRect(); };
ladderSelect.onchange = rebuildLayout;
midpointToggle.onchange = rebuildLayout;
supportToggle.onchange = () => { syncMode(); };
supportMin.oninput = () => { schedule(); };
for (const input of [rotation, sweep, lengths]) input.oninput = () => { geometry = undefined; circularPath = null; schedule(); };
widthZoom.oninput = () => setWidth(Number(widthZoom.value), scroll.clientWidth * .31);
zoom.oninput = () => setStride(Number(zoom.value), scroll.clientHeight / 2);
el('search').oninput = updateCatalog;
el('catalog').onchange = event => selectVariant(event.target.value);
tipSearch.oninput = updateTipSearch;
tipResults.onchange = event => { if (event.target.value) focusTip(event.target.value); };
el('prev').onclick = () => jump(-1); el('next').onclick = () => jump(1);
renderLegend();
syncMode();
