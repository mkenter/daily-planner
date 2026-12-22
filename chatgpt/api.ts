// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import { z } from 'zod';
import {
  ChatGPTError,
  ChatGPTRequestError,
  connectionDiagnostic,
  type ConnectionDiagnostic,
  type Requester,
} from './oauth';

export function apiError(status: number, code?: string): ChatGPTError {
  if (code === 'invalid_json_schema')
    return new ChatGPTError(
      'Daily Planner sent an invalid Structured Outputs schema. This is an application error; reconnecting or switching accounts will not fix it. Your transcript and draft are retained.',
    );
  if (
    [
      'subscription_sharing_usage_unavailable',
      'subscription_sharing_user_unavailable',
    ].includes(code ?? '')
  )
    return new ChatGPTError(
      'ChatGPT could not check account usage right now. Your credentials and draft are retained. Retry later.',
    );
  if (code === 'subscription_sharing_usage_limit_exceeded' || status === 429)
    return new ChatGPTError(
      'ChatGPT usage limit reached. Review your app allowance in ChatGPT Settings → Usage, then retry later.',
    );
  if (code === 'subscription_sharing_user_not_eligible')
    return new ChatGPTError(
      'ChatGPT plan usage is unavailable for this account or workspace. Check your plan and workspace policy.',
    );
  if (code === 'subscription_sharing_unsupported_capability')
    return new ChatGPTError(
      'The selected ChatGPT model cannot use this request format. Choose another available model.',
    );
  if (status === 401)
    return new ChatGPTError(
      'ChatGPT did not accept the signed identity or direct permission for this request. Check the selected account and granted plan access; reconnect only after confirmed revocation or a terminal refresh error.',
    );
  if (status === 403)
    return new ChatGPTError(
      'ChatGPT plan access is restricted for this account, workspace, or region. Check authorization and policy before retrying.',
    );
  if (status >= 500)
    return new ChatGPTError(
      'ChatGPT is temporarily unavailable. Your credentials and draft are retained. Retry later.',
    );
  return new ChatGPTError(
    'ChatGPT could not complete this request. Check account access and try another available model.',
  );
}
export async function checkResponse(
  response: Response,
  stage: ConnectionDiagnostic['stage'] = 'inference',
) {
  if (response.ok) return;
  const body = await response.json().catch(() => undefined);
  const diagnostic = connectionDiagnostic(stage, response, body);
  throw new ChatGPTRequestError(
    apiError(response.status, diagnostic.code).message,
    diagnostic,
  );
}
const catalogSchema = z.object({
  models: z.array(
    z.object({
      slug: z.string().min(1),
      display_name: z.string().min(1),
      visibility: z.string(),
    }),
  ),
});
export type Model = { slug: string; display_name: string };
export async function discoverModels(
  request: Requester,
  token: string,
  signal: AbortSignal,
): Promise<Model[]> {
  const response = await request('https://api.openai.com/v1/models', {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  await checkResponse(response, 'model_catalog');
  const result = catalogSchema.safeParse(await response.json().catch(() => undefined));
  if (!result.success)
    throw new ChatGPTError(
      'ChatGPT returned an invalid model catalog. Retry account access.',
    );
  return result.data.models.filter((model) => model.visibility === 'list');
}
