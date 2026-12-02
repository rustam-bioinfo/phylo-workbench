import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { circularGeometry } from '../src/circular.mjs';
import { hitRect, hitPolar } from '../src/hit-test.mjs';
import { cladeTipIds } from '../src/export.mjs';

const layout = layoutTree(parseNewick('((a:1,b:1)n:1,c:2);'));
const stride = 20, spanX = 200, gutter = 300;
const view = {
  gutter,
  xOf: p => 12 + (p.x / layout.maxX) * spanX,
  yOf: row => (row + 0.5) * stride,
  rowAt: py => py / stride
};

test('hits tips by row in the label gutter and by branch in the tree area', () => {
  assert.equal(hitRect(layout, view, 305, 10).point.node.name, 'a');
  const tip = hitRect(layout, view, 150, 50);
  assert.equal(tip.kind, 'tip');
  assert.equal(tip.point.node.name, 'c');
});

test('hits an internal branch as a clade and misses empty space', () => {
  const clade = hitRect(layout, view, 60, 20);
  assert.equal(clade.kind, 'clade');
  assert.equal(clade.point.node.name, 'n');
  assert.deepEqual(cladeTipIds(clade.point), ['a', 'b']);
  assert.equal(hitRect(layout, view, 250, 200), null);
});

test('hits tips by angle on the tip ring and branches by distance in polar mode', () => {
  const geom = circularGeometry(layout, { rotation: 0, sweep: 360, branchLengths: true });
  const polarView = { cx: 150, cy: 150, radius: r => (r / geom.outerRadius) * 100, ring: 100, outer: 110 };
  const angle = (150 * Math.PI) / 180;
  const ringHit = hitPolar(geom, polarView, 150 + 105 * Math.cos(angle), 150 + 105 * Math.sin(angle));
  assert.equal(ringHit.point.node.name, 'a');
  const branchHit = hitPolar(geom, polarView, 150 + 75 * Math.cos(angle), 150 + 75 * Math.sin(angle));
  assert.equal(branchHit.kind, 'tip');
  assert.equal(branchHit.point.node.name, 'a');
  assert.equal(hitPolar(geom, polarView, 400, 400), null);
});
