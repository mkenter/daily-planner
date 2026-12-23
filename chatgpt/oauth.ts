// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import { z } from 'zod';

export const issuer = 'https://auth.openai.com';
export const resource = 'https://api.openai.com/v1';
export const directScope = 'chatgpt.tokens.use.direct';
export const requestedScopes = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  directScope,
];

/** Only these errors may cross into the UI. Never forward OAuth/HTTP bodies. */
export class ChatGPTError extends Error {}
export interface ConnectionDiagnostic {
  stage: 'oauth_exchange' | 'token_refresh' | 'model_catalog' | 'inference';
  httpStatus: number;
  requestId?: string;
  code?: string;
  param?: string;
  bodyShape: 'error_object' | 'oauth_error' | 'detail' | 'other';
  reason?: string;
}
/** Schema errors describe our static request schema, never submitted narration. */
function schemaErrorMessage(message: unknown): string | undefined {
  if (typeof message !== 'string' || message.length > 2000) return;
  const match = message.match(
    /^Invalid schema for response_format 'daily_plan': In context=(\([^)]*\)), '([a-zA-Z]+)' is not permitted\.$/,
  );
  if (!match) return;
  const safePath = new Set([
    'properties',
    'events',
    'items',
    'anyOf',
    '$defs',
    'kind',
    'text',
    'actor',
    'outcome',
    'name',
    'stats',
    'quantity',
    'currencies',
    'amount',
    'fields',
    'id',
    'states',
    'description',
    'exits',
    'current',
    'total',
    'remaining',
  ]);
  const path = match[1].match(/'([^']+)'/g) ?? [];
  if (
    path.some(
      (part) => !safePath.has(part.slice(1, -1)) && !/^'\d+'$/.test(part),
    )
  )
    return;
  if (
    ![
      'allOf',
      'oneOf',
      'not',
      'if',
      'then',
      'else',
      'dependentRequired',
      'dependentSchemas',
      'patternProperties',
    ].includes(match[2])
  )
    return;
  return 'ChatGPT rejected the static response schema at an allowlisted location.';
}
/** Allowlisted metadata only: no response bodies, messages, tokens or narration. */
export function connectionDiagnostic(
  stage: ConnectionDiagnostic['stage'],
  response: Response,
  body: unknown,
): ConnectionDiagnostic {
  const data =
    body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const error =
    data.error && typeof data.error === 'object'
      ? (data.error as Record<string, unknown>)
      : undefined;
  const code =
    error?.code ?? (typeof data.error === 'string' ? data.error : undefined);
  const requestId =
    response.headers.get('x-request-id') ?? response.headers.get('request-id');
  return {
    stage,
    httpStatus: response.status,
    ...(requestId && /^(?:req_[A-Za-z0-9_-]+|[0-9a-f-]{32,36})$/.test(requestId)
      ? { requestId }
      : {}),
    ...(typeof code === 'string' && /^[a-z][a-z0-9_]{1,100}$/.test(code)
      ? { code }
      : {}),
    ...(typeof error?.param === 'string' &&
    /^[a-z][a-z0-9_.\[\]]{0,100}$/.test(error.param)
      ? { param: error.param }
      : {}),
    bodyShape: error
      ? 'error_object'
      : typeof data.error === 'string'
        ? 'oauth_error'
        : typeof data.detail === 'string'
          ? 'detail'
          : 'other',
    ...(code === 'invalid_json_schema' &&
    error?.param === 'text.format.schema' &&
    schemaErrorMessage(error.message)
      ? { reason: schemaErrorMessage(error.message) }
      : {}),
    // This specific admission error is otherwise indistinguishable from local JWT verification.
    ...(data.detail === 'ChatGPT verification failed' ||
    data.detail === 'ChatGPT verification failed.'
      ? { reason: 'ChatGPT verification failed' }
      : {}),
  };
}
export class ChatGPTRequestError extends ChatGPTError {
  constructor(
    message: string,
    public diagnostic: ConnectionDiagnostic,
  ) {
    super(
      `${message} [stage=${diagnostic.stage}; HTTP ${diagnostic.httpStatus}; shape=${diagnostic.bodyShape}${diagnostic.code ? `; code=${diagnostic.code}` : ''}${diagnostic.param ? `; param=${diagnostic.param}` : ''}${diagnostic.reason ? `; reason=${diagnostic.reason}` : ''}${diagnostic.requestId ? `; request=${diagnostic.requestId}` : ''}]`,
    );
  }
}
export class IdentityValidationError extends ChatGPTError {}
export function safeMessage(error: unknown) {
  return error instanceof ChatGPTError
    ? error.message
    : 'ChatGPT could not complete the request. Your journal and transcript are retained. Try again.';
}

