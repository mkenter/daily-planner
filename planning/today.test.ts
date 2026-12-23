import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '../storage/migrations';
import { addTask } from '../storage/tasks';
import { addCommitment, decideToday, generateToday, loadToday, shouldRefreshCalendarOnOpen, createPickerLifecycle, type TodayDatabase } from './today';

const day = '2030-01-01';
const signal = new AbortController().signal;
const response = (...items: object[]) => async () => JSON.stringify({ items });
const item = (taskId: string) => ({ taskId, reason: 'progress', optional: false, proposedTitle: null });
function setup(path = ':memory:') {
  const sql = new DatabaseSync(path);
  const db: TodayDatabase & { getFirstAsync<T>(sql: string): Promise<T | null> } = {
    async execAsync(query) { sql.exec(query); },
    async getFirstAsync<T>(query: string) { return (sql.prepare(query).get() ?? null) as T | null; },
    async getAllAsync<T>(query: string, ...params: (string | number | null)[]) { return sql.prepare(query).all(...params) as T[]; },
    async runAsync(query: string, ...params: (string | number | null)[]) { return sql.prepare(query).run(...params); },
  };
  return { db, sql };
}
async function seed(db: ReturnType<typeof setup>['db']) {
  await migrate(db);
  for (const title of ['a', 'b', 'c']) await addTask(db, title, { title, kind: 'task', dueDate: null, goalId: null });
  await addTask(db, 'goal', { title: 'Goal', kind: 'goal', dueDate: null, goalId: null });
}
test('keep, swap and not today survive reload and invalid generation preserves accepted plan and commitments', async () => {
  const { db, sql } = setup();
  try {
    await seed(db); await addCommitment(db, day, 'Meeting', '09:00', '10:00');
    assert.equal(await generateToday(db, day, response(item('a'), item('b')), signal), true);
    let state = await loadToday(db, day);
    await decideToday(db, day, state.entries[0].entryId, 'keep');
    await generateToday(db, day, response(item('c')), signal, state.entries[1].entryId);
    state = await loadToday(db, day);
    assert.deepEqual(state.entries.map(e => [e.taskId, e.accepted]), [['a', true], ['c', false]]);
    await decideToday(db, day, state.entries[1].entryId, 'not_today');
    state = await loadToday(db, day);
    assert.equal(state.decisions.find(d => d.taskId === 'c')?.decision, 'not_today');
    assert.equal(await generateToday(db, day, response(item('c')), signal), false);
    assert.deepEqual((await loadToday(db, day)).entries.map(e => e.taskId), ['a']);
    assert.equal((await loadToday(db, day)).commitments[0].title, 'Meeting');
    assert.equal((await loadToday(db, day)).tasks.find(t => t.id === 'c')?.status, 'open');
    assert.equal(await generateToday(db, '2030-01-02', response(item('c')), signal), true);
  } finally { sql.close(); }
});
test('kept items, skipped decisions and commitments survive closing and reopening the database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'today-'));
  const path = join(dir, 'planner.sqlite');
  let connection = setup(path);
  try {
    await seed(connection.db);
    await addCommitment(connection.db, day, 'Appointment', '11:00', '12:00');
    await generateToday(connection.db, day, response(item('a'), item('b')), signal);
    const entries = (await loadToday(connection.db, day)).entries;
    await decideToday(connection.db, day, entries[0].entryId, 'keep');
    await decideToday(connection.db, day, entries[1].entryId, 'not_today');
    connection.sql.close();
    connection = setup(path);
    await migrate(connection.db);
    const restored = await loadToday(connection.db, day);
    assert.deepEqual(restored.entries.map(e => [e.taskId, e.accepted]), [['a', true]]);
    assert.equal(restored.decisions.find(d => d.taskId === 'b')?.decision, 'not_today');
    assert.equal(restored.commitments[0].title, 'Appointment');
  } finally { connection.sql.close(); rmSync(dir, { recursive: true, force: true }); }
});
test('proposed action is only saved explicitly on keep without editing the goal', async () => {
  const { db, sql } = setup();
  try {
    await seed(db);
    const proposal = { taskId: 'goal', reason: 'long_term', optional: true, proposedTitle: 'Write an outline' };
    assert.equal(await generateToday(db, day, response(proposal), signal), true);
    let state = await loadToday(db, day);
    assert.equal(state.tasks.length, 4);
    await decideToday(db, day, state.entries[0].entryId, 'keep');
    state = await loadToday(db, day);
    assert.equal(state.tasks.find(t => t.id === 'goal')?.title, 'Goal');
    assert.equal(state.tasks.find(t => t.title === 'Write an outline')?.goalId, 'goal');
    assert.equal(state.entries[0].accepted, true);
    assert.equal(state.entries[0].taskId, state.tasks.find(t => t.title === 'Write an outline')?.id);
  } finally { sql.close(); }
});
test('failed swap retains the original and invalid commitments are rejected', async () => {
  const { db, sql } = setup();
  try {
    await seed(db);
    await assert.rejects(addCommitment(db, day, '', '10:00', '09:00'));
    await generateToday(db, day, response(item('a')), signal);
    const before = await loadToday(db, day);
    assert.equal(await generateToday(db, day, async () => '{', signal, before.entries[0].entryId), false);
    assert.deepEqual((await loadToday(db, day)).entries, before.entries);
  } finally { sql.close(); }
});
test('a response cannot overwrite changes made while it was in flight', async () => {
  const { db, sql } = setup();
  try {
    await seed(db);
    await assert.rejects(generateToday(db, day, async () => {
      await addCommitment(db, day, 'New meeting', '12:00', '13:00');
      return JSON.stringify({ items: [item('a')] });
    }, signal), /changed while/);
    const state = await loadToday(db, day);
    assert.equal(state.entries.length, 0);
    assert.equal(state.commitments[0].title, 'New meeting');
  } finally { sql.close(); }
});

