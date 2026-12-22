import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadIntentions, saveAndRefresh } from './intentionLifecycle.ts';

test('closes an opened database if the initial intention query fails', async () => {
  let closes = 0;
  const db = {
    async getAllAsync<T>(): Promise<T[]> { throw new Error('query failed'); },
    async runAsync() {},
    async closeAsync() { closes++; },
  };
  await assert.rejects(loadIntentions(async () => db), /query failed/);
  assert.equal(closes, 1);
});

test('clears the editor after a successful save even if refresh fails', async () => {
  const events: string[] = [];
  const result = await saveAndRefresh(
    async () => { events.push('save'); },
    () => { events.push('clear'); },
    async () => { events.push('refresh'); throw new Error('query failed'); },
  );
  assert.equal(result, 'refresh-failed');
  assert.deepEqual(events, ['save', 'clear', 'refresh']);
});

test('preserves the editor and skips refresh when save fails', async () => {
  const events: string[] = [];
  const result = await saveAndRefresh(
    async () => { throw new Error('write failed'); },
    () => { events.push('clear'); },
    async () => { events.push('refresh'); },
  );
  assert.equal(result, 'save-failed');
  assert.deepEqual(events, []);
});
