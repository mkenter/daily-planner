// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import { ChatGPTError, type Requester } from './oauth';

function waitForRetry(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      reject(
        new ChatGPTError('ChatGPT account request was cancelled. Try again.'),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, 500);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

/** A failed DNS lookup sends no HTTP request, so one retry cannot reuse a consumed code.
 * Other transport failures may occur after a code was consumed and must not be retried.
 */
export function accountRequest(request: Requester): Requester {
  return async (url, init) => {
    for (let attempt = 0; ; attempt++) {
      try {
        // OAuth and bearer requests do not require the browser's cookies.
        return await request(url, { ...init, credentials: 'omit' });
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const dnsFailure = /Unable to resolve host|UnknownHostException/.test(
          message,
        );
        if (!dnsFailure || init?.signal?.aborted) throw error;
        if (attempt === 1) {
          throw new ChatGPTError(
            'Android could not resolve the ChatGPT server address. Check the device or emulator network and DNS settings, then retry the request. Your journal and draft are retained.',
          );
        }
        await waitForRetry(init?.signal ?? undefined);
      }
    }
  };
}
