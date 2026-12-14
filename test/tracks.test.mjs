import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createColumnTrack,
  createMatrixTrack,
  normalizeTracks,
  migrateLegacyTracks,
  flattenTracks
} from '../src/tracks.mjs';

test('creates and clamps single-column tracks', () => {
  const trk = createColumnTrack('ST', {
    mode: 'bar',
    width: 999,
    gapAfter: -5,
    style: { ramp: 'magma', maxCategories: 100, customColors: { ST11: '#AABBCC', bad: 'red' } }
  });
  assert.equal(trk.kind, 'column');
  assert.equal(trk.column, 'ST');
  assert.equal(trk.mode, 'bar');
  assert.equal(trk.width, 160);
  assert.equal(trk.gapAfter, 0);
  assert.equal(trk.style.ramp, 'magma');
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
