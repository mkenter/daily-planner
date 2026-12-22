import type { Intention, PlanDecision, Task } from './contracts';

export const syntheticTasks: Task[] = [
  { id: 'task-1', title: 'Example task', kind: 'task', status: 'open', dueDate: '2030-05-01', goalId: null },
  { id: 'goal-1', title: 'Example goal', kind: 'goal', status: 'open', dueDate: null, goalId: null },
  { id: 'action-1', title: 'Example next action', kind: 'next_action', status: 'waiting', dueDate: null, goalId: 'goal-1' },
];
export const syntheticDecisions: PlanDecision[] = [
  { id: 'decision-1', localDate: '2030-04-30', taskId: 'task-1', decision: 'selected' },
];
export const syntheticIntentions: Intention[] = [
  { id: 'intention-1', text: 'Example intention', active: true },
];
