import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlannerProvider } from './provider';
import type { Requester } from '../chatgpt/oauth';

test('requires allowance approval and uses the selected account model and streaming completion', async () => {
  let calls = 0;
  const request: Requester = async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'gpt-6-luna');
    assert.equal(body.reasoning.effort, 'low');
    assert.equal(body.store, false);
    assert.equal(body.instructions, 'test');
    assert.deepEqual(body.input, [{ role: 'user', content: '{}' }]);
    assert.equal(body.text.format.schema.properties.items.maxItems, 5);
    return new Response('data: {"type":"response.output_text.delta","delta":"{\\"items\\":[]}"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n');
  };
  const prompt = { instructions: 'test', input: '{}' };
  const signal = new AbortController().signal;
  await assert.rejects(createPlannerProvider(request, 'test', false)(prompt, signal));
  assert.equal(calls, 0);
  assert.equal(await createPlannerProvider(request, 'test', true)(prompt, signal), '{"items":[]}');
});

test('rejects an interrupted model stream', async () => {
  const request: Requester = async () => new Response(
    'data: {"type":"response.output_text.delta","delta":"{\\"items\\":[]}"}\n\n',
  );
  await assert.rejects(createPlannerProvider(request, 'test', true)(
    { instructions: 'test', input: '{}' }, new AbortController().signal,
  ));
});
