// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import { z } from 'zod';
import { apiError, checkResponse } from './api';
import { ChatGPTError } from './oauth';

const eventSchema = z.object({ type: z.string().min(1) }).passthrough();
const interrupted = () =>
  new ChatGPTError(
    'ChatGPT generation was interrupted before completion. Your transcript and earlier draft are retained. Retry when connected.',
  );

/** Incremental SSE framing, including CRLF split across chunks and multiline data. */
export class ResponseStream {
  private buffer = '';
  private data: string[] = [];
  private output = '';
  private completed = false;
  private size = 0;
  feed(chunk: string) {
    this.size += chunk.length;
    if (this.size > 2_000_000)
      throw new ChatGPTError(
        'ChatGPT output exceeded the response limit. Your transcript is retained.',
      );
    this.buffer += chunk;
    while (true) {
      const end = this.buffer.search(/[\r\n]/);
      if (
        end < 0 ||
        (this.buffer[end] === '\r' && end === this.buffer.length - 1)
      )
        return;
      const line = this.buffer.slice(0, end);
      const width = this.buffer.slice(end, end + 2) === '\r\n' ? 2 : 1;
      this.buffer = this.buffer.slice(end + width);
      if (line === '') this.dispatch();
      else if (line === 'data') this.data.push('');
      else if (line.startsWith('data:'))
        this.data.push(line.slice(5).replace(/^ /, ''));
    }
  }
  private dispatch() {
    const data = this.data.join('\n');
    this.data = [];
    if (!data || data === '[DONE]') return;
    let event: z.infer<typeof eventSchema>;
    try {
      event = eventSchema.parse(JSON.parse(data));
    } catch {
      throw new ChatGPTError(
        'ChatGPT returned an invalid response stream. Your transcript is retained.',
      );
    }
    if (this.completed)
      throw new ChatGPTError(
        'ChatGPT returned events after completion. Retry generation.',
      );
    if (
      ['response.failed', 'error', 'response.cancelled'].includes(event.type)
    ) {
      const error = z
        .object({ code: z.string().optional() })
        .safeParse(
          event.type === 'error'
            ? event
            : (event.response as { error?: unknown } | undefined)?.error,
        );
      throw apiError(0, error.success ? error.data.code : undefined);
    }
    if (event.type === 'response.incomplete')
      throw new ChatGPTError(
        'ChatGPT returned an incomplete response. Your transcript and earlier draft are retained.',
      );
    if (
      event.type === 'response.refusal.delta' ||
      event.type === 'response.refusal.done'
    )
      throw new ChatGPTError(
        'ChatGPT declined to generate this entry. Your transcript is retained for review.',
      );
    if (event.type === 'response.output_text.delta') {
      if (typeof event.delta !== 'string') throw interrupted();
      this.output += event.delta;
    }
    if (event.type === 'response.completed') {
      const result = z
        .object({ status: z.literal('completed') })
        .safeParse(event.response);
      if (!result.success) throw interrupted();
      this.completed = true;
    }
  }
  finish() {
    // SSE dispatch requires a blank line. A truncated terminal frame is not completion.
    if (!this.completed || !this.output.trim()) throw interrupted();
    return this.output;
  }
  get done() {
    return this.completed;
  }
}
export async function completedText(
  response: Response,
  signal: AbortSignal,
): Promise<string> {
  await checkResponse(response);
  if (!response.body) throw interrupted();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parser = new ResponseStream();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      if (signal.aborted) throw interrupted();
      const chunk = await reader.read();
      if (signal.aborted) throw interrupted();
      if (chunk.done) {
        parser.feed(decoder.decode());
        return parser.finish();
      }
      parser.feed(decoder.decode(chunk.value, { stream: true }));
      if (parser.done) return parser.finish();
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
