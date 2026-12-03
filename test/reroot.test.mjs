import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { cladeNewick, cladeTipIds } from '../src/export.mjs';
import { rerootAtSplit, ladderize } from '../src/tree-ops.mjs';
import { serializeState, parseState } from '../src/state.mjs';

const toNewick = root => cladeNewick(layoutTree(root).nodes[0]);
const INPUT = '(((a:1,b:1)x:1,c:1)y:1,d:1,e:1);';
const EXPECTED = '((a:1,b:1)x:0.5,(c:1,(d:1,e:1)y:1)x:0.5);';

test('reroots on the branch above a clade and moves support labels with reversed edges', () => {
  const rooted = rerootAtSplit(parseNewick(INPUT), ['a', 'b']);
  assert.equal(toNewick(rooted), EXPECTED);
  const tips = cladeTipIds(layoutTree(rooted).nodes[0]).sort();
  assert.deepEqual(tips, ['a', 'b', 'c', 'd', 'e']);
});

test('accepts the complement side of the split and gives the same root', () => {
  const rooted = rerootAtSplit(parseNewick(INPUT), ['c', 'd', 'e']);
  assert.equal(toNewick(rooted), EXPECTED);
});

test('handles a bifurcating input root by merging its two edges', () => {
  const rooted = rerootAtSplit(parseNewick('((a:1,b:1)n:1,c:2);'), ['a', 'b']);
  assert.equal(toNewick(rooted), '((a:1,b:1)n:1.5,c:1.5);');
});

test('omits branch lengths when the input tree has none', () => {
  const rooted = rerootAtSplit(parseNewick('((a,b)x,c,d);'), ['a', 'b']);
  assert.equal(toNewick(rooted), '((a,b)x,(c,d)x);');
});

test('rejects splits that are not a branch of the tree', () => {
  assert.throws(() => rerootAtSplit(parseNewick(INPUT), ['a', 'c']), /not found/);
  assert.throws(() => rerootAtSplit(parseNewick(INPUT), ['a', 'b', 'c', 'd', 'e']), /non-empty/);
  assert.throws(() => rerootAtSplit(parseNewick('(a:1,b:1);'), ['a']), /at least 3 tips/);
});

test('keeps node comment metadata through ladderize', () => {
  const root = parseNewick('((a[&k=1]:1,b:1):1,c:1);');
  const ladder = ladderize(root, 'desc');
  assert.deepEqual(ladder.children[0].children[0].meta, { k: '1' });
});

test('stores the custom root in workspace state and reads the legacy midpoint flag', () => {
  const saved = parseState(serializeState({ view: { rooting: 'custom', rootSplit: ['a', 'b'] } }));
  assert.equal(saved.view.rooting, 'custom');
  assert.deepEqual(saved.view.rootSplit, ['a', 'b']);
  assert.equal(parseState(serializeState({ view: { midpoint: true } })).view.rooting, 'midpoint');
  assert.equal(parseState(serializeState({ view: { rooting: 'custom' } })).view.rooting, 'input');
});
