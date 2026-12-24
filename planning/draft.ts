import { z } from 'zod';
import type { PlanDecision, Task } from '../storage/contracts';

export type Commitment = { title: string; start: string; end: string };
export type PlanningInput = { today: string; tasks: Task[]; commitments: Commitment[]; decisions: PlanDecision[]; packed: boolean; capacityOverride?: boolean };
export type DraftItem = { taskId: string; whyNow: string; optional: boolean; proposedTitle?: string };
export type DraftResult = { status: 'ready'; items: DraftItem[]; commitments: Commitment[] } | { status: 'unavailable'; items: []; commitments: Commitment[] };
export type DraftProvider = (request: { instructions: string; input: string }, signal: AbortSignal) => Promise<string>;

const schema = z.object({ items: z.array(z.object({ taskId: z.string().min(1), reason: z.enum(['deadline', 'progress', 'long_term']), optional: z.boolean(), proposedTitle: z.string().trim().min(1).max(200).nullable().optional() }).strict()).max(5) }).strict();
export const instructions = `Draft the smallest realistic Today list, based on real commitments, busy intervals, deadlines, dependencies and prior decisions. Five is a ceiling, never a quota: two or fewer can be enough. Keep important near-term work visible before its actual deadline without piling on all overdue work. Never invent a due date or start-by date. Treat Not today as a temporary rotation, not a penalty. On a packed day include only essential work and no optional extras. When capacityOverride is true, the user has confirmed more room than the calendar suggests. Use their capacity choice while retaining the busy intervals as context. Only on a genuinely spacious day include at most one optional undated longer-term step. Choose a supported reason: deadline only for a task with a deadline, progress for a non-optional task, or long_term for an optional undated step. Return JSON with items containing taskId, reason, optional and proposedTitle. proposedTitle is null unless proposing a new next action for a goal, in which case taskId identifies that goal. These are drafts, never edits.`;

// The provider is injected deliberately: the synthetic account proof does not establish
// authorization to send planner data or incur separate API billing.
export async function draftToday(input: PlanningInput, provider: DraftProvider, signal: AbortSignal): Promise<DraftResult> {
  const commitments = input.commitments.map(c => ({ ...c }));
  const suppressed = new Set(input.decisions.filter(d => d.localDate === input.today && d.decision === 'not_today').map(d => d.taskId));
  const eligible = input.tasks.filter(t => t.status === 'open' && !suppressed.has(t.id));
  const fallback = (): DraftResult => ({ status: 'unavailable', items: [], commitments });
  try {
    if (signal.aborted) return fallback();
    const busyIntervals = commitments.map(({ start, end }) => ({ start, end }));
    const raw = await provider({ instructions, input: JSON.stringify({ today: input.today, tasks: eligible, busyIntervals, decisions: input.decisions, packed: input.packed, ...(input.capacityOverride ? { capacityOverride: true } : {}) }) }, signal);
    if (signal.aborted) return fallback();
    const result = schema.parse(JSON.parse(raw));
    const seen = new Set<string>();
    let optionalCount = 0;
    for (const item of result.items) {
      const task = eligible.find(t => t.id === item.taskId);
      if (!task || seen.has(item.taskId)) return fallback();
      if (input.packed && (!task.dueDate || task.dueDate > input.today)) return fallback();
      if (item.proposedTitle && (task.kind !== 'goal' || !item.optional || item.reason !== 'long_term')) return fallback();
      seen.add(item.taskId);
      if (task.dueDate === null && (task.kind === 'goal' || task.kind === 'next_action') && !item.optional) return fallback();
      if (item.optional && (++optionalCount > 1 || input.packed || task.dueDate !== null || (task.kind !== 'goal' && task.kind !== 'next_action'))) return fallback();
      if (item.reason === 'deadline' && (task.dueDate === null || item.optional)) return fallback();
      if (item.reason === 'progress' && item.optional) return fallback();
      if (item.reason === 'long_term' && !item.optional) return fallback();
    }
    return { status: 'ready', items: result.items.map(item => {
      const task = eligible.find(t => t.id === item.taskId)!;
      const whyNow = item.reason === 'deadline' ? `Due ${task.dueDate}` : item.reason === 'long_term' ? 'An optional step toward a longer-term goal' : 'Make progress on this task';
      return { taskId: item.taskId, optional: item.optional, whyNow, ...(item.proposedTitle ? { proposedTitle: item.proposedTitle } : {}) };
    }), commitments };
  } catch { return fallback(); }
}
