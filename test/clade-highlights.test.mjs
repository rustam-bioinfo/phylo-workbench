import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { resolveHighlights } from '../src/clade-view.mjs';
import { circularGeometry } from '../src/circular.mjs';
import { unrootedGeometry } from '../src/unrooted.mjs';
import { buildSvg } from '../src/svg-export.mjs';
import { serializeState, parseState } from '../src/state.mjs';

const NWK = '(((a:1,b:2):1,c:3):1,(d:1,e:1):2);';
const key = ids => JSON.stringify([...ids].sort());

test('resolveHighlights orders enclosing clades before nested ones', () => {
  const layout = layoutTree(parseNewick(NWK));
  const map = new Map([
    [key(['a', 'b']), { color: '#38bdf8', label: 'Inner' }],
    [key(['a', 'b', 'c']), { color: '#fbbf24', label: 'Outer' }]
  ]);
  const res = resolveHighlights(layout, map);
  assert.equal(res.length, 2);
  assert.equal(res[0].label, 'Outer');
  assert.equal(res[1].label, 'Inner');
});

test('buildSvg renders clade highlights in rect, polar, and unrooted modes', () => {
  const layout = layoutTree(parseNewick(NWK));
  const highlights = resolveHighlights(layout, new Map([[key(['a', 'b']), { color: '#fbbf24', label: 'Clade A' }]]));

  const rect = buildSvg({ layout, mode: 'rect', highlights, tracks: [], legend: [] });
  assert.ok(rect.includes('class="clade-highlight"'));
  assert.ok(rect.includes('Clade A'));

  const polar = buildSvg({ layout, geometry: circularGeometry(layout), mode: 'polar', highlights, tracks: [], legend: [] });
  assert.ok(polar.includes('class="clade-highlight"'));

  const unrooted = buildSvg({ layout, geometry: unrootedGeometry(layout), mode: 'unrooted', highlights, tracks: [], legend: [] });
  assert.ok(unrooted.includes('class="clade-highlight"'));
});

test('workspace state persists highlights safely', () => {
  const saved = parseState(serializeState({
    highlights: [{ key: key(['a', 'b']), color: '#38bdf8', label: 'Cluster 1' }]
  }));
  assert.deepEqual(saved.highlights, [{ key: key(['a', 'b']), color: '#38bdf8', label: 'Cluster 1' }]);
});
