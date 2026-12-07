import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCustomColors, resolveCategoryColor, circularCladeLabelPlacement } from '../src/annotations-ui.mjs';
import { serializeState, parseState } from '../src/state.mjs';

test('sanitizeCustomColors keeps only valid hex colors', () => {
  const clean = sanitizeCustomColors({
    species: { A: '#FF00AA', B: 'red', C: '#123' },
    empty: { X: 'bad' }
  });
  assert.deepEqual(clean, { species: { A: '#ff00aa' } });
});

test('resolveCategoryColor prefers custom override over base palette', () => {
  const base = new Map([['species', new Map([['A', '#111111'], ['B', '#222222']])]]);
  const custom = new Map([['species', new Map([['A', '#ff0000']])]]);
  assert.equal(resolveCategoryColor('species', 'A', base, custom, '#cccccc'), '#ff0000');
  assert.equal(resolveCategoryColor('species', 'B', base, custom, '#cccccc'), '#222222');
  assert.equal(resolveCategoryColor('species', 'C', base, custom, '#cccccc'), '#cccccc');
});

test('circularCladeLabelPlacement flips left-half labels upright', () => {
  const right = circularCladeLabelPlacement(-0.2, 0.2, 100, 50, 50);
  assert.equal(right.align, 'left');
  assert.ok(Math.abs(right.x - 150) < 1e-6);
  const left = circularCladeLabelPlacement(Math.PI - 0.2, Math.PI + 0.2, 100, 50, 50);
  assert.equal(left.align, 'right');
  assert.ok(Math.abs(left.x - (-50)) < 1e-6);
});

test('workspace state round-trips customColors', () => {
  const text = serializeState({ customColors: { host: { Human: '#12ab34' } } });
  const parsed = parseState(text);
  assert.deepEqual(parsed.customColors, { host: { Human: '#12ab34' } });
});
