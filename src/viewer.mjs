import { importProject } from './import.mjs';
import { circularGeometry } from './circular.mjs';

const el = id => document.getElementById(id);
const scroll = el('scroll'), canvas = el('canvas'), ctx = canvas.getContext('2d');
const toolbar = el('zoom').closest('.panel-head');
function control(label, input) {
  const wrapper = document.createElement('label');
  wrapper.append(label, input);
  toolbar.append(wrapper);
  return wrapper;
}
const mode = document.createElement('select');
mode.append(new Option('Rectangular', 'rect'), new Option('Circular / fan', 'polar'));
control('Layout', mode);
function range(label, min, max, value) {
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min, max, value });
  return [input, control(label, input)];
}
const [rotation, rotationLabel] = range('Rotation', 0, 360, 0);
const [sweep, sweepLabel] = range('Arc angle', 90, 360, 360);
const lengths = document.createElement('input');
Object.assign(lengths, { type: 'checkbox', checked: true });
const lengthLabel = control('Use branch lengths', lengths);
let project, columns = new Map(), selected = '', matches = [], hits = new Set(), cursor = -1;
let stride = 20, frame = 0, rectTop = 0, geometry;
const polar = () => mode.value === 'polar';

function schedule() {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
}
function syncView() {
  for (const label of [rotationLabel, sweepLabel, lengthLabel]) label.hidden = !polar();
  el('zoom').closest('label').hidden = polar();
  el('zoom').closest('label').style.display = polar() ? 'none' : '';
  scroll.style.overflowY = polar() ? 'hidden' : '';
  el('spacer').style.height = `${polar() ? 0 : (project?.layout.tips.length ?? 0) * stride}px`;
  if (!polar()) scroll.scrollTop = rectTop;
  schedule();
}

function draw() {
  const width = scroll.clientWidth, height = scroll.clientHeight, ratio = devicePixelRatio || 1;
  if (!width || !height) return;
  const w = Math.round(width * ratio), h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!project) return;
  if (polar()) drawCircular(width, height);
  else drawRectangular(width, height);
}

