export type TaskKind = 'task' | 'goal' | 'next_action';
export type TaskStatus = 'open' | 'waiting' | 'done' | 'archived';
export interface Task {
  id: string;
  title: string;
  kind: TaskKind;
  status: TaskStatus;
  dueDate: string | null;
  goalId: string | null;
}
export interface PlanDecision {
  id: string;
  localDate: string;
  taskId: string;
  decision: string;
}
export interface Intention {
  id: string;
  text: string;
  active: boolean;
}
