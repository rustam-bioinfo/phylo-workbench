import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LABEL_ID, LABEL_ID_VARIANT, LABEL_NONE, labelModeForColumn, normalizeLabelMode, tipLabelText, labelModeTitle,
  tooltipLines, radialLabelPlacement, labelsFit, headerHeight, trackHeaderSpecs, tipTitleLeft, ringIndexAt
} from '../src/labels.mjs';

test('tip label modes', () => {
  const row = { species: 'E. coli', empty: '' };
  assert.equal(tipLabelText(LABEL_ID, 'g1', row, 'C1'), 'g1');
  assert.equal(tipLabelText(LABEL_ID_VARIANT, 'g1', row, 'C1'), 'g1 \u00b7 C1');
  assert.equal(tipLabelText(LABEL_ID_VARIANT, 'g1', row, ''), 'g1');
  assert.equal(tipLabelText(LABEL_NONE, 'g1', row, 'C1'), '');
  assert.equal(tipLabelText(labelModeForColumn('species'), 'g1', row, 'C1'), 'E. coli');
  assert.equal(tipLabelText(labelModeForColumn('empty'), 'g1', row, 'C1'), 'g1');
  assert.equal(tipLabelText(labelModeForColumn('species'), 'g1', undefined, ''), 'g1');
});

test('normalizeLabelMode falls back for unknown columns', () => {
  assert.equal(normalizeLabelMode('col:species', ['species']), 'col:species');
  assert.equal(normalizeLabelMode('col:gone', ['species']), LABEL_ID_VARIANT);
  assert.equal(normalizeLabelMode('weird', []), LABEL_ID_VARIANT);
  assert.equal(normalizeLabelMode(LABEL_NONE, []), LABEL_NONE);
  assert.equal(labelModeTitle('col:species'), 'species');
});

test('tooltip lines', () => {
  const t = tooltipLines({ id: 'g1', row: { a: '1', b: '' }, columns: ['a', 'b'], hasMetadata: true });
  assert.equal(t.title, 'g1');
  assert.deepEqual(t.lines, [['a', '1'], ['b', '(empty)']]);
  assert.deepEqual(tooltipLines({ id: 'g2', columns: [], variant: 'C1', variantColumn: 'cluster' }).lines, [['cluster', 'C1']]);
  assert.deepEqual(tooltipLines({ id: 'g3', columns: ['a'], hasMetadata: true }).lines, [['a', '(empty)'], ['Metadata', 'No matching row']]);
});

test('radial labels stay upright', () => {
  assert.equal(radialLabelPlacement(0).align, 'left');
  assert.equal(radialLabelPlacement(Math.PI).align, 'right');
  assert.ok(Math.abs(radialLabelPlacement(Math.PI).rotation - 2 * Math.PI) < 1e-9);
  assert.equal(radialLabelPlacement(-Math.PI / 2 + 0.1).align, 'left');
  assert.equal(radialLabelPlacement(Math.PI / 2 + 0.1).align, 'right');
});

test('label fit and header geometry', () => {
  assert.equal(labelsFit(100, 0.1, 12), false);
  assert.equal(labelsFit(200, 0.1, 12), true);
  assert.equal(headerHeight([]), 24);
  assert.ok(headerHeight(['a_really_long_column_name_here_and_more_and_more']) <= 96);
  assert.equal(headerHeight(['x']), 24);
  const specs = trackHeaderSpecs(['a', 'b'], 100);
  assert.equal(specs[0].left, 120);
  assert.equal(specs[1].left, 132);
  assert.equal(tipTitleLeft(100, 2), 146);
});

test('ring index under cursor', () => {
  assert.equal(ringIndexAt(50, 50, 0), -1);
  assert.equal(ringIndexAt(54, 50, 3), 0);
  assert.equal(ringIndexAt(61, 50, 3), 1);
  assert.equal(ringIndexAt(68, 50, 3), 2);
  assert.equal(ringIndexAt(80, 50, 3), -1);
  assert.equal(ringIndexAt(40, 50, 3), -1);
});

import { serializeState, parseState } from '../src/state.mjs';

test('workspace state keeps tip label settings', () => {
  const state = parseState(serializeState({ view: { tipLabel: 'col:species', labelSize: 14 } }));
  assert.equal(state.view.tipLabel, 'col:species');
  assert.equal(state.view.labelSize, 14);
});

test('workspace state defaults and clamps tip label settings', () => {
  const state = parseState(JSON.stringify({ app: 'phylo-workbench', version: 1, view: { tipLabel: 5, labelSize: 99 } }));
  assert.equal(state.view.tipLabel, 'id-variant');
  assert.equal(state.view.labelSize, 24);
  assert.equal(parseState(JSON.stringify({ app: 'phylo-workbench', version: 1 })).view.labelSize, 12);
});
