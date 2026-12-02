import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { ladderize, midpointRoot, parseSupport, niceScaleBar } from '../src/tree-ops.mjs';

test('ladderizes clades ascending and descending without mutating input', () => {
  const root = parseNewick('(a:1,(b:1,(c:1,d:1):1):1);');
  const desc = layoutTree(ladderize(root, 'desc'));
  assert.deepEqual(desc.tips.map(t => t.node.name), ['c', 'd', 'b', 'a']);
  const asc = layoutTree(ladderize(root, 'asc'));
  assert.deepEqual(asc.tips.map(t => t.node.name), ['a', 'b', 'c', 'd']);
  assert.deepEqual(layoutTree(root).tips.map(t => t.node.name), ['a', 'b', 'c', 'd']);
});

test('midpoint-roots an unbalanced tree and balances max root-to-tip distances', () => {
  const root = parseNewick('((a:1,b:1):1,c:9);');
  const mid = layoutTree(midpointRoot(root));
  assert.equal(mid.mode, 'phylogram');
  assert.equal(mid.tips.length, 3);
  assert.ok(Math.abs(mid.maxX - 5.5) < 1e-9);
  const byName = new Map(mid.tips.map(t => [t.node.name, t.x]));
  assert.ok(Math.abs(byName.get('c') - 5.5) < 1e-9);
  assert.ok(Math.abs(byName.get('a') - 5.5) < 1e-9);
});

test('parses numeric and dual support values', () => {
  assert.equal(parseSupport('95'), 95);
  assert.equal(parseSupport('95.5/100'), 95.5);
  assert.equal(parseSupport('0.98'), 0.98);
  assert.equal(parseSupport('cladeA'), null);
  assert.equal(parseSupport(''), null);
});

test('computes readable scale bar units', () => {
  assert.equal(niceScaleBar(0.037), 0.005);
  assert.equal(niceScaleBar(1.4), 0.2);
  assert.equal(niceScaleBar(120), 20);
  assert.equal(niceScaleBar(0), 0);
});

test('handles ladderize and midpointRoot iteratively on 6000-tip skewed tree', () => {
  let tree = { name: 't0', length: 1, children: [] };
  for (let i = 1; i < 6000; i += 1) {
    tree = { name: '', length: 1, children: [tree, { name: `t${i}`, length: 1, children: [] }] };
  }
  const lad = layoutTree(ladderize(tree, 'asc'));
  assert.equal(lad.tips.length, 6000);
  const mid = layoutTree(midpointRoot(tree));
  assert.equal(mid.tips.length, 6000);
});
