import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutTree } from '../src/layout.mjs';
import { circularGeometry } from '../src/circular.mjs';

const layout = layoutTree({ children: [{ length: 1, children: [{ name: 'a', length: 1 }, { name: 'b', length: 3 }] }, { name: 'c', length: 1 }] });

test('shares root, branch distances and tip order with rectangular geometry', () => {
  const view = circularGeometry(layout);
  assert.equal(view.points[0].parent, null);
  assert.equal(view.outerRadius, 4);
  assert.deepEqual(view.tips.map(t => [t.point.node.name, t.radius]), [['a', 2], ['b', 4], ['c', 1]]);
  assert.equal(view.arcs.length, 1);
  assert.equal(view.arcs[0].end, view.tips[1].angle);
});

test('fan reserves a gap and unit edge mode does not change order', () => {
  const view = circularGeometry(layout, { sweep: 270, rotation: 90, branchLengths: false });
  assert.equal(view.mode, 'cladogram');
  assert.equal(view.step, Math.PI / 2);
  assert.deepEqual(view.tips.map(t => t.radius), [2, 2, 1]);
  assert.ok(view.tips[0].angle > view.start);
  assert.ok(view.tips.at(-1).angle < view.start + 3 * view.step);
  assert.throws(() => circularGeometry(layout, { sweep: 0 }), RangeError);
});
