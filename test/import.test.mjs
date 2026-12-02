import test from 'node:test';
import assert from 'node:assert/strict';
import { importProject, parseNewick, previewTableHeaders } from '../src/import.mjs';

test('joins exact quoted tip labels across clades in tree order', () => {
  const project = importProject("[&R](('a b':1,x:2)95:3,'c''d':4);", "id\tvariant\r\nc'd\tV1\r\na b\tV1\r\nx\t\r\n", 'id', 'variant');
  assert.equal(project.layout.mode, 'phylogram');
  assert.equal(project.layout.nodes[1].node.name, '95');
  assert.deepEqual(project.annotations.variants.get('V1'), ['a b', "c'd"]);
  assert.deepEqual(project.annotations.missing, ['x']);
});

test('previews TSV and CSV headers and imports quoted CSV rows', () => {
  const tsv = previewTableHeaders('\uFEFFaccession\tcluster\thost\nG1\tC1\thuman');
  assert.equal(tsv.delimiter, '\t');
  assert.deepEqual(tsv.headers, ['accession', 'cluster', 'host']);
  const csv = previewTableHeaders('accession,variant,note\nG1,"V1, sub",ok');
  assert.equal(csv.delimiter, ',');
  assert.deepEqual(csv.headers, ['accession', 'variant', 'note']);
  const project = importProject('(G1:1,G2:1);', 'accession,variant,note\nG1,"V1, sub",ok\nG2,"V""2""",ok\n', 'accession', 'variant');
  assert.deepEqual(project.annotations.variants.get('V1, sub'), ['G1']);
  assert.deepEqual(project.annotations.variants.get('V"2"'), ['G2']);
});

test('clamps tiny negative floating-point branch lengths to zero', () => {
  const tree = parseNewick('(a:-1e-9,b:2);');
  assert.equal(tree.children[0].length, 0);
  assert.equal(tree.children[1].length, 2);
});

test('rejects malformed or ambiguous input', () => {
  for (const tree of ['(a,);', '(a,b)', 'a;b;', 'a:Infinity;', 'a:-1;']) assert.throws(() => parseNewick(tree));
  assert.throws(() => importProject('a;', 'id\tv\na', 'id', 'v'), /line 2/);
  assert.throws(() => importProject('a;', 'id\tv\na\t1\na\t2', 'id', 'v'), /Duplicate metadata/);
  assert.throws(() => previewTableHeaders('id,id\n1,2'), /Empty or duplicate/);
});
