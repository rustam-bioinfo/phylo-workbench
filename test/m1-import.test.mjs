import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick, importProject, attachMetadata } from '../src/import.mjs';

test('imports a tree without a metadata table and attaches metadata later', () => {
  const project = importProject('((a:1,b:1):1,c:2);');
  assert.equal(project.hasMetadata, false);
  assert.equal(project.layout.tips.length, 3);
  assert.deepEqual(project.metadata.columns, []);

  const attached = attachMetadata(project, 'id\tcluster\na\tC1\nb\tC2\n', 'id', 'cluster');
  assert.equal(attached.hasMetadata, true);
  assert.deepEqual(attached.metadata.columns, ['cluster']);
  assert.deepEqual(attached.annotations.unmatched, ['c']);
  assert.deepEqual(attached.annotations.variants.get('C1'), ['a']);
});

test('parses a NEXUS file with a TRANSLATE block', () => {
  const nexus = `#NEXUS
BEGIN TREES;
  TRANSLATE
    1 Alpha_01,
    2 'Beta 02',
    3 Gamma_03
  ;
  TREE t1 = [&R] ((1:0.5,2:0.5):0.5,3:1.0);
END;`;
  const root = parseNewick(nexus);
  const tips = [root.children[0].children[0].name, root.children[0].children[1].name, root.children[1].name];
  assert.deepEqual(tips, ['Alpha_01', 'Beta 02', 'Gamma_03']);
});

test('captures FigTree and NHX bracket comment metadata on nodes', () => {
  const figtree = parseNewick('((a[&host="human",rate=0.02]:1,b:1)[&posterior=0.98]:1,c:2);');
  assert.deepEqual(figtree.children[0].meta, { posterior: '0.98' });
  assert.deepEqual(figtree.children[0].children[0].meta, { host: 'human', rate: '0.02' });

  const nhx = parseNewick('(a[&&NHX:S=human:D=N]:1,b:1);');
  assert.deepEqual(nhx.children[0].meta, { S: 'human', D: 'N' });
});
