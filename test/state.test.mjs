import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeState, parseState } from '../src/state.mjs';
import { createColumnTrack, createMatrixTrack } from '../src/tracks.mjs';

test('round-trips a workspace state', () => {
  const text = serializeState({
    idColumn: 'id', variantColumn: 'cluster', tracks: ['cluster', 'host'], pinned: ['C1'], selectedVariant: 'C1',
    view: { layout: 'polar', order: 'desc', midpoint: true, support: true, minSupport: 80, rotation: 45, sweep: 270, useLengths: false, stride: 12, width: 3, circleScale: 2 }
  });
  const state = parseState(text);
  assert.deepEqual(state.tracks, ['cluster', 'host']);
  assert.equal(state.trackSpecs.length, 2);
  assert.equal(state.trackSpecs[0].column, 'cluster');
  assert.deepEqual(state.pinned, ['C1']);
  assert.equal(state.selectedVariant, 'C1');
  assert.equal(state.view.layout, 'polar');
  assert.equal(state.view.order, 'desc');
  assert.equal(state.view.sweep, 270);
  assert.equal(state.view.useLengths, false);
  assert.equal(state.view.circleScale, 2);
});

test('round-trips unified trackSpecs including matrix tracks', () => {
  const specs = [
    createColumnTrack('ST', { mode: 'categorical', width: 24, gapAfter: 8 }),
    createMatrixTrack(['blaKPC', 'blaNDM'], { label: 'Carbapenemases', mode: 'binary', cellWidth: 12 })
  ];
  const text = serializeState({ idColumn: 'id', trackSpecs: specs });
  const state = parseState(text);
  assert.equal(state.trackSpecs.length, 2);
  assert.equal(state.trackSpecs[0].width, 24);
  assert.equal(state.trackSpecs[1].kind, 'matrix');
  assert.deepEqual(state.trackSpecs[1].columns, ['blaKPC', 'blaNDM']);
  assert.equal(state.trackSpecs[1].cellWidth, 12);
});

test('clamps out-of-range values and falls back for invalid ones', () => {
  const state = parseState(JSON.stringify({ app: 'phylo-workbench', version: 1, view: { sweep: 10, rotation: 999, stride: 'x', layout: 'weird', order: 'sideways' } }));
  assert.equal(state.view.sweep, 90);
  assert.equal(state.view.rotation, 360);
  assert.equal(state.view.stride, 20);
  assert.equal(state.view.layout, 'rect');
  assert.equal(state.view.order, 'none');
  assert.deepEqual(state.tracks, []);
  assert.deepEqual(state.trackSpecs, []);
});

test('rejects invalid, foreign, and unsupported files', () => {
  assert.throws(() => parseState('not json'), /not valid JSON/);
  assert.throws(() => parseState('{"app":"other","version":1}'), /Not a Phylo Workbench/);
  assert.throws(() => parseState('{"app":"phylo-workbench","version":2}'), /Unsupported workspace version/);
});
