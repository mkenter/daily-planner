import { z } from 'zod';
import { chatGPTInference } from './policy';
import { completedText } from './stream';
import { ChatGPTError, type Requester } from './oauth';

const draftSchema = z.object({ tasks: z.array(z.object({ title: z.string().min(1), reason: z.string().min(1) }).strict()).min(1) }).strict();
export type SyntheticDraft = z.infer<typeof draftSchema>;

// This deliberately sends only a fixed synthetic example, never the user's planner data.
export async function syntheticDraft(request: Requester, token: string, model: string, signal: AbortSignal): Promise<SyntheticDraft> {
  const response = await request('https://api.openai.com/v1/responses', {
    method: 'POST', signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ model, store: false, stream: true, reasoning: { effort: chatGPTInference.reasoningEffort },
      instructions: 'Create a short, practical daily plan from the synthetic tasks. Do not invent personal details.',
      input: [{ role: 'user', content: 'Synthetic example: water the plants, read for 20 minutes, and prepare a simple lunch.' }],
      text: { format: { type: 'json_schema', name: 'daily_plan', strict: true, schema: { type: 'object', additionalProperties: false, required: ['tasks'], properties: { tasks: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'reason'], properties: { title: { type: 'string' }, reason: { type: 'string' } } } } } } } } }),
  });
  const output = await completedText(response, signal);
  try { return draftSchema.parse(JSON.parse(output)); }
  catch { throw new ChatGPTError('The completed response did not contain a valid structured daily plan.'); }
}