function drawCircular(width, height) {
  geometry ??= circularGeometry(project.layout, { rotation: Number(rotation.value), sweep: Number(sweep.value), branchLengths: lengths.checked });
  const ring = Math.max(1, Math.min(width, height) / 2 - 22);
  const scale = geometry.outerRadius ? Math.max(0, ring - 12) / geometry.outerRadius : 0;
  const cx = width / 2, cy = height / 2;
  const coords = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  ctx.beginPath();
  ctx.strokeStyle = '#60738c';
  ctx.lineWidth = .65;
  for (const p of geometry.points) {
    if (!p.parent) continue;
    ctx.moveTo(...coords(p.parent.radius * scale, p.angle));
    ctx.lineTo(...coords(p.radius * scale, p.angle));
  }
  for (const arc of geometry.arcs) {
    const r = arc.radius * scale;
    ctx.moveTo(...coords(r, arc.start));
    ctx.arc(cx, cy, r, arc.start, arc.end);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = '#bdcbd9';
  ctx.lineWidth = 2;
  ctx.arc(cx, cy, ring, geometry.start, geometry.start + geometry.step * geometry.tips.length);
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = '#b54a04';
  for (const tip of geometry.tips) {
    if (!hits.has(tip.point.node.name)) continue;
    ctx.moveTo(...coords(ring - 3, tip.angle));
    ctx.lineTo(...coords(ring + 4, tip.angle));
  }
  ctx.stroke();
  const active = matches[cursor];
  if (active !== undefined) {
    const tip = geometry.tips[project.tipById.get(active).y];
    ctx.beginPath();
    ctx.fillStyle = '#772900';
    ctx.arc(...coords(ring + 8, tip.angle), 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.fillStyle = '#45596f';
  ctx.font = '12px system-ui';
  ctx.fillText(geometry.mode === 'phylogram' ? 'Input branch lengths' : 'Unit edges', 12, 16);
}

function drawRectangular(width, height) {
  const { nodes, tips, maxX } = project.layout;
  const labelX = Math.floor(width * .62), offset = scroll.scrollTop;
  const x = p => 12 + (maxX ? p.x / maxX : 0) * Math.max(1, labelX - 28);
  const y = p => (p.y + .5) * stride - offset;
  ctx.beginPath(); ctx.strokeStyle = '#60738c'; ctx.lineWidth = 1;
  for (const p of nodes) {
    const py = y(p), px = x(p);
    if (p.parent && py >= 0 && py <= height) { ctx.moveTo(x(p.parent), py); ctx.lineTo(px, py); }
    if (p.children.length) {
      const a = y(p.children[0]), b = y(p.children.at(-1));
      if (b >= 0 && a <= height) { ctx.moveTo(px, Math.max(0, a)); ctx.lineTo(px, Math.min(height, b)); }
    }
  }
  ctx.stroke();
  ctx.font = '12px system-ui'; ctx.textBaseline = 'middle';
  for (let i = Math.floor(offset / stride); i < Math.min(tips.length, Math.ceil((offset + height) / stride)); i += 1) {
    const p = tips[i], name = p.node.name, py = y(p), variant = columns.get(name), hit = hits.has(name);
    if (name === matches[cursor]) { ctx.fillStyle = '#fff0d6'; ctx.fillRect(labelX, py - stride / 2, width - labelX, stride); }
    ctx.fillStyle = hit ? '#b54a04' : variant ? '#287687' : '#a9b5c5';
    ctx.fillRect(labelX + 3, py - Math.min(4, stride / 2), hit ? 10 : 5, Math.min(8, stride));
    if (stride >= 14) { ctx.fillStyle = '#17283d'; ctx.fillText(`${name}${variant ? '  ·  ' + variant : ''}`, labelX + 18, py); }
  }
  ctx.textBaseline = 'alphabetic';
}

function updateCatalog() {
  const query = el('search').value.toLowerCase();
  const entries = [...(project?.annotations.variants ?? [])].filter(([id]) => id === selected || id.toLowerCase().includes(query));
  entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  el('catalog').replaceChildren(new Option('No selection', ''), ...entries.map(([id, tips]) => new Option(`${id} (${tips.length})`, id)));
  el('catalog').value = selected;
}
function selectVariant(id) {
  selected = id; matches = project?.annotations.variants.get(id) ?? []; hits = new Set(matches); cursor = -1;
  el('prev').disabled = el('next').disabled = !matches.length;
  el('match').textContent = id ? `${id}: ${matches.length} matching tips` : 'No variant selected.';
  schedule();
}
function jump(step) {
  if (!matches.length) return;
  cursor = cursor < 0 ? (step > 0 ? 0 : matches.length - 1) : (cursor + step + matches.length) % matches.length;
  const name = matches[cursor];
  if (!polar()) {
    if (stride < 14) { stride = 20; el('zoom').value = stride; syncView(); }
    scroll.scrollTop = (project.tipById.get(name).y + .5) * stride - scroll.clientHeight / 2;
  }
  el('match').textContent = `${selected}: ${cursor + 1} of ${matches.length} · ${name}`;
  schedule();
}

el('import').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try {
    const id = el('id').value, variant = el('variant').value;
    const [tree, table] = await Promise.all([el('tree').files[0].text(), el('table').files[0].text()]);
    const next = importProject(tree, table, id, variant);
    next.tipById = new Map(next.layout.tips.map(point => [point.node.name, point]));
    project = next; geometry = undefined; rectTop = 0;
    const { layout, annotations } = project;
    columns = new Map([...annotations.variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
    el('report').textContent = `${layout.tips.length} tips · ${layout.mode} input layout · ${annotations.unmatched.length} unmatched tips · ${annotations.missing.length} empty variants · ${annotations.unused.length} unused metadata IDs · ${annotations.variants.size} distinct variants`;
    el('search').value = ''; selectVariant(''); updateCatalog(); syncView();
    el('project').hidePopover();
  } catch (error) {
    el('report').textContent = `Import failed: ${error.message}${project ? ' (previous tree retained)' : ''}`;
  } finally { button.disabled = false; }
});

mode.onchange = () => { if (polar()) rectTop = scroll.scrollTop; syncView(); };
for (const input of [rotation, sweep, lengths]) input.oninput = () => { geometry = undefined; schedule(); };
el('search').oninput = updateCatalog;
el('catalog').onchange = event => selectVariant(event.target.value);
el('prev').onclick = () => jump(-1);
el('next').onclick = () => jump(1);
el('zoom').oninput = event => {
  const center = (scroll.scrollTop + scroll.clientHeight / 2) / stride;
  stride = Number(event.target.value);
  syncView();
  scroll.scrollTop = center * stride - scroll.clientHeight / 2;
  schedule();
};
scroll.addEventListener('scroll', schedule, { passive: true });
new ResizeObserver(schedule).observe(scroll);
toolbar.style.flexWrap = 'wrap';
syncView();
