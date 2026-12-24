import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from './migrations.ts';
import { addTask, editTask, listTasks, setTaskStatus, undoTaskArchive, validateTask } from './tasks.ts';

test('capture, edit, link and all status changes persist across reopening', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tasks-'));
  let db = new DatabaseSync(join(dir, 'test.sqlite'));
  const adapter = () => ({
    async execAsync(sql: string) { db.exec(sql); },
    async getFirstAsync<T>(sql: string) { return (db.prepare(sql).get() ?? null) as T | null; },
    async getAllAsync<T>(sql: string, ...params: (string | number | null)[]) { return db.prepare(sql).all(...params) as T[]; },
    async runAsync(sql: string, ...params: (string | number | null)[]) { return db.prepare(sql).run(...params); },
  });
  try {
    await migrate(adapter());
    await addTask(adapter(), 'goal', { title: ' Example goal ', kind: 'goal', dueDate: null, goalId: null });
    await addTask(adapter(), 'action', { title: 'Example action', kind: 'next_action', dueDate: '2030-05-01', goalId: 'goal' });
    await addTask(adapter(), 'task', { title: 'Example task', kind: 'task', dueDate: null, goalId: null });
    await editTask(adapter(), 'task', { title: 'Revised task', kind: 'task', dueDate: '2032-02-29', goalId: null });
    for (const status of ['waiting', 'done', 'archived', 'open'] as const) {
      await setTaskStatus(adapter(), 'action', status);
      assert.equal((await listTasks(adapter())).find(item => item.id === 'action')?.status, status);
    }
    await setTaskStatus(adapter(), 'action', 'archived');
    assert.equal(await undoTaskArchive(adapter(), 'action', 'waiting'), true);
    assert.equal(await undoTaskArchive(adapter(), 'action', 'done'), false);
    assert.equal((await listTasks(adapter())).find(item => item.id === 'action')?.status, 'waiting');
    await setTaskStatus(adapter(), 'action', 'open');
    await setTaskStatus(adapter(), 'goal', 'archived');
    db.close(); db = new DatabaseSync(join(dir, 'test.sqlite'));
    await migrate(adapter());
    assert.deepEqual((await listTasks(adapter())).map(item => ({ ...item })), [
      { id: 'goal', title: 'Example goal', kind: 'goal', status: 'archived', dueDate: null, goalId: null },
      { id: 'action', title: 'Example action', kind: 'next_action', status: 'open', dueDate: '2030-05-01', goalId: 'goal' },
      { id: 'task', title: 'Revised task', kind: 'task', status: 'open', dueDate: '2032-02-29', goalId: null },
    ]);
    await assert.rejects(editTask(adapter(), 'goal', { title: 'Example goal', kind: 'task', dueDate: null, goalId: null }), /linked next actions/);
    await editTask(adapter(), 'action', { title: 'Example action', kind: 'task', dueDate: null, goalId: null });
    await editTask(adapter(), 'goal', { title: 'Example goal', kind: 'task', dueDate: null, goalId: null });
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('rejects invalid titles, dates and goal links', async () => {
  assert.ok(validateTask({ title: ' ', kind: 'task', dueDate: null, goalId: null }));
  for (const dueDate of ['2030-02-29', '2030-13-01', 'tomorrow']) assert.ok(validateTask({ title: 'Example', kind: 'task', dueDate, goalId: null }));
  assert.equal(validateTask({ title: 'Example', kind: 'task', dueDate: '2032-02-29', goalId: null }), null);
  const db = new DatabaseSync(':memory:');
  const adapter = {
    async execAsync(sql: string) { db.exec(sql); },
    async getFirstAsync<T>(sql: string) { return (db.prepare(sql).get() ?? null) as T | null; },
    async getAllAsync<T>(sql: string, ...params: (string | number | null)[]) { return db.prepare(sql).all(...params) as T[]; },
    async runAsync(sql: string, ...params: (string | number | null)[]) { return db.prepare(sql).run(...params); },
  };
  try {
    await migrate(adapter);
    await addTask(adapter, 'task', { title: 'Example', kind: 'task', dueDate: null, goalId: null });
    await assert.rejects(addTask(adapter, 'action', { title: 'Action', kind: 'next_action', dueDate: null, goalId: 'task' }), /valid goal/);
    await assert.rejects(editTask(adapter, 'task', { title: 'Example', kind: 'next_action', dueDate: null, goalId: 'task' }), /own goal/);
  } finally { db.close(); }
});
