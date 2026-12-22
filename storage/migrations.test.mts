import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from './migrations.ts';

function adapter(db: DatabaseSync) {
  return {
    async execAsync(sql: string) { db.exec(sql); },
    async getFirstAsync<T>(sql: string) { return (db.prepare(sql).get() ?? null) as T | null; },
  };
}

test('migration is repeatable and data survives reopening with stable IDs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'planner-test-'));
  const path = join(dir, 'test.sqlite');
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path);
    await migrate(adapter(db));
    db.exec("INSERT INTO tasks VALUES ('task-1','Example task','task','open','2030-05-01',NULL); INSERT INTO plan_decisions VALUES ('decision-1','2030-04-30','task-1','selected'); INSERT INTO intentions VALUES ('intention-1','Example intention',1)");
    await migrate(adapter(db));
    db.close();
    db = undefined;
    db = new DatabaseSync(path);
    await migrate(adapter(db));
    assert.deepEqual({ ...db.prepare('SELECT * FROM plan_decisions').get() }, { id: 'decision-1', local_date: '2030-04-30', task_id: 'task-1', decision: 'selected' });
    assert.equal(db.prepare('SELECT due_date FROM tasks WHERE id = ?').get('task-1')?.due_date, '2030-05-01');
    db.prepare('UPDATE intentions SET text = ?, active = 0 WHERE id = ?').run('Revised example', 'intention-1');
    assert.equal(db.prepare('SELECT text FROM intentions WHERE id = ?').get('intention-1')?.text, 'Revised example');
    assert.throws(() => db!.exec("INSERT INTO plan_decisions VALUES ('bad','2030-05-01','missing','selected')"));
  } finally {
    try { db?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('rejects databases from a newer schema', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA user_version = 999');
  await assert.rejects(migrate(adapter(db)), /Unsupported database version/);
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 999);
  db.close();
});

test('rejects negative schema versions without changing them', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA user_version = -1');
    await assert.rejects(migrate(adapter(db)), /Unsupported database version/);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, -1);
  } finally { db.close(); }
});
