export type BacklogLoadState = 'loading' | 'loaded' | 'failed';

export function backlogMessage(state: BacklogLoadState, count: number): { kind: 'info' | 'error'; text: string } | null {
  if (state === 'loading') return { kind: 'info', text: 'Loading backlog…' };
  if (state === 'failed') return { kind: 'error', text: 'Could not load the backlog. Please restart the app.' };
  return count === 0 ? { kind: 'info', text: 'Your backlog is empty.' } : null;
}
