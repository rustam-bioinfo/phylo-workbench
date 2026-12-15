import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createColumnTrack,
  createMatrixTrack,
  normalizeTracks,
  migrateLegacyTracks,
  flattenTracks,
  detectDelimitedColumn,
  splitDelimitedColumn,
  sortMatrixColumns,
  summarizeCollapsedClade
} from '../src/tracks.mjs';

test('creates and clamps single-column tracks', () => {
  const trk = createColumnTrack('ST', {
    mode: 'bar',
    width: 999,
    gapAfter: -5,
    style: { ramp: 'magma', scale: 'log10', maxCategories: 100, customColors: { ST11: '#AABBCC', bad: 'red' } }
  });
  assert.equal(trk.kind, 'column');
  assert.equal(trk.column, 'ST');
  assert.equal(trk.mode, 'bar');
  assert.equal(trk.width, 160);
  assert.equal(trk.gapAfter, 0);
  assert.equal(trk.style.ramp, 'magma');
  assert.equal(trk.style.scale, 'log10');
  assert.equal(trk.style.maxCategories, 50);
  assert.deepEqual(trk.style.customColors, { ST11: '#aabbcc' });
});

test('creates matrix tracks and deduplicates columns', () => {
  const mat = createMatrixTrack(['blaNDM-1', 'mcr-1', 'blaNDM-1', ''], {
    label: 'AMR genes',
    mode: 'binary',
    cellWidth: 12,
    cellGap: 2,
    gapAfter: 10
  });
  assert.equal(mat.kind, 'matrix');
  assert.equal(mat.label, 'AMR genes');
  assert.deepEqual(mat.columns, ['blaNDM-1', 'mcr-1']);
  assert.equal(mat.cellWidth, 12);
  assert.equal(mat.cellGap, 2);
  assert.equal(mat.gapAfter, 10);
});

test('normalizes tracks, drops invalid entries, and deduplicates ids', () => {
  const tracks = normalizeTracks([
    { id: 't1', kind: 'column', column: 'host', mode: 'categorical' },
    { id: 't1', kind: 'column', column: 'source', mode: 'text' },
    { kind: 'matrix', label: 'Empty', columns: [] },
    { kind: 'column', column: '' }
  ]);
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].id, 't1');
  assert.equal(tracks[1].id, 't1_2');
});

test('migrates legacy tracks, modes, ramp, and custom colors', () => {
  const specs = migrateLegacyTracks({
    tracks: ['geneA', 'score'],
    trackModes: { geneA: 'binary', score: 'bar' },
    trackRamp: 'blues',
    customColors: { geneA: { present: '#112233' } }
  });
  assert.equal(specs.length, 2);
  assert.equal(specs[0].mode, 'binary');
  assert.equal(specs[0].style.presentColor, '#112233');
  assert.equal(specs[1].mode, 'bar');
  assert.equal(specs[1].style.ramp, 'blues');
});

test('flattens visible single and matrix tracks with group boundaries', () => {
  const specs = [
    createColumnTrack('host', { width: 16, gapAfter: 6 }),
    createColumnTrack('hidden_col', { visible: false }),
    createMatrixTrack(['g1', 'g2'], { label: 'AMR', cellWidth: 10, cellGap: 1, gapAfter: 8 })
  ];
  const flat = flattenTracks(specs);
  assert.equal(flat.length, 3);
  assert.equal(flat[0].column, 'host');
  assert.equal(flat[0].gapAfter, 6);
  assert.equal(flat[1].column, 'g1');
  assert.equal(flat[1].isGroupStart, true);
  assert.equal(flat[1].isGroupEnd, false);
  assert.equal(flat[1].gapAfter, 1);
  assert.equal(flat[2].column, 'g2');
  assert.equal(flat[2].isGroupStart, false);
  assert.equal(flat[2].isGroupEnd, true);
  assert.equal(flat[2].gapAfter, 8);
});

test('detects and splits delimited gene columns into binary matrix columns', () => {
  const byTip = new Map([
    ['t1', { amr: 'blaCTX-M-15;tetA' }],
    ['t2', { amr: 'blaCTX-M-15;sul1' }],
    ['t3', { amr: '' }]
  ]);
  assert.equal(detectDelimitedColumn(byTip, 'amr'), true);
  const { columns, totalUnique } = splitDelimitedColumn(byTip, 'amr', { maxColumns: 2 });
  assert.equal(totalUnique, 3);
  assert.deepEqual(columns, ['blaCTX-M-15', 'sul1']);
  assert.equal(byTip.get('t1')['blaCTX-M-15'], '1');
  assert.equal(byTip.get('t1')['sul1'], '0');
  assert.equal(byTip.get('t3')['blaCTX-M-15'], '0');
});

test('sorts matrix columns by prevalence or alphabetically', () => {
  const byTip = new Map([
    ['t1', { gA: '0', gB: '1', gC: '1' }],
    ['t2', { gA: '0', gB: '1', gC: '0' }],
    ['t3', { gA: '1', gB: '1', gC: '1' }]
  ]);
  assert.deepEqual(sortMatrixColumns(['gA', 'gB', 'gC'], byTip, 'prevalence'), ['gB', 'gC', 'gA']);
  assert.deepEqual(sortMatrixColumns(['gC', 'gA', 'gB'], byTip, 'alpha'), ['gA', 'gB', 'gC']);
});

test('summarizes collapsed clades for binary, numeric, and categorical tracks', () => {
  const byTip = new Map([
    ['t1', { gene: '1', mic: '2', st: 'ST11' }],
    ['t2', { gene: '1', mic: '6', st: 'ST11' }],
    ['t3', { gene: '0', mic: '4', st: 'ST258' }]
  ]);
  const bin = summarizeCollapsedClade(['t1', 't2', 't3'], byTip, 'gene', 'binary');
  assert.equal(bin.present, 2);
  assert.equal(bin.absent, 1);
  assert.ok(Math.abs(bin.prevalence - 2 / 3) < 1e-6);

  const num = summarizeCollapsedClade(['t1', 't2', 't3'], byTip, 'mic', 'bar');
  assert.equal(num.mean, 4);
  assert.equal(num.min, 2);
  assert.equal(num.max, 6);

  const cat = summarizeCollapsedClade(['t1', 't2', 't3'], byTip, 'st', 'categorical');
  assert.equal(cat.segments[0].value, 'ST11');
  assert.equal(cat.segments[0].count, 2);
  assert.equal(cat.segments[1].value, 'ST258');
});
