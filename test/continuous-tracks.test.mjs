import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeNumericColumn, continuousColor, rampHexStops, MISSING_COLOR } from '../src/palette.mjs';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { buildSvg } from '../src/svg-export.mjs';
import { serializeState, parseState } from '../src/state.mjs';

test('analyzeNumericColumn detects numeric vs categorical columns', () => {
  const num = analyzeNumericColumn(['1.5', '2.0', '10', '', '4.2']);
  assert.equal(num.isNumeric, true);
  assert.equal(num.min, 1.5);
  assert.equal(num.max, 10);

  const cat = analyzeNumericColumn(['A', 'B', 'C']);
  assert.equal(cat.isNumeric, false);

  const single = analyzeNumericColumn(['5', '5', '5']);
  assert.equal(single.isNumeric, false);
});

test('continuousColor maps endpoints and handles missing values', () => {
  const stops = rampHexStops('viridis');
  assert.equal(continuousColor(0, 0, 10, 'viridis'), stops[0]);
  assert.equal(continuousColor(10, 0, 10, 'viridis'), stops.at(-1));
  assert.equal(continuousColor('', 0, 10, 'viridis'), MISSING_COLOR);
});

test('buildSvg renders gradient legend for continuous tracks', () => {
  const layout = layoutTree(parseNewick('(a:1,b:2);'));
  const svg = buildSvg({
    layout,
    mode: 'rect',
    tracks: [{ name: 'mic', colorOf: () => '#440154' }],
    legend: [{ title: 'mic', gradient: { stops: rampHexStops('viridis'), minLabel: '0', maxLabel: '10' } }]
  });
  assert.ok(svg.includes('<linearGradient'));
  assert.ok(svg.includes('url(#lg_0)'));
});

test('workspace state persists trackModes and trackRamp', () => {
  const saved = parseState(serializeState({ trackModes: { mic: 'continuous', host: 'categorical' }, trackRamp: 'magma' }));
  assert.deepEqual(saved.trackModes, { mic: 'continuous', host: 'categorical' });
  assert.equal(saved.trackRamp, 'magma');
});
