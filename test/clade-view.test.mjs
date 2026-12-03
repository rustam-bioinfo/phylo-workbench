import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { cladeKey, collapseLayout } from '../src/clade-view.mjs';
import { serializeState, parseState } from '../src/state.mjs';

const layout = text => layoutTree(parseNewick(text));
const tree = layout('(((a:1,b:2)ab:1,c:1)abc:1,d:1);');
const key = (tree, name) => cladeKey(tree, tree.nodes.find(p => p.node.name === name));

test('collapses a clade into one row without pruning the original tree', () => {
  const result = collapseLayout(tree, [key(tree, 'ab')]);
  assert.deepEqual(result.rows.map(p => p.node.name), ['ab', 'c', 'd']);
  assert.equal(result.tips, result.rows);
  assert.equal(result.rows[0].tipCount, 2);
  assert.equal(result.visibleByTip.get(tree.tips[1]), result.rows[0]);
  assert.equal(result.rows[0].source.children.length, 2);
  assert.equal(tree.tips.length, 4);
  assert.equal(result.maxX, tree.maxX);
});

test('restores a clade by exact membership after a display-order change', () => {
  const reordered = layout('(d:1,(c:1,(b:2,a:1)ab:1)abc:1);');
  const result = collapseLayout(reordered, [key(tree, 'ab')]);
  assert.deepEqual(result.rows.map(p => p.node.name), ['d', 'c', 'ab']);
  assert.deepEqual(result.unresolved, []);
});

test('keeps nested collapse choices and reports a split that is no longer a clade', () => {
  const outer = key(tree, 'abc'), inner = key(tree, 'ab');
  assert.deepEqual(collapseLayout(tree, [outer, inner]).rows.map(p => p.node.name), ['abc', 'd']);
  assert.deepEqual(collapseLayout(tree, [inner]).rows.map(p => p.node.name), ['ab', 'c', 'd']);
  const changed = layout('((a,c),b,d);');
  assert.deepEqual(collapseLayout(changed, [inner]).unresolved, [inner]);
});

test('serializes and parses collapsed clade keys in workspace state', () => {
  const k = key(tree, 'ab');
  const saved = parseState(serializeState({ view: { collapsed: [k] } }));
  assert.deepEqual(saved.view.collapsed, [k]);
  assert.deepEqual(parseState(serializeState({ view: {} })).view.collapsed, []);
});
