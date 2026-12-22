import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backlogMessage } from './backlogLoadState.ts';

test('empty backlog is shown only after a successful empty query', () => {
  assert.deepEqual(backlogMessage('loading', 0), { kind: 'info', text: 'Loading backlog…' });
  assert.deepEqual(backlogMessage('failed', 0), { kind: 'error', text: 'Could not load the backlog. Please restart the app.' });
  assert.deepEqual(backlogMessage('loaded', 0), { kind: 'info', text: 'Your backlog is empty.' });
  assert.equal(backlogMessage('loaded', 1), null);
  assert.equal(backlogMessage('failed', 1)?.kind, 'error');
});
