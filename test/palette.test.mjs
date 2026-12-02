import test from 'node:test';
import assert from 'node:assert/strict';
import { assignColors, PALETTE, OTHER_COLOR } from '../src/palette.mjs';
import { joinMetadataTable } from '../src/annotations.mjs';

test('assigns deterministic colorblind-safe colors and falls back after palette length', () => {
  const values = Array.from({ length: PALETTE.length + 2 }, (_, i) => `V${i}`);
  const colors = assignColors(values);
  assert.equal(colors.get('V0'), PALETTE[0]);
  assert.equal(colors.get(`V${PALETTE.length - 1}`), PALETTE.at(-1));
  assert.equal(colors.get(`V${PALETTE.length}`), OTHER_COLOR);
  assert.equal(colors.has(''), false);
});

test('indexes multi-column metadata table in tree tip order', () => {
  const meta = joinMetadataTable(
    ['t1', 't2', 't3'],
    ['id', 'cluster', 'host'],
    [['t2', 'C1', 'human'], ['t1', 'C1', 'soil'], ['t3', 'C2', '']],
    'id'
  );
  assert.deepEqual(meta.columns, ['cluster', 'host']);
  assert.deepEqual(meta.valuesByColumn.get('cluster').get('C1'), ['t1', 't2']);
  assert.equal(meta.byTip.get('t2').host, 'human');
  assert.equal(meta.valuesByColumn.get('host').has(''), false);
});
