import type { Intention } from './contracts';

export interface IntentionDatabase {
  getAllAsync<T>(sql: string, ...params: (string | number)[]): Promise<T[]>;
  runAsync(sql: string, ...params: (string | number)[]): Promise<unknown>;
}

export async function activeIntentions(db: IntentionDatabase): Promise<Intention[]> {
  const rows = await db.getAllAsync<{ id: string; text: string; active: number }>('SELECT id, text, active FROM intentions WHERE active = 1 ORDER BY rowid');
  return rows.map((row) => ({ ...row, active: true }));
}

export async function addIntention(db: IntentionDatabase, id: string, text: string): Promise<void> {
  await db.runAsync('INSERT INTO intentions (id, text, active) VALUES (?, ?, 1)', id, text);
}

export async function editIntention(db: IntentionDatabase, id: string, text: string): Promise<void> {
  await db.runAsync('UPDATE intentions SET text = ? WHERE id = ? AND active = 1', text, id);
}

export async function deactivateIntention(db: IntentionDatabase, id: string): Promise<void> {
  await db.runAsync('UPDATE intentions SET active = 0 WHERE id = ?', id);
}