export interface Identity {
  subject: string;
  email?: string;
  name?: string;
}
export interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  challenge: string;
  clientId: string;
  redirect: string;
  expiresAt: number;
  subject?: string;
}
export interface RandomSource {
  secret(): Promise<string>;
  sha256(value: string): Promise<string>;
}
export async function prepareAttempt(
  crypto: RandomSource,
  previous?: { clientId: string; subject?: string },
): Promise<Attempt> {
  const [state, nonce, verifier] = await Promise.all([
    crypto.secret(),
    crypto.secret(),
    crypto.secret(),
  ]);
  return {
    state,
    nonce,
    verifier,
    challenge: await crypto.sha256(verifier),
    clientId: previous?.clientId ?? 'dynamic_agent_client',
    subject: previous?.subject,
    redirect: '',
    expiresAt: Date.now() + 600_000,
  };
}
export function authorizationUrl(
  host: string,
  attempt: Attempt,
  hints?: { idToken?: string; email?: string },
  consent = false,
) {
  const url = new URL(`${issuer}/api/accounts/authorize`);
  const values: Record<string, string> = {
    client_id: attempt.clientId,
    ext_agent_host_id: host,
    response_type: 'code',
    redirect_uri: attempt.redirect,
    scope: requestedScopes.join(' '),
    resource,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge_method: 'S256',
    code_challenge: attempt.challenge,
  };
  if (attempt.clientId === 'dynamic_agent_client')
    values.agent_name_hint = 'Daily Planner';
  if (hints?.idToken) values.id_token_hint = hints.idToken;
  if (hints?.email) values.login_hint = hints.email;
  if (consent) values.prompt = 'consent';
  Object.entries(values).forEach(([key, value]) =>
    url.searchParams.set(key, value),
  );
  return url.toString();
}
export function validateCallback(callback: string, attempt: Attempt) {
  let url: URL;
  try {
    url = new URL(callback);
  } catch {
    throw new ChatGPTError('Invalid sign-in callback. Try signing in again.');
  }
  const expected = new URL(attempt.redirect);
  const params = url.searchParams;
  if (
    url.origin !== expected.origin ||
    url.pathname !== expected.pathname ||
    url.username ||
    url.password ||
    url.hash ||
    Date.now() >= attempt.expiresAt ||
    params.getAll('state').length !== 1 ||
    params.get('state') !== attempt.state ||
    ['code', 'client_id', 'error'].some((key) => params.getAll(key).length > 1)
  )
    throw new ChatGPTError(
      'Invalid or expired sign-in callback. Try signing in again.',
    );
  if (params.has('error')) {
    throw new ChatGPTError(
      'ChatGPT authorization was declined or cancelled. You can try again.',
    );
  }
  const clientId = params.get('client_id') ?? attempt.clientId;
  const code = params.get('code');
  if (
    !code ||
    !clientId ||
    clientId === 'dynamic_agent_client' ||
    (attempt.clientId !== 'dynamic_agent_client' &&
      clientId !== attempt.clientId)
  ) {
    throw new ChatGPTError(
      'ChatGPT registration was incomplete. Try signing in again.',
    );
  }
  return { code, clientId };
}

export const credentialsSchema = z.object({
  accessToken: z.string().min(1).optional(),
  refreshToken: z.string().min(1).optional(),
  idToken: z.string().min(1),
  expiresAt: z.number().finite(),
  scopes: z.array(z.string()),
  verified: z.boolean().optional(),
});
export const accountSchema = z.object({
  clientId: z
    .string()
    .min(1)
    .refine((value) => value !== 'dynamic_agent_client'),
  subject: z.string().min(1),
  email: z.string().optional(),
  name: z.string().optional(),
  credentials: credentialsSchema.optional(),
  model: z.string().optional(),
});
export const vaultSchema = z.object({
  version: z.literal(1),
  host: z.string().uuid(),
  accounts: z.array(accountSchema),
  active: z.string().optional(),
});
export type Account = z.infer<typeof accountSchema>;
export type Credentials = z.infer<typeof credentialsSchema>;
export type Vault = z.infer<typeof vaultSchema>;
export const tokenSchema = z.object({
  access_token: z.string().min(1).optional(),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  token_type: z.string(),
  expires_in: z.number().positive().finite(),
  scope: z.string().optional(),
});
export type Requester = (url: string, init?: RequestInit) => Promise<Response>;

const terminalRefreshCodes = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);
export class TokenError extends ChatGPTError {
  constructor(
    public terminal: boolean,
    public diagnostic?: ConnectionDiagnostic,
  ) {
    super(
      terminal
        ? 'ChatGPT authorization has expired or was revoked. Reconnect your account.'
        : 'ChatGPT sign-in could not be renewed. Check your connection and retry.',
    );
    if (diagnostic)
      this.message = new ChatGPTRequestError(this.message, diagnostic).message;
  }
}
export async function tokenRequest(
  request: Requester,
  parameters: Record<string, string>,
  signal?: AbortSignal,
) {
  const response = await request(`${issuer}/api/accounts/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...parameters, resource }).toString(),
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    const code =
      typeof body?.error === 'string' ? body.error : body?.error?.code;
    throw new TokenError(
      parameters.grant_type === 'refresh_token' &&
        terminalRefreshCodes.has(code),
      connectionDiagnostic(
        parameters.grant_type === 'refresh_token'
          ? 'token_refresh'
          : 'oauth_exchange',
        response,
        body,
      ),
    );
  }
  const parsed = tokenSchema.safeParse(
    await response.json().catch(() => undefined),
  );
  if (
    !parsed.success ||
    parsed.data.token_type.toLowerCase() !== 'bearer' ||
    (parameters.grant_type === 'refresh_token' && !parsed.data.access_token)
  ) {
    throw new ChatGPTError(
      'ChatGPT returned an invalid credential response. Reconnect your account.',
    );
  }
  return parsed.data;
}
export function scopes(value: string) {
  return [...new Set(value.split(/\s+/).filter(Boolean))];
}
export function hasPlanAccess(value: string[]) {
  return value.includes(directScope) && value.includes('resource.invoke');
}

export async function timed<T>(
  work: (signal: AbortSignal) => Promise<T>,
  milliseconds = 30_000,
  cancellation?: AbortSignal,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  cancellation?.addEventListener('abort', cancel, { once: true });
  if (cancellation?.aborted) controller.abort();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
    cancellation?.removeEventListener('abort', cancel);
  }
}
