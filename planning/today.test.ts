import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '../storage/migrations';
import { addTask, listTasks, setTaskStatus } from '../storage/tasks';
import { readSources, refreshSavedSources, refreshSources, saveSources } from '../calendar/calendar';
import { activePlanEntries, completeTodayTask, deletePlannerTask, saveCommitment, decideToday, generateToday, loadToday, shouldRefreshCalendarOnOpen, createPickerLifecycle, type TodayDatabase } from './today';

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
    await seed(db); await saveCommitment(db, day, 'Meeting', '09:00', '10:00');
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
    await saveCommitment(connection.db, day, 'Appointment', '11:00', '12:00');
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
    await assert.rejects(saveCommitment(db, day, '', '10:00', '09:00'));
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
      await saveCommitment(db, day, 'New meeting', '12:00', '13:00');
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
    await saveCommitment(db, day, 'First', '09:00', '12:00');
    await saveCommitment(db, day, 'Second', '10:00', '13:00');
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
test('calendar refresh persists the fetched snapshot before a failed Today reload reports to Settings', async () => {
  const { automaticRefresh, runTodayAction, todayLoadError } = await import('./today');
  const { db, sql } = setup();
  try {
    await seed(db);
    const source = { id: 'synthetic', url: 'https://example.test/calendar' };
    const feed = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:test',
      'DTSTART:20300101T090000', 'DTEND:20300101T100000', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
    let saved: string | null = null;
    const store = {
      async getItemAsync() { return saved; },
      async setItemAsync(_key: string, value: string) { saved = value; },
    };
    await saveSources(store, [source]);
    const unavailableDb = {
      ...db,
      async getAllAsync() { throw new Error('SQLite read failed'); },
    };
    let settingsError = '';
    const report = (update: string | ((current: string) => string)) => {
      settingsError = typeof update === 'function' ? update(settingsError) : update;
    };
    let snapshotAtReload: string | undefined;
    await runTodayAction(async () => {
      await refreshSavedSources(store, day, async () => new Response(feed));
    }, onRefreshError => automaticRefresh(async () => {
      snapshotAtReload = (await readSources(store))[0].snapshot?.day;
      await loadToday(unavailableDb, day);
    }, onRefreshError), report);
    assert.equal(settingsError, todayLoadError);
    assert.equal(snapshotAtReload, day);
    assert.deepEqual((await readSources(store))[0].snapshot?.intervals, [{ title: 'Busy', start: '09:00', end: '10:00' }]);
  } finally { sql.close(); }
});

