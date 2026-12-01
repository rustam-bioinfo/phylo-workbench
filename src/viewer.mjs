import { importProject } from './import.mjs';

const el = id => document.getElementById(id);
const scroll = el('scroll'), canvas = el('canvas'), ctx = canvas.getContext('2d');
let project, columns = new Map(), selected = '', matches = [], matchSet = new Set(), cursor = -1, stride = 20, frame = 0;

function schedule() {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
}

function draw() {
  const width = scroll.clientWidth, height = scroll.clientHeight, ratio = devicePixelRatio || 1;
  if (!width || !height) return;
  const w = Math.round(width * ratio), h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w; canvas.height = h;
    canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!project) return;
  const { nodes, tips, maxX } = project.layout;
  const labelX = Math.floor(width * .62);
  const x = point => 12 + (maxX ? point.x / maxX : 0) * Math.max(1, labelX - 28);
  const y = point => (point.y + .5) * stride - scroll.scrollTop;
  const first = Math.max(0, Math.floor(scroll.scrollTop / stride));
  const last = Math.min(tips.length, Math.ceil((scroll.scrollTop + height) / stride));
  ctx.strokeStyle = '#60738c';
  ctx.beginPath();
  for (const point of nodes) {
    const px = x(point), py = y(point);
    if (point.parent && py >= 0 && py <= height) { ctx.moveTo(x(point.parent), py); ctx.lineTo(px, py); }
    if (point.children.length) {
      const top = y(point.children[0]), bottom = y(point.children.at(-1));
      if (bottom >= 0 && top <= height) { ctx.moveTo(px, Math.max(top, 0)); ctx.lineTo(px, Math.min(bottom, height)); }
    }
  }
  ctx.stroke();
  ctx.font = '12px system-ui';
  ctx.textBaseline = 'middle';
  for (let i = first; i < last; i += 1) {
    const point = tips[i], name = point.node.name, py = y(point), variant = columns.get(name);
    const hit = matchSet.has(name);
    if (hit && name === matches[cursor]) { ctx.fillStyle = '#fff0d6'; ctx.fillRect(labelX, py - stride / 2, width - labelX, stride); }
    ctx.fillStyle = hit ? '#b54a04' : variant ? '#287687' : '#a9b5c5';
    ctx.fillRect(labelX + 3, py - Math.min(4, stride / 2), hit ? 10 : 5, Math.min(8, stride));
    if (stride >= 14) { ctx.fillStyle = '#17283b'; ctx.fillText(`${name}${variant ? '  ·  ' + variant : ''}`, labelX + 18, py); }
  }
}

function updateCatalog() {
  const query = el('search').value.toLowerCase();
  const entries = [...(project?.annotations.variants ?? [])].filter(([id]) => id === selected || id.toLowerCase().includes(query));
  entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  el('catalog').replaceChildren(new Option('No selection', ''), ...entries.map(([id, tips]) => new Option(`${id} (${tips.length})`, id)));
  el('catalog').value = selected;
}

function resizeRows() { el('spacer').style.height = `${(project?.layout.tips.length ?? 0) * stride}px`; }
function selectVariant(id) {
  selected = id;
  matches = project?.annotations.variants.get(id) ?? [];
  matchSet = new Set(matches);
  cursor = -1;
  el('prev').disabled = el('next').disabled = !matches.length;
  el('match').textContent = id ? `${id}: ${matches.length} matching tips` : 'No variant selected.';
  schedule();
}

function jump(step) {
  if (!matches.length) return;
  cursor = cursor < 0 ? (step > 0 ? 0 : matches.length - 1) : (cursor + step + matches.length) % matches.length;
  const name = matches[cursor];
  const tip = project.tipById.get(name);
  if (stride < 14) { stride = 20; el('zoom').value = stride; resizeRows(); }
  scroll.scrollTop = (tip.y + .5) * stride - scroll.clientHeight / 2;
  el('match').textContent = `${selected}: ${cursor + 1} of ${matches.length} · ${name}`;
  schedule();
}

el('import').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const id = el('id').value, variant = el('variant').value;
    const [tree, table] = await Promise.all([el('tree').files[0].text(), el('table').files[0].text()]);
    const next = importProject(tree, table, id, variant);
    next.tipById = new Map(next.layout.tips.map(point => [point.node.name, point]));
    project = next;
    const { layout, annotations } = project;
    columns = new Map([...annotations.variants].flatMap(([value, ids]) => ids.map(tip => [tip, value])));
    el('report').textContent = `${layout.tips.length} tips · ${layout.mode} · ${annotations.unmatched.length} unmatched tips · ${annotations.missing.length} empty variants · ${annotations.unused.length} unused metadata IDs · ${annotations.variants.size} distinct variants`;
    el('search').value = '';
    selectVariant('');
    updateCatalog();
    resizeRows();
    scroll.scrollTop = 0;
    schedule();
  } catch (error) {
    el('report').textContent = `Import failed: ${error.message}${project ? ' (previous tree retained)' : ''}`;
  } finally { button.disabled = false; }
});

el('search').oninput = updateCatalog;
el('catalog').onchange = event => selectVariant(event.target.value);
el('prev').onclick = () => jump(-1);
el('next').onclick = () => jump(1);
el('zoom').oninput = event => {
  const center = (scroll.scrollTop + scroll.clientHeight / 2) / stride;
  stride = Number(event.target.value);
  resizeRows();
  scroll.scrollTop = center * stride - scroll.clientHeight / 2;
  schedule();
};
scroll.addEventListener('scroll', schedule, { passive: true });
new ResizeObserver(schedule).observe(scroll);
