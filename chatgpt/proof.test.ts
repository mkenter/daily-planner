import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { authorizationUrl, prepareAttempt, validateCallback } from './oauth';
import { syntheticDraft } from './draft';
import { ResponseStream } from './stream';
import { discoverModels } from './api';
import { ChatGPTError, connectionDiagnostic } from './oauth';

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
  const request = async (url: string, init?: RequestInit) => {
    calls++;
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.store, false); assert.equal(body.stream, true);
    assert.equal(body.reasoning.effort, 'low');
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


test('completed malformed structured response is rejected', async () => {
  const events = `data: ${JSON.stringify({type:'response.output_text.delta',delta:'{}'})}\n\ndata: ${JSON.stringify({type:'response.completed',response:{status:'completed'}})}\n\n`;
  await assert.rejects(syntheticDraft(async () => new Response(events), 'test', 'test', new AbortController().signal), /valid structured daily plan/);
});

test('malformed catalog JSON produces controlled error', async () => {
  await assert.rejects(discoverModels(async () => new Response('{'), 'test', new AbortController().signal), (error: unknown) => error instanceof ChatGPTError && /invalid model catalog/.test(error.message));
});

test('schema diagnostics never forward server-controlled context', () => {
  const response = new Response('', {status:400});
  const diagnostic = connectionDiagnostic('inference', response, {error:{code:'invalid_json_schema', message:"Invalid schema for response_format 'daily_plan': In context=(private), 'allOf' is not permitted."}});
  assert.ok(!JSON.stringify(diagnostic).includes('private'));
});

test('sign-out revokes an access token and retries failed secure cleanup', async () => {
  const { ChatGPTSession } = await import('./session');
  const account = {clientId:'issued', subject:'subject', credentials:{accessToken:'access', idToken:'id', scopes:['openid'], expiresAt:Date.now()+3600000}};
  let stored = JSON.stringify({version:1, host:'e2221b11-7e08-4349-9e5e-abc165417123', active:'issued', accounts:[account]});
  let fail = true;
  const requests: { url: string; method: string | undefined; body: string | undefined }[] = [];
  const session = new ChatGPTSession({
    read:async()=>stored, write:async value=>{ if (fail) { fail = false; throw Error('storage'); } stored=value; },
    uuid:()=> 'e2221b11-7e08-4349-9e5e-abc165417123', crypto,
    authenticate:async()=>'', cancelAuthentication:()=>{}, verifyId:async()=>({subject:'subject'}),
    request:async (url, init)=> {
      requests.push({ url, method: init?.method, body: init?.body == null ? undefined : String(init.body) });
      if (url === 'https://auth.openai.com/.well-known/openid-configuration') return new Response(JSON.stringify({issuer:'https://auth.openai.com',revocation_endpoint:'https://auth.openai.com/revoke'}));
      return new Response('', {status:200});
    },
  });
  await session.restore();
  await session.signOut();
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'https://auth.openai.com/.well-known/openid-configuration');
  assert.equal(requests[1].url, 'https://auth.openai.com/revoke');
  assert.equal(requests[1].method, 'POST');
  const body = new URLSearchParams(requests[1].body);
  assert.equal(body.get('token'), 'access');
  assert.equal(body.get('token_type_hint'), 'access_token');
  assert.equal(body.get('client_id'), 'issued');
  assert.match(session.getSnapshot().error, /Retry sign-out/);
  await session.signOut();
  assert.equal(JSON.parse(stored).accounts[0].credentials, undefined);
  assert.equal(session.getSnapshot().active, 'issued');
  assert.equal(session.getSnapshot().connected, false);
});

test('model selection uses only the requested GPT-6 Luna model', async () => {
  const { chatGPTInference, inferenceModel } = await import('./policy');
  assert.equal(chatGPTInference.model, 'gpt-6-luna');
  assert.equal(chatGPTInference.reasoningEffort, 'low');
  assert.equal(inferenceModel([{ slug: 'gpt-6-luna', display_name: 'GPT-6 Luna' }]).slug, 'gpt-6-luna');
  assert.throws(() => inferenceModel([{ slug: 'other', display_name: 'Other' }]), /GPT-6 Luna is unavailable/);
});

test('a failed inference transport is not automatically retried', async () => {
  let calls = 0;
  const request = async () => { calls++; throw new Error('Unable to resolve host'); };
  await assert.rejects(syntheticDraft(request, 'test', 'gpt-6-luna', new AbortController().signal));
  assert.equal(calls, 1);
});

test('cancelling during native callback startup closes the late listener without opening a browser', async () => {
  const { BrowserAuthentication } = await import('./browserAuthentication');
  let finishStart!: (redirect: string) => void;
  let installed = false;
  let opened = false;
  let closed = 0;
  const auth = new BrowserAuthentication({
    startCallback: async () => {
      const redirect = await new Promise<string>(resolve => { finishStart = resolve; });
      installed = true;
      return redirect;
    },
    awaitCallback: async () => { throw new Error('must not wait'); },
    closeCallback: async () => { closed++; installed = false; },
  }, async () => { opened = true; });
  const result = auth.authenticate('attempt', 'state', redirect => redirect);
  auth.cancel();
  finishStart('http://127.0.0.1/callback');
  await assert.rejects(result, /cancelled/);
  assert.equal(opened, false);
  assert.equal(installed, false);
  assert.equal(closed, 2);
});

test('browser authentication returns a completed callback and closes the listener', async () => {
  const { BrowserAuthentication } = await import('./browserAuthentication');
  const calls: string[] = [];
  const auth = new BrowserAuthentication({
    startCallback: async () => { calls.push('start'); return 'redirect'; },
    awaitCallback: async () => { calls.push('await'); return 'callback'; },
    closeCallback: async () => { calls.push('close'); },
  }, async url => { calls.push(`open:${url}`); });
  assert.equal(await auth.authenticate('attempt', 'state', redirect => redirect), 'callback');
  assert.deepEqual(calls, ['start', 'await', 'open:redirect', 'close']);
});
