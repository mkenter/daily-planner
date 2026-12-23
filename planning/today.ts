import type { PlanDecision, Task } from '../storage/contracts';
import { listTasks, setTaskStatus, type TaskDatabase } from '../storage/tasks';
import { draftToday, type Commitment, type DraftItem, type DraftProvider } from './draft';

// Reopening from the background is an app open; transient inactive states are not.
export function shouldRefreshCalendarOnOpen(previous: string | null, next: string, internalFlow: boolean): boolean {
  return previous === 'background' && next === 'active' && !internalFlow;
}

// A picker result can arrive before its corresponding active event.
export function createPickerLifecycle() {
  let pending = false;
  let background = false;
  let settled = false;
  return {
    start() { pending = true; background = false; settled = false; },
    finish(currentState: string | null) {
      settled = true;
      if (!background && currentState !== 'background') pending = false;
    },
    transition(state: string): boolean {
      if (!pending) return false;
      if (state === 'background') background = true;
      if (state === 'active' && background) {
        if (settled) pending = false;
        else background = false;
        return true;
      }
      return pending;
    },
  };
}

export const todayLoadError = 'Could not load Today.';
export async function automaticRefresh(refresh: () => Promise<void>, setError: (update: (current: string) => string) => void): Promise<void> {
  try {
    await refresh();
    setError(current => current === todayLoadError ? '' : current);
  } catch {
    setError(() => todayLoadError);
  }
}

type ErrorReporter = (message: string | ((current: string) => string)) => void;

export async function runTodayAction(work: () => Promise<void>, refresh: (report: ErrorReporter) => Promise<void>, report: ErrorReporter) {
  report('');
  try {
    await work();
    await refresh(report);
  } catch (error) {
    report(error instanceof Error ? error.message : 'Could not update Today.');
  }
}

export interface TodayDatabase extends TaskDatabase { execAsync(sql: string): Promise<void> }
export const maxTodayEntries = 5;
export type Entry = DraftItem & { entryId: string; accepted: boolean };
export type TodayState = { tasks: Task[]; commitments: (Commitment & { id: string })[]; decisions: PlanDecision[]; entries: Entry[] };
export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
const id = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export async function loadToday(db: TodayDatabase, day: string): Promise<TodayState> {
  const [tasks, commitments, decisions, rows] = await Promise.all([
    listTasks(db),
    db.getAllAsync<Commitment & { id: string }>('SELECT id, title, start_time AS start, end_time AS end FROM commitments WHERE local_date = ? ORDER BY start_time', day),
    db.getAllAsync<PlanDecision>('SELECT id, local_date AS localDate, task_id AS taskId, decision FROM plan_decisions WHERE local_date = ? ORDER BY local_date DESC', day),
    db.getAllAsync<{ entryId: string; taskId: string; whyNow: string; optional: number; accepted: number; proposedTitle: string | null }>('SELECT entry_id AS entryId, task_id AS taskId, why_now AS whyNow, optional, accepted, proposed_title AS proposedTitle FROM today_entries WHERE local_date = ? ORDER BY rowid', day),
  ]);
  return { tasks, commitments, decisions, entries: rows.map(r => ({ ...r, optional: !!r.optional, accepted: !!r.accepted, proposedTitle: r.proposedTitle ?? undefined })) };
}
async function transaction(db: TodayDatabase, work: () => Promise<void>) {
  await db.execAsync('BEGIN IMMEDIATE');
  try { await work(); await db.execAsync('COMMIT'); } catch (error) { await db.execAsync('ROLLBACK'); throw error; }
}
async function insertEntry(db: TodayDatabase, day: string, item: DraftItem) {
  await db.runAsync('INSERT INTO today_entries (local_date, entry_id, task_id, why_now, optional, accepted, proposed_title) VALUES (?, ?, ?, ?, ?, 0, ?)', day, id(), item.taskId, item.whyNow, item.optional ? 1 : 0, item.proposedTitle ?? null);
}
export function isPackedDay(commitments: Commitment[]): boolean {
  const intervals = commitments.map(c => {
    const [sh, sm] = c.start.split(':').map(Number); const [eh, em] = c.end.split(':').map(Number);
    return [sh * 60 + sm, eh * 60 + em] as const;
  }).sort((a, b) => a[0] - b[0]);
  let minutes = 0; let coveredUntil = 0;
  for (const [start, end] of intervals) {
    minutes += Math.max(0, end - Math.max(start, coveredUntil));
    coveredUntil = Math.max(coveredUntil, end);
  }
  return minutes >= 360;
}
export function activePlanEntries({ entries, tasks }: TodayState): Entry[] {
  const archived = new Set(tasks.filter(task => task.status === 'archived').map(task => task.id));
  return entries.filter(entry => !archived.has(entry.taskId));
}

