import { activeIntentions, type IntentionDatabase } from './intentions.ts';
import type { Intention } from './contracts';

export async function loadIntentions<T extends IntentionDatabase & { closeAsync(): Promise<void> }>(
  open: () => Promise<T>,
): Promise<{ db: T; items: Intention[] }> {
  const db = await open();
  try {
    return { db, items: await activeIntentions(db) };
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}

export async function saveAndRefresh(
  save: () => Promise<void>,
  committed: () => void,
  refresh: () => Promise<void>,
): Promise<'saved' | 'save-failed' | 'refresh-failed'> {
  try { await save(); } catch { return 'save-failed'; }
  committed();
  try { await refresh(); } catch { return 'refresh-failed'; }
  return 'saved';
}
