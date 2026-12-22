import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from './migrations.ts';
import { activeIntentions, addIntention, editIntention, deactivateIntention } from './intentions.ts';

test('intentions can be added, edited and deactivated across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'intentions-'));
  let db = new DatabaseSync(join(dir, 'test.sqlite'));
  const adapter = () => ({
    async execAsync(sql: string) { db.exec(sql); },
    async getFirstAsync<T>(sql: string) { return (db.prepare(sql).get() ?? null) as T | null; },
    async getAllAsync<T>(sql: string, ...params: (string | number)[]) { return db.prepare(sql).all(...params) as T[]; },
    async runAsync(sql: string, ...params: (string | number)[]) { return db.prepare(sql).run(...params); },
  });
  try {
    await migrate(adapter());
    await addIntention(adapter(), 'one', 'Be present');
    await addIntention(adapter(), 'two', 'Take breaks');
    await editIntention(adapter(), 'one', 'Be patient');
    await deactivateIntention(adapter(), 'two');
    db.close(); db = new DatabaseSync(join(dir, 'test.sqlite'));
    await migrate(adapter());
    assert.deepEqual(await activeIntentions(adapter()), [{ id: 'one', text: 'Be patient', active: true }]);
    assert.equal(db.prepare('SELECT active FROM intentions WHERE id = ?').get('two')?.active, 0);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