export async function generateToday(db: TodayDatabase, day: string, provider: DraftProvider, signal: AbortSignal, swapId?: string, calendarBusy: Commitment[] = [], allowMore = false): Promise<boolean> {
  const state = await loadToday(db, day);
  const activeEntries = activePlanEntries(state);
  const target = swapId && activeEntries.find(e => e.entryId === swapId && !e.accepted);
  if (swapId && !target) throw new Error('This suggestion is no longer available.');
  const protectedEntries = swapId ? activeEntries : activeEntries.filter(e => e.accepted);
  const remaining = maxTodayEntries - protectedEntries.length + (target ? 1 : 0);
  if (remaining <= 0) return false;
  const excluded = new Set(protectedEntries.map(e => e.taskId));
  const inputTasks = state.tasks.filter(t => !excluded.has(t.id));
  const commitments = [...state.commitments, ...calendarBusy];
  const detectedPacked = isPackedDay(commitments);
  const result = await draftToday({
    today: day, tasks: inputTasks, commitments, decisions: state.decisions,
    packed: detectedPacked && !allowMore, capacityOverride: detectedPacked && allowMore,
  }, provider, signal);
  if (result.status !== 'ready' || signal.aborted) return false;
  const existingOptional = protectedEntries.some(e => e.optional && e.entryId !== swapId);
  const items = result.items.filter(item => !item.optional || !existingOptional).slice(0, swapId ? Math.min(1, remaining) : remaining);
  if (swapId && !items.length) return false;
  await transaction(db, async () => {
    const current = await loadToday(db, day);
    if (JSON.stringify(current) !== JSON.stringify(state)) throw new Error('Today changed while the draft was being generated. Please request it again.');
    if (items.length) {
      // Reopening an archived task after redrafting must not overfill the plan.
      await db.runAsync(`DELETE FROM today_entries WHERE local_date = ?
        AND task_id IN (SELECT id FROM tasks WHERE status = 'archived')`, day);
    }
    if (swapId) await db.runAsync('DELETE FROM today_entries WHERE local_date = ? AND entry_id = ? AND accepted = 0', day, swapId);
    else await db.runAsync('DELETE FROM today_entries WHERE local_date = ? AND accepted = 0', day);
    for (const item of items) await insertEntry(db, day, item);
  });
  return true;
}
export async function decideToday(db: TodayDatabase, day: string, entryId: string, decision: 'keep' | 'not_today'): Promise<void> {
  await transaction(db, async () => {
    const state = await loadToday(db, day);
    const entry = activePlanEntries(state).find(e => e.entryId === entryId && !e.accepted);
    if (!entry) throw new Error('This suggestion is no longer available.');
    let taskId = entry.taskId;
    if (decision === 'keep' && entry.proposedTitle) {
      const goal = state.tasks.find(t => t.id === entry.taskId && t.kind === 'goal' && t.status === 'open');
      if (!goal) throw new Error('The goal is no longer available.');
      taskId = id();
      await db.runAsync("INSERT INTO tasks (id, title, kind, status, due_date, goal_id) VALUES (?, ?, 'next_action', 'open', NULL, ?)", taskId, entry.proposedTitle, goal.id);
      await db.runAsync('UPDATE today_entries SET task_id = ?, proposed_title = NULL WHERE local_date = ? AND entry_id = ?', taskId, day, entryId);
    }
    await db.runAsync('INSERT INTO plan_decisions (id, local_date, task_id, decision) VALUES (?, ?, ?, ?) ON CONFLICT(local_date, task_id) DO UPDATE SET decision = excluded.decision', id(), day, decision === 'not_today' ? entry.taskId : taskId, decision);
    if (decision === 'keep') await db.runAsync('UPDATE today_entries SET accepted = 1 WHERE local_date = ? AND entry_id = ?', day, entryId);
    else await db.runAsync('DELETE FROM today_entries WHERE local_date = ? AND entry_id = ?', day, entryId);
  });
}
export async function saveCommitment(db: TodayDatabase, day: string, title: string, start: string, end: string, commitmentId?: string) {
  if (!title.trim() || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || start >= end) throw new Error('Enter a title and valid start and end times (HH:MM).');
  if (commitmentId) {
    const updated = await db.getAllAsync<{ id: string }>(
      'UPDATE commitments SET title = ?, start_time = ?, end_time = ? WHERE id = ? AND local_date = ? RETURNING id',
      title.trim(), start, end, commitmentId, day,
    );
    if (!updated.length) throw new Error('This commitment is no longer available.');
    return;
  }
  await db.runAsync('INSERT INTO commitments (id, local_date, title, start_time, end_time) VALUES (?, ?, ?, ?, ?)', id(), day, title.trim(), start, end);
}

export async function completeTodayTask(db: TodayDatabase, day: string, entryId: string, completed = true): Promise<void> {
  await transaction(db, async () => {
    const { entries, tasks } = await loadToday(db, day);
    const entry = entries.find(item => item.entryId === entryId && item.accepted);
    const task = entry && tasks.find(item => item.id === entry.taskId);
    if (!task || (completed ? task.status !== 'open' && task.status !== 'waiting' : task.status !== 'done')) {
      throw new Error(completed ? 'This task is no longer open in your plan.' : 'This task is no longer done in your plan.');
    }
    await setTaskStatus(db, task.id, completed ? 'done' : 'open');
  });
}

export async function deletePlannerTask(db: TodayDatabase, taskId: string): Promise<void> {
  await transaction(db, async () => {
    await db.runAsync('UPDATE tasks SET goal_id = NULL WHERE goal_id = ?', taskId);
    await db.runAsync('DELETE FROM today_entries WHERE task_id = ?', taskId);
    await db.runAsync('DELETE FROM plan_decisions WHERE task_id = ?', taskId);
    await db.runAsync('DELETE FROM tasks WHERE id = ?', taskId);
  });
}