test('overlapping commitments count occupied time once and decision context is bounded', async () => {
  const { db, sql } = setup();
  try {
    await seed(db);
    await addCommitment(db, day, 'First', '09:00', '12:00');
    await addCommitment(db, day, 'Second', '10:00', '13:00');
    await db.runAsync('INSERT INTO plan_decisions VALUES (?, ?, ?, ?)', 'old', '2020-01-01', 'a', 'not_today');
    let context: { packed: boolean; decisions: unknown[] } | undefined;
    const ok = await generateToday(db, day, async request => { context = JSON.parse(request.input); return JSON.stringify({ items: [item('a')] }); }, signal);
    assert.equal(ok, true);
    assert.equal(context?.packed, false);
    assert.deepEqual(context?.decisions, []);
    assert.throws(() => sql.exec("UPDATE today_entries SET accepted = 2"), /Invalid today boolean/);
    assert.throws(() => sql.exec("INSERT INTO today_entries VALUES ('2030-01-01','bad','a','reason',2,0,NULL)"), /Invalid today boolean/);
  } finally { sql.close(); }
});

test('automatic refresh clears only a recovered load error', async () => {
  const { automaticRefresh, todayLoadError } = await import('./today');
  let error = '';
  const setError = (update: (current: string) => string) => { error = update(error); };
  await automaticRefresh(async () => { throw new Error('offline'); }, setError);
  assert.equal(error, todayLoadError);
  await automaticRefresh(async () => {}, setError);
  assert.equal(error, '');
  error = 'A valid draft was unavailable.';
  await automaticRefresh(async () => {}, setError);
  assert.equal(error, 'A valid draft was unavailable.');
});
test('calendar busy time affects capacity and is sent only as anonymous intervals on draft', async () => {
  const { db, sql } = setup();
  try {
    await seed(db); await addCommitment(db, day, 'Manual', '09:00', '10:00');
    let input: any;
    const result = await generateToday(db, day, async request => { input = JSON.parse(request.input); return JSON.stringify({ items: [] }); }, signal, undefined,
      [{ title: 'Busy', start: '09:30', end: '15:30' }]);
    assert.equal(result, true); assert.equal(input.packed, true);
    assert.deepEqual(input.busyIntervals, [{ start: '09:00', end: '10:00' }, { start: '09:30', end: '15:30' }]);
    assert.equal(input.commitments, undefined);
    assert.deepEqual((await loadToday(db, day)).commitments.map(c => ({ ...c })), [{ title: 'Manual', start: '09:00', end: '10:00' }]);
  } finally { sql.close(); }
});

test('calendar refreshes when the user reopens the app, not on transient or internal transitions', () => {
  assert.equal(shouldRefreshCalendarOnOpen('background', 'active', false), true);
  assert.equal(shouldRefreshCalendarOnOpen('background', 'active', true), false);
  assert.equal(shouldRefreshCalendarOnOpen('inactive', 'active', false), false);
  assert.equal(shouldRefreshCalendarOnOpen('active', 'background', false), false);
});

test('picker lifecycle consumes its return regardless of result and active event order', () => {
  for (const resultFirst of [true, false]) {
    const picker = createPickerLifecycle(); picker.start();
    assert.equal(picker.transition('background'), true);
    if (resultFirst) picker.finish('background');
    assert.equal(picker.transition('active'), true);
    if (!resultFirst) picker.finish('active');
    assert.equal(picker.transition('background'), false);
    assert.equal(picker.transition('active'), false);
  }
  const failed = createPickerLifecycle(); failed.start(); failed.finish('active');
  assert.equal(failed.transition('background'), false);
});
