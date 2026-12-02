import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutTree } from '../src/layout.mjs';

test('preserves tip order and cumulative branch distances', () => {
  const tree = { children: [{ length: 2, children: [{ name: 'a', length: 0 }, { name: 'b', length: 3 }] }, { name: 'c', length: 1 }] };
  const layout = layoutTree(tree);
  assert.equal(layout.mode, 'phylogram');
  assert.equal(layout.maxX, 5);
  assert.deepEqual(layout.tips.map(p => [p.node.name, p.x, p.y]), [['a', 2, 0], ['b', 5, 1], ['c', 1, 2]]);
  assert.equal(layout.nodes[1].y, 0.5);
  assert.equal(layout.nodes[0].minY, 0);
  assert.equal(layout.nodes[0].maxY, 2);
  assert.equal(layout.nodes[1].minY, 0);
  assert.equal(layout.nodes[1].maxY, 1);
});

test('uses unit edges when any branch length is absent', () => {
  const layout = layoutTree({ children: [{ name: 'a', length: 3 }, { name: 'b' }] });
  assert.equal(layout.mode, 'cladogram');
  assert.deepEqual(layout.tips.map(p => p.x), [1, 1]);
  assert.throws(() => layoutTree({ children: [{ length: -1 }] }), /Invalid branch length/);
});

test('clamps tiny negative branch lengths to zero in phylogram mode', () => {
  const layout = layoutTree({ children: [{ name: 'a', length: -1e-9 }, { name: 'b', length: 2 }] });
  assert.equal(layout.mode, 'phylogram');
  assert.deepEqual(layout.tips.map(p => p.x), [0, 2]);
});

test('handles a deeply skewed synthetic tree with 6060 tips', () => {
  let tree = { name: 'tip-0' };
  for (let i = 1; i < 6060; i += 1) tree = { children: [tree, { name: `tip-${i}` }] };
  const layout = layoutTree(tree);
  assert.equal(layout.tips.length, 6060);
  assert.equal(layout.nodes.length, 12119);
  assert.equal(layout.tips.at(-1).node.name, 'tip-6059');
});
