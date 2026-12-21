import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleIntention, sampleTasks } from './fixtures.ts';

test('the sample plan mixes commitments with at most one optional step', () => {
  assert.ok(sampleTasks.some((task) => !task.optional));
  assert.ok(sampleTasks.filter((task) => task.optional).length <= 1);
  assert.equal(new Set(sampleTasks.map((task) => task.id)).size, sampleTasks.length);
});

test('the sample intention is separate from the task list', () => {
  assert.ok(sampleIntention.trim());
  assert.ok(sampleTasks.every((task) => task.title !== sampleIntention));
});
