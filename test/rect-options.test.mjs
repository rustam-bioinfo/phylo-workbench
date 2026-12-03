import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { buildSvg } from '../src/svg-export.mjs';
import { serializeState, parseState } from '../src/state.mjs';

test('layoutTree supports cladogram override on trees with branch lengths', () => {
  const root = parseNewick('((a:0.1,b:0.5):0.2,c:1.0);');
  const phylo = layoutTree(root);
  assert.equal(phylo.mode, 'phylogram');
  assert.equal(phylo.maxX, 1.0);

  const clado = layoutTree(root, { branchLengths: false });
  assert.equal(clado.mode, 'cladogram');
  assert.equal(clado.maxX, 2);
});

test('buildSvg draws dashed leader lines when alignTips is enabled', () => {
  const layout = layoutTree(parseNewick('((a:0.1,b:0.5):0.2,c:1.0);'));
  const plain = buildSvg({ layout, mode: 'rect', tracks: [], legend: [] });
  assert.equal(plain.includes('stroke-dasharray'), false);

  const aligned = buildSvg({ layout, mode: 'rect', alignTips: true, tracks: [], legend: [] });
  assert.equal(aligned.includes('stroke-dasharray="2,3"'), true);
});

test('workspace state persists rectLengths and alignTips with backward-compatible defaults', () => {
  const saved = parseState(serializeState({ view: { rectLengths: false, alignTips: true } }));
  assert.equal(saved.view.rectLengths, false);
  assert.equal(saved.view.alignTips, true);

  const legacy = parseState(serializeState({ view: {} }));
  assert.equal(legacy.view.rectLengths, true);
  assert.equal(legacy.view.alignTips, false);
});
