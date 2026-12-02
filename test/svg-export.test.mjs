import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewick } from '../src/import.mjs';
import { layoutTree } from '../src/layout.mjs';
import { circularGeometry } from '../src/circular.mjs';
import { buildSvg } from '../src/svg-export.mjs';

const layout = layoutTree(parseNewick('((a:1,b:1)n:1,c:2);'));
const tracks = [{ name: 'cluster', colorOf: id => (id === 'c' ? '#e69f00' : '#0072b2') }];
const legend = [{ title: 'cluster', items: [{ label: 'C1', color: '#0072b2' }, { label: 'C2', color: '#e69f00' }] }];

test('builds a rectangular SVG with merged track runs, labels, scale bar, and legend', () => {
  const svg = buildSvg({ layout, mode: 'rect', tracks, legend });
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /<svg [^>]*viewBox="0 0 [\d.]+ [\d.]+"/);
  assert.ok(!/NaN|undefined|Infinity/.test(svg));
  assert.match(svg, />a<\/text>/);
  assert.match(svg, />C2<\/text>/);
  assert.match(svg, />0\.2<\/text>/);
  assert.equal((svg.match(/<rect class="track"/g) || []).length, 2);
});

test('escapes XML special characters in labels', () => {
  const special = layoutTree(parseNewick('(x<y:1,b:1);'));
  const svg = buildSvg({ layout: special, mode: 'rect', tracks: [], legend: [] });
  assert.match(svg, /x&lt;y/);
  assert.ok(!svg.includes('x<y'));
});

test('builds a circular SVG with arc tracks and no invalid numbers', () => {
  const geometry = circularGeometry(layout, { rotation: 0, sweep: 360, branchLengths: true });
  const svg = buildSvg({ layout, geometry, mode: 'polar', tracks, legend });
  assert.ok(!/NaN|undefined|Infinity/.test(svg));
  assert.equal((svg.match(/<path class="track"/g) || []).length, 2);
  assert.match(svg, />0\.2<\/text>/);
  assert.match(svg, />C1<\/text>/);
});
