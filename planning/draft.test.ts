import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftToday, type PlanningInput } from './draft';

const input: PlanningInput = { today: '2030-01-01', packed: false, commitments: [{ title: 'Meeting', start: '09:00', end: '10:00' }], decisions: [], tasks: [
  { id: 'follow', title: 'Follow up', kind: 'task', status: 'open', dueDate: '2030-01-10', goalId: null },
  { id: 'goal', title: 'Long-term step', kind: 'next_action', status: 'open', dueDate: null, goalId: null },
  { id: 'wait', title: 'Waiting', kind: 'task', status: 'waiting', dueDate: null, goalId: null },
  { id: 'done', title: 'Done', kind: 'task', status: 'done', dueDate: null, goalId: null },
] };
const signal = new AbortController().signal;
const response = (items: unknown[]) => async () => JSON.stringify({ items });
const item = (taskId: string, optional = false) => ({ taskId, optional, reason: optional ? 'long_term' : 'deadline' });
test('passes eligible context and accepts a timely follow-up and one optional step', async () => {
  const result = await draftToday(input, async request => { const context = JSON.parse(request.input); assert.deepEqual(context.tasks.map((t: {id: string}) => t.id), ['follow', 'goal']); assert.equal(context.tasks[0].dueDate, '2030-01-10'); assert.deepEqual(context.busyIntervals, [{ start: '09:00', end: '10:00' }]); assert.equal(request.input.includes('Meeting'), false); assert.match(request.instructions, /never a quota/); return JSON.stringify({ items: [item('follow'), item('goal', true)] }); }, signal);
  assert.equal(result.status, 'ready'); assert.equal(result.items.length, 2);
});
test('rejects packed extras, excluded tasks, excess optional steps and invented dates', async () => {
  for (const [data, items] of [[{...input, packed: true}, [item('goal', true)]], [input, [item('wait')]], [input, [item('done')]], [input, [item('goal', true), item('follow', true)]], [input, [{...item('follow'), reason: 'invented'}]]] as const) {
    const result = await draftToday(data, response([...items]), signal); assert.equal(result.status, 'unavailable'); assert.deepEqual(result.commitments, input.commitments);
  }
});
test('packed days can retain essential deadline work', async () => {
  const result = await draftToday({ ...input, today: '2030-01-10', packed: true }, response([item('follow')]), signal);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(i => i.taskId), ['follow']);
});
test('packed days reject undated and future work labelled as progress', async () => {
  const undated = { ...input.tasks[0], id: 'undated', dueDate: null };
  for (const task of [undated, input.tasks[0]]) {
    const result = await draftToday({ ...input, packed: true, tasks: [task] }, response([{ taskId: task.id, optional: false, reason: 'progress' }]), signal);
    assert.equal(result.status, 'unavailable');
  }
});
test('retains commitments on malformed, failed or interrupted responses', async () => {
  const controller = new AbortController();
  for (const provider of [async () => '{', async () => { throw new Error('offline'); }, async () => { controller.abort(); return '{"items":[]}'; }]) {
    const result = await draftToday(input, provider, controller.signal); assert.equal(result.status, 'unavailable'); assert.deepEqual(result.commitments, input.commitments);
  }
});
test('rejects unsupported reasons and generated prose', async () => {
  for (const candidate of [
    { ...item('follow'), reason: 'long_term' },
    { ...item('goal', true), reason: 'deadline' },
    { ...item('follow'), whyNow: 'Due tomorrow' },
  ]) {
    assert.equal((await draftToday(input, response([candidate]), signal)).status, 'unavailable');
  }
  const result = await draftToday(input, response([item('follow')]), signal);
  assert.equal(result.items[0]?.whyNow, 'Due 2030-01-10');
});
test('suppresses skipped tasks only on the local day and rejects their reintroduction', async () => {
  const skipped = { ...input, decisions: [{ id: 'd', localDate: input.today, taskId: 'follow', decision: 'not_today' }] };
  let sentIds: string[] = [];
  const result = await draftToday(skipped, async request => {
    sentIds = JSON.parse(request.input).tasks.map((task: { id: string }) => task.id);
    return JSON.stringify({ items: [item('follow')] });
  }, signal);
  assert.deepEqual(sentIds, ['goal']);
  assert.equal(result.status, 'unavailable');
  assert.equal((await draftToday({ ...skipped, today: '2030-01-02' }, response([item('follow')]), signal)).status, 'ready');
});
