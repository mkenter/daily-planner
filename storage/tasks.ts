import type { Task, TaskKind, TaskStatus } from './contracts';

export interface TaskDatabase {
  getAllAsync<T>(sql: string, ...params: (string | number | null)[]): Promise<T[]>;
  runAsync(sql: string, ...params: (string | number | null)[]): Promise<unknown>;
}

export interface TaskDetails { title: string; kind: TaskKind; dueDate: string | null; goalId: string | null }

export function validateTask(details: TaskDetails): string | null {
  if (!details.title.trim()) return 'Enter a title.';
  if (details.dueDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(details.dueDate);
    if (!match) return 'Enter a due date as YYYY-MM-DD.';
    const date = new Date(`${details.dueDate}T00:00:00Z`);
    if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== details.dueDate) return 'Enter a valid due date.';
  }
  if (details.kind !== 'next_action' && details.goalId) return 'Only a next action can have a goal.';
  return null;
}

export async function listTasks(db: TaskDatabase): Promise<Task[]> {
  return db.getAllAsync<Task>('SELECT id, title, kind, status, due_date AS dueDate, goal_id AS goalId FROM tasks ORDER BY rowid');
}

async function checkDetails(db: TaskDatabase, details: TaskDetails): Promise<void> {
  const error = validateTask(details);
  if (error) throw new Error(error);
  if (details.goalId) {
    const goals = await db.getAllAsync<{ id: string }>("SELECT id FROM tasks WHERE id = ? AND kind = 'goal'", details.goalId);
    if (!goals.length) throw new Error('Select a valid goal.');
  }
}

export async function addTask(db: TaskDatabase, id: string, details: TaskDetails): Promise<void> {
  await checkDetails(db, details);
  await db.runAsync('INSERT INTO tasks (id, title, kind, status, due_date, goal_id) VALUES (?, ?, ?, ?, ?, ?)', id, details.title.trim(), details.kind, 'open', details.dueDate || null, details.goalId);
}

export async function editTask(db: TaskDatabase, id: string, details: TaskDetails): Promise<void> {
  if (details.goalId === id) throw new Error('An item cannot be its own goal.');
  await checkDetails(db, details);
  // A goal with linked actions must remain a goal, preserving the meaning of existing links.
  if (details.kind !== 'goal') {
    const links = await db.getAllAsync<{ id: string }>('SELECT id FROM tasks WHERE goal_id = ? LIMIT 1', id);
    if (links.length) throw new Error('Remove linked next actions before changing this goal’s type.');
  }
  await db.runAsync('UPDATE tasks SET title = ?, kind = ?, due_date = ?, goal_id = ? WHERE id = ?', details.title.trim(), details.kind, details.dueDate || null, details.goalId, id);
}

export async function setTaskStatus(db: TaskDatabase, id: string, status: TaskStatus): Promise<void> {
  await db.runAsync('UPDATE tasks SET status = ? WHERE id = ?', status, id);
}


export async function undoTaskArchive(db: TaskDatabase, id: string, previous: Exclude<TaskStatus, 'archived'>): Promise<boolean> {
  const restored = await db.getAllAsync<{ id: string }>(
    "UPDATE tasks SET status = ? WHERE id = ? AND status = 'archived' RETURNING id", previous, id,
  );
  return restored.length > 0;
}
