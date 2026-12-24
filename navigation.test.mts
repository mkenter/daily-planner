import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backDestination, shouldWelcome } from './navigation.ts';

test('Android back returns secondary destinations to Today and lets Android handle back from Today', () => {
  assert.equal(backDestination('Archived'), 'Inbox');
  assert.equal(backDestination('Inbox'), 'Today');
  assert.equal(backDestination('Settings'), 'Today');
  assert.equal(backDestination('Today'), null);
});

test('welcome is available only on an empty install without a previous dismissal or connection', () => {
  assert.equal(shouldWelcome(false, false, false), true);
  assert.equal(shouldWelcome(true, false, false), false);
  assert.equal(shouldWelcome(false, true, false), false);
  assert.equal(shouldWelcome(false, false, true), false);
});
