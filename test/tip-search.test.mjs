import test from 'node:test';
import assert from 'node:assert/strict';
import { findTips } from '../src/tip-search.mjs';
import { importProject } from '../src/import.mjs';

test('finds an exact versioned accession without metadata ahead of partial matches', () => {
  const project = importProject('(prefix_GCA_025517055.1:1,GCA_025517055.1:2);', 'id\tvariant\nprefix_GCA_025517055.1\tV1', 'id', 'variant');
  const { results, total } = findTips(project.layout.tips, ' gca_025517055.1 ', 1);
  assert.equal(total, 2);
  assert.equal(results[0].node.name, 'GCA_025517055.1');
  assert.equal(results[0].y, 1);
});

test('returns an empty result for a missing or blank accession', () => {
  const tips = [{ node: { name: 'GCA_001.1' } }];
  for (const query of ['GCA_001.2', ' ']) assert.deepEqual(findTips(tips, query), { results: [], total: 0 });
});
