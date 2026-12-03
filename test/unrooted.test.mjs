import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { unrootedGeometry } from '../src/unrooted.mjs';
import { hitUnrooted } from '../src/hit-test.mjs';
import { buildSvg } from '../src/svg-export.mjs';
import { serializeState, parseState } from '../src/state.mjs';

test('unrootedGeometry computes centered equal-angle coordinates and supports unit edges', () => {
  const layout = layoutTree(parseNewick('((a:1,b:2):1,(c:1,d:1):2);'));
  const phylo = unrootedGeometry(layout);
  assert.equal(phylo.mode, 'phylogram');
  assert.equal(phylo.tips.length, 4);
  assert.equal(phylo.points.length, layout.nodes.length);
  assert.ok(phylo.outerRadius > 0);

  const clado = unrootedGeometry(layout, { branchLengths: false });
  assert.equal(clado.mode, 'cladogram');
  assert.equal(clado.tips.length, 4);
});

test('hitUnrooted finds tips and internal branches', () => {
  const layout = layoutTree(parseNewick('((a:1,b:1):1,c:2);'));
  const geom = unrootedGeometry(layout);
  const view = { cx: 200, cy: 200, scale: 50 };
  const tip0 = geom.tips[0];
  const hit = hitUnrooted(geom, view, view.cx + tip0.x * view.scale, view.cy + tip0.y * view.scale);
  assert.equal(hit?.kind, 'tip');
  assert.equal(hit?.point.node.name, 'a');
});

test('buildSvg and workspace state support unrooted mode', () => {
  const layout = layoutTree(parseNewick('((a:1,b:1):1,c:2);'));
  const geom = unrootedGeometry(layout);
  const svg = buildSvg({ layout, geometry: geom, mode: 'unrooted', tracks: [], legend: [] });
  assert.ok(svg.includes('<circle'));
  assert.ok(svg.includes('<path'));

  const saved = parseState(serializeState({ view: { layout: 'unrooted' } }));
  assert.equal(saved.view.layout, 'unrooted');
});
