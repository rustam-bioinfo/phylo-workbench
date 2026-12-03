import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { computeBranchColors, supportMarkerStyle } from '../src/branch-style.mjs';
import { buildSvg } from '../src/svg-export.mjs';
import { serializeState, parseState } from '../src/state.mjs';

test('computeBranchColors propagates uniform clade colors and leaves mixed clades neutral', () => {
  const layout = layoutTree(parseNewick('((a:1,b:1)98:1,(c:1,d:1)80:1);'));
  const colors = computeBranchColors(layout, id => (id === 'a' || id === 'b' ? '#0072B2' : id === 'c' ? '#E69F00' : '#009E73'));
  const abClade = layout.nodes.find(p => p.node.name === '98');
  const cdClade = layout.nodes.find(p => p.node.name === '80');
  assert.equal(colors.get(abClade), '#0072B2');
  assert.equal(colors.has(cdClade), false);
});

test('supportMarkerStyle classifies support thresholds', () => {
  assert.equal(supportMarkerStyle(65, 70), null);
  assert.equal(supportMarkerStyle(80, 70).kind, 'open');
  assert.equal(supportMarkerStyle(98, 70).kind, 'filled');
});

test('buildSvg outputs colored branches and support dots', () => {
  const layout = layoutTree(parseNewick('((a:1,b:1)98:1,c:2);'));
  const branchColors = computeBranchColors(layout, id => (id === 'a' || id === 'b' ? '#0072B2' : null));
  const svg = buildSvg({
    layout,
    mode: 'rect',
    branchColors,
    tracks: [],
    legend: [],
    support: { show: false, dots: true, min: 70 }
  });
  assert.ok(svg.includes('stroke="#0072B2"'));
  assert.ok(svg.includes('class="support-dot"'));
});

test('workspace state persists colorBranches and supportDots', () => {
  const saved = parseState(serializeState({ view: { colorBranches: true, supportDots: true } }));
  assert.equal(saved.view.colorBranches, true);
  assert.equal(saved.view.supportDots, true);
});
