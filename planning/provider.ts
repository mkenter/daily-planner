import { completedText } from '../chatgpt/stream';
import { chatGPTInference } from '../chatgpt/policy';
import type { Requester } from '../chatgpt/oauth';
import type { DraftProvider } from './draft';

// Callers must obtain explicit permission to use the account allowance and send planner data.
export function createPlannerProvider(request: Requester, token: string, allowanceApproved: boolean): DraftProvider {
  return async (prompt, signal) => {
    if (!allowanceApproved) throw new Error('Planner allowance use has not been approved.');
    const response = await request('https://api.openai.com/v1/responses', {
      method: 'POST', signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ model: chatGPTInference.model, reasoning: { effort: chatGPTInference.reasoningEffort }, store: false, stream: true,
        instructions: prompt.instructions, input: [{ role: 'user', content: prompt.input }],
        text: { format: { type: 'json_schema', name: 'today_draft', strict: true, schema: {
          type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', maxItems: 5, items: {
            type: 'object', additionalProperties: false, required: ['taskId', 'reason', 'optional', 'proposedTitle'], properties: { taskId: { type: 'string' }, reason: { type: 'string', enum: ['deadline', 'progress', 'long_term'] }, optional: { type: 'boolean' }, proposedTitle: { type: ['string', 'null'] } },
          } } },
        } } },
      }),
    });
    return completedText(response, signal);
  };
}
