import { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import type { Task, TaskKind, TaskStatus } from './storage/contracts';
import { addTask, editTask, listTasks, setTaskStatus, validateTask, type TaskDatabase } from './storage/tasks';
import { Action, Copy, layout, useTheme } from './ui';
import { backlogMessage, type BacklogLoadState } from './storage/backlogLoadState';

const kinds: { value: TaskKind; label: string }[] = [
  { value: 'task', label: 'Task' }, { value: 'goal', label: 'Goal' }, { value: 'next_action', label: 'Next action' },
];
const statuses: { value: TaskStatus; label: string }[] = [
  { value: 'open', label: 'Open' }, { value: 'waiting', label: 'Waiting' }, { value: 'done', label: 'Done' }, { value: 'archived', label: 'Archived' },
];

export function TaskBacklog({ db, databaseFailed, onWorkingChange }: {
  db: TaskDatabase | null; databaseFailed: boolean; onWorkingChange: (working: boolean) => void;
}) {
  const { colors, input } = useTheme();
  const lock = useRef(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [items, setItems] = useState<Task[]>([]);
  const [loadState, setLoadState] = useState<BacklogLoadState>('loading');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<TaskKind>('task');
  const [dueDate, setDueDate] = useState('');
  const [goalId, setGoalId] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!db) return;
    let cancelled = false;
    setLoadState('loading');
    listTasks(db).then(result => { if (!cancelled) { setItems(result); setLoadState('loaded'); } }).catch(() => { if (!cancelled) setLoadState('failed'); });
    return () => { cancelled = true; };
  }, [db]);

  function reset() { setTitle(''); setKind('task'); setDueDate(''); setGoalId(null); setEditing(null); setDetailsOpen(false); }
  async function refresh() {
    if (!db) return;
    setLoadState('loading');
    try { setItems(await listTasks(db)); setLoadState('loaded'); }
    catch (e) { setLoadState('failed'); throw e; }
  }
  async function save() {
    if (!db || lock.current || loadState === 'loading' || !title.trim()) return;
    const details = { title, kind, dueDate: dueDate.trim() || null, goalId: kind === 'next_action' ? goalId : null };
    const validationError = validateTask(details);
    if (validationError) { setError(validationError); return; }
    lock.current = true; setBusy(true); onWorkingChange(true); setError('');
    try {
      if (editing) await editTask(db, editing, details);
      else await addTask(db, `${Date.now()}-${Math.random().toString(36).slice(2)}`, details);
      reset();
      try { await refresh(); } catch { setError('Saved, but the backlog could not be refreshed. Please restart the app.'); }
    } catch (e) { setError(e instanceof Error && /goal|action/i.test(e.message) ? e.message : 'Could not save. Please try again.'); }
    finally { lock.current = false; setBusy(false); onWorkingChange(false); }
  }
  async function changeStatus(id: string, status: TaskStatus) {
    if (!db || lock.current) return;
    lock.current = true; setBusy(true); onWorkingChange(true); setError('');
    try {
      await setTaskStatus(db, id, status);
      try { await refresh(); } catch { setError('Status saved, but the backlog could not be refreshed. Please restart the app.'); }
    } catch { setError('Could not change the status. Please try again.'); }
    finally { lock.current = false; setBusy(false); onWorkingChange(false); }
  }
  const goals = items.filter(item => item.kind === 'goal' && item.id !== editing);
  const message = backlogMessage(databaseFailed ? 'failed' : loadState, items.length);
  const form = <View style={layout.stack}>
    <Copy>Task or goal title</Copy>
    <TextInput placeholderTextColor={colors.muted} accessibilityLabel="Task or goal title" editable={!busy} style={input}
      value={title} onChangeText={setTitle} placeholder="What do you want to do?" returnKeyType="done" onSubmitEditing={() => void save()} />
    {detailsOpen && <>
      <Copy tone="muted">Type</Copy>
      <View style={layout.flow}>{kinds.map(option => <Action key={option.value} label={option.label} accessibilityRole="radio"
        accessibilityState={{ checked: kind === option.value }} disabled={busy}
        onPress={() => { setKind(option.value); if (option.value !== 'next_action') setGoalId(null); }} />)}</View>
      <Copy>Due date (optional, YYYY-MM-DD)</Copy>
      <TextInput placeholderTextColor={colors.muted} accessibilityLabel="Due date (optional, YYYY-MM-DD)" editable={!busy} style={input}
        value={dueDate} onChangeText={setDueDate} placeholder="YYYY-MM-DD" autoCapitalize="none" />
      {kind === 'next_action' && <View style={layout.stack}>
        <Copy tone="muted">Goal (optional)</Copy>
        <View style={layout.flow}>
          <Action label="None" accessibilityRole="radio" accessibilityState={{ checked: goalId === null }} disabled={busy} onPress={() => setGoalId(null)} />
          {goals.map(goal => <Action key={goal.id} label={goal.title} accessibilityRole="radio" accessibilityState={{ checked: goalId === goal.id }} disabled={busy} onPress={() => setGoalId(goal.id)} />)}
        </View>
      </View>}
    </>}
    <View style={layout.flow}>
      <Action primary label={editing ? 'Save changes' : 'Add to Inbox'} disabled={!db || busy || loadState === 'loading' || !title.trim()} onPress={() => void save()} />
      {editing ? <Action label="Cancel" disabled={busy} onPress={() => { reset(); setError(''); }} />
        : !detailsOpen && <Action label="Add date or change type" disabled={busy} onPress={() => setDetailsOpen(true)} />}
    </View>
    {!!error && <Copy accessibilityRole="alert" tone="error">{error}</Copy>}
  </View>;

  return <View style={{ gap: 16 }}>
    {!editing && form}
    {message && <Copy accessibilityRole={message.kind === 'error' ? 'alert' : undefined} tone={message.kind === 'error' ? 'error' : 'muted'}>{message.text}</Copy>}
    {items.map(item => <View key={item.id} style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 12, gap: 6 }}>
      {editing === item.id ? <>
        {form}
        <Copy tone="muted">Status</Copy>
        <View style={layout.flow}>
          {statuses.map(status => <Action key={status.value} label={status.label} accessibilityRole="radio"
            accessibilityState={{ checked: status.value === item.status }}
            accessibilityLabel={`Mark ${item.title} ${status.label.toLowerCase()}`}
            disabled={busy} onPress={() => { if (status.value !== item.status) void changeStatus(item.id, status.value); }} />)}
        </View>
      </> : <>
        <Copy>{item.title}</Copy>
        <Copy tone="muted">{kinds.find(k => k.value === item.kind)?.label} · {statuses.find(s => s.value === item.status)?.label}{item.dueDate ? ` · Due ${item.dueDate}` : ''}{item.goalId ? ` · Goal: ${items.find(g => g.id === item.goalId)?.title ?? 'Unavailable'}` : ''}</Copy>
        <View style={layout.flow}>
          <Action label="Edit" accessibilityLabel={`Edit ${item.title}`} disabled={busy || !!editing} onPress={() => {
            setEditing(item.id); setTitle(item.title); setKind(item.kind); setDueDate(item.dueDate ?? ''); setGoalId(item.goalId); setDetailsOpen(true); setError('');
          }} />
        </View>
      </>}
    </View>)}
  </View>;
}
