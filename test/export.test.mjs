import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { cladeTipIds, cladeTsv, cladeNewick } from '../src/export.mjs';

const layout = layoutTree(parseNewick('((a:1,b:2)n:1,c:3);'));
const clade = layout.nodes.find(p => p.node.name === 'n');

test('lists clade tips in tree order', () => {
  assert.deepEqual(cladeTipIds(clade), ['a', 'b']);
  assert.deepEqual(cladeTipIds(layout.nodes[0]), ['a', 'b', 'c']);
});

test('serializes a clade and the full tree to Newick without the clade root length', () => {
  assert.equal(cladeNewick(clade), '(a:1,b:2);');
  assert.equal(cladeNewick(layout.nodes[0]), '((a:1,b:2)n:1,c:3);');
});

test('quotes labels that need quoting and round-trips them', () => {
  const quoted = layoutTree(parseNewick("('a b':1,'c''d':2);"));
  assert.equal(cladeNewick(quoted.nodes[0]), "('a b':1,'c''d':2);");
});

test('writes a clade TSV with a header, metadata rows, and sanitized fields', () => {
  const byTip = new Map([
    ['a', { id: 'a', cluster: 'C1', note: 'x\ty' }],
    ['b', { id: 'b', cluster: 'C2', note: '' }]
  ]);
  assert.equal(cladeTsv(['id', 'cluster', 'note'], byTip, ['a', 'b', 'z']), 'id\tcluster\tnote\na\tC1\tx y\nb\tC2\t\nz\t\t\n');
});
