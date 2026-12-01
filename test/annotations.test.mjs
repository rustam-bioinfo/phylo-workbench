import test from 'node:test';
import assert from 'node:assert/strict';
import { joinAnnotations } from '../src/annotations.mjs';

test('preserves tree order and distinguishes missing, unmatched, and unused IDs', () => {
  const result = joinAnnotations(['a', 'b', 'c', 'd'], [
    { id: 'd', variant: 'V1' }, { id: 'a', variant: 'V1' },
    { id: 'b', variant: '' }, { id: 'extra', variant: 'V2' },
  ]);
  assert.deepEqual([...result.variants], [['V1', ['a', 'd']]]);
  assert.deepEqual(result.unmatched, ['c']);
  assert.deepEqual(result.missing, ['b']);
  assert.deepEqual(result.unused, ['extra']);
});

test('rejects duplicate IDs instead of choosing a row', () => {
  assert.throws(() => joinAnnotations(['a', 'a'], []), /Duplicate tree/);
  assert.throws(() => joinAnnotations(['a'], [{ id: 'a' }, { id: 'a' }]), /Duplicate metadata/);
});