test('calendar busy time affects capacity and is sent only as anonymous intervals on draft', async () => {
  const { db, sql } = setup();
  try {
    await seed(db); await saveCommitment(db, day, 'Manual', '09:00', '10:00');
    let input: any;
    const result = await generateToday(db, day, async request => { input = JSON.parse(request.input); return JSON.stringify({ items: [] }); }, signal, undefined,
      [{ title: 'Busy', start: '09:30', end: '15:30' }]);
    assert.equal(result, true); assert.equal(input.packed, true);
    assert.deepEqual(input.busyIntervals, [{ start: '09:00', end: '10:00' }, { start: '09:30', end: '15:30' }]);
    assert.equal(input.commitments, undefined);
    assert.deepEqual((await loadToday(db, day)).commitments.map(({ title, start, end }) => ({ title, start, end })), [{ title: 'Manual', start: '09:00', end: '10:00' }]);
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

test('capture without a calendar, review a goal suggestion, and complete a kept task in the Inbox database', async () => {
  const { db, sql } = setup();
  try {
    await migrate(db);
    await addTask(db, 'capture', { title: 'Send agenda', kind: 'task', dueDate: null, goalId: null });
    await addTask(db, 'goal', { title: 'Plan a trip', kind: 'goal', dueDate: null, goalId: null });
    await generateToday(db, day, response(item('capture'), {
      taskId: 'goal', reason: 'long_term', optional: true, proposedTitle: 'List three destinations',
    }), signal);
    const [task, suggestion] = (await loadToday(db, day)).entries;
    await assert.rejects(completeTodayTask(db, day, task.entryId), /no longer open/);
    await decideToday(db, day, task.entryId, 'keep');
    await completeTodayTask(db, day, task.entryId);
    await assert.rejects(completeTodayTask(db, day, task.entryId), /no longer open/);
    assert.equal((await listTasks(db)).find(result => result.id === 'capture')?.status, 'done');
    assert.equal((await loadToday(db, day)).entries[0].accepted, true);
    await completeTodayTask(db, day, task.entryId, false);
    assert.equal((await listTasks(db)).find(result => result.id === 'capture')?.status, 'open');
    await assert.rejects(completeTodayTask(db, day, task.entryId, false), /no longer done/);
    await setTaskStatus(db, 'capture', 'waiting');
    await completeTodayTask(db, day, task.entryId);
    assert.equal((await listTasks(db)).find(result => result.id === 'capture')?.status, 'done');
    await setTaskStatus(db, 'capture', 'archived');
    await assert.rejects(completeTodayTask(db, day, task.entryId, false), /no longer done/);
    assert.equal((await loadToday(db, day)).entries[0].accepted, true);
    await decideToday(db, day, suggestion.entryId, 'keep');
    assert.equal((await listTasks(db)).find(result => result.goalId === 'goal')?.title, 'List three destinations');
  } finally { sql.close(); }
});

test('an all-day busy block survives a limited-view feed and the user can override packed capacity', async () => {
  const { db, sql } = setup();
  try {
    await seed(db);
    const allDay = 'BEGIN:VEVENT\nUID:day\nDTSTART;VALUE=DATE:20300101\nDTEND;VALUE=DATE:20300102\nEND:VEVENT\n';
    const timed = 'BEGIN:VEVENT\nUID:timed\nDTSTART:20300101T100000\nDTEND:20300101T110000\nEND:VEVENT\n';
    const source = { id: 'limited', url: 'https://example.test/calendar' };
    const refresh = (events: string) => refreshSources([source], day, async () =>
      new Response(`BEGIN:VCALENDAR\nVERSION:2.0\n${events}END:VCALENDAR\n`));
    assert.deepEqual((await refresh(allDay)).view.intervals, [{ title: 'Busy', start: '00:00', end: '24:00' }]);
    assert.deepEqual((await refresh(timed)).view.intervals, [{ title: 'Busy', start: '10:00', end: '11:00' }]);
    const mixed = await refresh(allDay + timed);
    assert.equal(mixed.view.status, 'fresh');
    assert.deepEqual(mixed.sources[0].snapshot?.intervals, mixed.view.intervals);
    const stale = await refreshSources(mixed.sources, day, async () => new Response(null, { status: 503 }));
    assert.equal(stale.view.status, 'stale');
    assert.deepEqual(stale.view.intervals, mixed.view.intervals);
    const busyTimes = stale.view.intervals;
    const provider = (override: boolean) => async ({ input }: { input: string }) => {
      const context = JSON.parse(input);
      assert.equal(context.packed, !override);
      assert.equal(context.capacityOverride, override ? true : undefined);
      assert.deepEqual(context.busyIntervals, [{ start: '00:00', end: '24:00' }]);
      return JSON.stringify({ items: [item('a')] });
    };
    // Capture the provider input separately, since draftToday intentionally handles provider errors.
    let received = false;
    assert.equal(await generateToday(db, day, async request => {
      const output = await provider(false)(request);
      received = true;
      return output;
    }, signal, undefined, busyTimes), false);
    assert.equal(received, true);
    assert.equal(await generateToday(db, day, provider(true), signal, undefined, busyTimes, true), true);
    assert.equal((await loadToday(db, day)).entries[0].taskId, 'a');
  } finally { sql.close(); }
});

test('editing a manual commitment updates its original row for today', async () => {
  const { db, sql } = setup();
  try {
    await migrate(db);
    await saveCommitment(db, day, 'Appointment', '09:00', '10:00');
    const [original] = (await loadToday(db, day)).commitments;
    await saveCommitment(db, day, 'Appointment', '10:00', '11:00', original.id);
    await assert.rejects(saveCommitment(db, '2030-01-02', 'Stale edit', '10:00', '11:00', original.id), /no longer available/);
    assert.deepEqual((await loadToday(db, day)).commitments.map(row => ({ ...row })), [{ ...original, start: '10:00', end: '11:00' }]);
  } finally { sql.close(); }
});


test('a full accepted plan avoids another provider request even with an open task', async () => {
  const { db, sql } = setup();
  try {
    await migrate(db);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (const id of ids) await addTask(db, id, { title: id, kind: 'task', dueDate: null, goalId: null });
    await generateToday(db, day, response(...ids.slice(0, 5).map(item)), signal);
    const { entries } = await loadToday(db, day);
    for (const entry of entries) await decideToday(db, day, entry.entryId, 'keep');
    let requests = 0;
    const generated = await generateToday(db, day, async () => {
      requests++;
      return JSON.stringify({ items: [item('f')] });
    }, signal);
    assert.equal(generated, false);
    assert.equal(requests, 0);
    assert.equal((await loadToday(db, day)).entries.length, 5);
  } finally { sql.close(); }
});


test('deleting a goal removes its plan references and preserves linked actions, with rollback on failure', async () => {
  const { db, sql } = setup();
  try {
    await seed(db);
    await addTask(db, 'linked', { title: 'Next step', kind: 'next_action', dueDate: null, goalId: 'goal' });
    await generateToday(db, day, response({ taskId: 'goal', reason: 'long_term', optional: true }), signal);
    const [entry] = (await loadToday(db, day)).entries;
    await decideToday(db, day, entry.entryId, 'keep');
    sql.exec("CREATE TRIGGER reject_delete BEFORE DELETE ON tasks BEGIN SELECT RAISE(ABORT, 'test failure'); END");
    await assert.rejects(deletePlannerTask(db, 'goal'), /test failure/);
    const before = await loadToday(db, day);
    assert.equal(before.tasks.find(task => task.id === 'linked')?.goalId, 'goal');
    assert.equal(before.entries[0].entryId, entry.entryId);
    assert.equal(before.decisions[0].taskId, 'goal');

    sql.exec('DROP TRIGGER reject_delete');
    await deletePlannerTask(db, 'goal');
    const after = await loadToday(db, day);
    assert.equal(after.tasks.some(task => task.id === 'goal'), false);
    assert.equal(after.tasks.find(task => task.id === 'linked')?.goalId, null);
    assert.deepEqual(after.entries, []);
    assert.deepEqual(after.decisions, []);
    assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { sql.close(); }
});


test('archiving one of five kept items frees a draft slot and reopening it does not overfill Today', async () => {
  const { db, sql } = setup();
  try {
    await migrate(db);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (const id of ids) await addTask(db, id, { title: id, kind: 'task', dueDate: null, goalId: null });
    await generateToday(db, day, response(...ids.slice(0, 5).map(item)), signal);
    for (const entry of (await loadToday(db, day)).entries) await decideToday(db, day, entry.entryId, 'keep');
    await setTaskStatus(db, 'a', 'archived');
    assert.equal(activePlanEntries(await loadToday(db, day)).length, 4);

    let candidates: string[] = [];
    assert.equal(await generateToday(db, day, async request => {
      candidates = JSON.parse(request.input).tasks.map((task: { id: string }) => task.id);
      return JSON.stringify({ items: [item('f')] });
    }, signal), true);
    assert.deepEqual(candidates, ['f']);
    const state = await loadToday(db, day);
    const replacement = state.entries.find(entry => entry.taskId === 'f')!;
    await decideToday(db, day, replacement.entryId, 'keep');
    await setTaskStatus(db, 'a', 'open');

    const restored = await loadToday(db, day);
    assert.deepEqual(activePlanEntries(restored).map(entry => entry.taskId), ids.slice(1));
    assert.equal(restored.tasks.find(task => task.id === 'a')?.status, 'open');
    assert.equal(restored.decisions.find(decision => decision.taskId === 'a')?.decision, 'keep');
  } finally { sql.close(); }
});
