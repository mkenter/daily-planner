import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { authorizationUrl, prepareAttempt, validateCallback } from './oauth';
import { syntheticDraft } from './draft';
import { ResponseStream } from './stream';

const crypto = { secret: async () => randomBytes(32).toString('hex'), sha256: async (s: string) => createHash('sha256').update(s).digest('base64url') };
test('new registration uses Daily Planner identity and rejects unbound callbacks', async () => {
  const attempt = await prepareAttempt(crypto);
  attempt.redirect = 'http://127.0.0.1:12345/auth/callback';
  const url = new URL(authorizationUrl('urn:uuid:host', attempt));
  assert.equal(url.searchParams.get('agent_name_hint'), 'Daily Planner');
  assert.equal(url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.match(url.searchParams.get('scope')!, /chatgpt.tokens.use.direct/);
  const callback = `${attempt.redirect}?state=${attempt.state}&code=example&client_id=issued`;
  assert.deepEqual(validateCallback(callback, attempt), { code: 'example', clientId: 'issued' });
  assert.throws(() => validateCallback(callback.replace(attempt.state, 'wrong'), attempt));
  assert.throws(() => validateCallback(callback + '&client_id=other', attempt));
  assert.throws(() => validateCallback(callback.replace('127.0.0.1', 'localhost'), attempt));
});
test('synthetic draft sends one fixed request and requires complete structured output', async () => {
  let calls = 0;
  const request = async (_url: string, init?: RequestInit) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.store, false); assert.equal(body.stream, true);
    assert.match(body.input[0].content, /Synthetic example/);
    const output = JSON.stringify({ tasks: [{ title: 'Water plants', reason: 'Keep them healthy' }] });
    const events = `data: ${JSON.stringify({type:'response.output_text.delta',delta:output})}\n\ndata: ${JSON.stringify({type:'response.completed',response:{status:'completed'}})}\n\n`;
    return new Response(events, { status: 200 });
  };
  const result = await syntheticDraft(request, 'test-token', 'test-model', new AbortController().signal);
  assert.equal(calls, 1); assert.equal(result.tasks[0].title, 'Water plants');
  const incomplete = new ResponseStream();
  incomplete.feed('data: {"type":"response.output_text.delta","delta":"{}"}\n\n');
  assert.throws(() => incomplete.finish());
});

test('sign-in stores only its issued registration and refuses a draft without plan permission', async () => {
  const { ChatGPTSession } = await import('./session');
  let stored: string | null = null;
  let modelRequests = 0;
  let verified = false;
  const session = new ChatGPTSession({
    read: async () => stored, write: async value => { stored = value; },
    uuid: () => 'e2221b11-7e08-4349-9e5e-abc165417123', crypto,
    authenticate: async (attempt, url) => {
      url('http://127.0.0.1:12345/auth/callback');
      return `${attempt.redirect}?state=${attempt.state}&code=test-code&client_id=daily-issued`;
    },
    cancelAuthentication: () => {},
    verifyId: async (_token, clientId, nonce) => { assert.equal(clientId, 'daily-issued'); assert.ok(nonce); verified = true; return { subject: 'test-subject' }; },
    request: async url => {
      if (url.endsWith('/models')) modelRequests++;
      return new Response(JSON.stringify({ access_token: 'test', id_token: 'test', token_type: 'Bearer', expires_in: 3600, scope: 'openid profile email' }));
    },
  });
  await session.restore(); await session.signIn();
  assert.equal(verified, true);
  assert.equal(session.getSnapshot().connected, true);
  assert.equal(session.getSnapshot().planAccess, false);
  assert.equal(JSON.parse(stored!).accounts[0].clientId, 'daily-issued');
  let sent = false;
  await assert.rejects(session.authorized(async () => { sent = true; }));
  assert.equal(sent, false); assert.equal(modelRequests, 0);
});
