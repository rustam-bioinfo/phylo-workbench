import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { collapseLayout, resolveClade, focusLayout } from '../src/clade-view.mjs';

const NWK = '(((a:1,b:2):1,c:3):1,(d:1,e:1):2);';
const key = ids => JSON.stringify([...ids].sort());

test('resolveClade finds internal clades and rejects non-clades', () => {
  const full = layoutTree(parseNewick(NWK));
  assert.ok(resolveClade(full, key(['a', 'b', 'c'])));
  assert.equal(resolveClade(full, key(['a', 'c'])), null);
  assert.equal(resolveClade(full, key(['a', 'b', 'c', 'd', 'e'])), null);
  assert.equal(resolveClade(full, 'not json'), null);
});

test('focusLayout keeps tip IDs and relative branch lengths', () => {
  const full = layoutTree(parseNewick(NWK));
  const focused = focusLayout(full, key(['a', 'b', 'c']));
  assert.deepEqual(focused.tips.map(t => t.node.name), ['a', 'b', 'c']);
  assert.equal(focused.mode, 'phylogram');
  assert.equal(focused.tips[0].x, 2);
  assert.equal(focused.tips[1].x, 3);
  assert.equal(focused.maxX, 3);
  assert.equal(focusLayout(full, key(['a', 'c'])), null);
});

test('nested collapse works inside a focused layout', () => {
  const full = layoutTree(parseNewick(NWK));
  const focused = focusLayout(full, key(['a', 'b', 'c']));
  const view = collapseLayout(focused, new Set([key(['a', 'b'])]));
  assert.equal(view.unresolved.length, 0);
  assert.equal(view.tips.length, 2);
  assert.equal(view.tips[0].collapsedKey, key(['a', 'b']));
});

test('focusLayout can honor the cladogram override', () => {
  const full = layoutTree(parseNewick(NWK));
  const focused = focusLayout(full, key(['a', 'b', 'c']), { branchLengths: false });
  assert.equal(focused.mode, 'cladogram');
  assert.equal(focused.maxX, 2);
});
