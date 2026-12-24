import { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import type { Task, TaskKind, TaskStatus } from './storage/contracts';
import { addTask, editTask, listTasks, setTaskStatus, validateTask, type TaskDatabase } from './storage/tasks';
import { Action, Copy, EditorSheet, IconAction, ListRow, layout, useTheme } from './ui';
import { backlogMessage, type BacklogLoadState } from './storage/backlogLoadState';

const kinds: { value: TaskKind; label: string }[] = [
  { value: 'task', label: 'Task' }, { value: 'goal', label: 'Goal' }, { value: 'next_action', label: 'Next action' },
];
const statuses: { value: TaskStatus; label: string }[] = [
  { value: 'open', label: 'Open' }, { value: 'waiting', label: 'Waiting' }, { value: 'done', label: 'Done' }, { value: 'archived', label: 'Archived' },
];

export function TaskBacklog({ db, databaseFailed, showList, showArchived, onOpenArchive, capturing, taskRevision, editingTask, onEdit, onTaskMenu, onCloseEditor, onTasksChanged, onWorkingChange }: {
  db: TaskDatabase | null; databaseFailed: boolean; showList: boolean; showArchived: boolean; onOpenArchive: () => void; capturing: boolean;
  taskRevision: number; editingTask: Task | null; onEdit: (task: Task) => void; onTaskMenu: (task: Task) => void;
  onCloseEditor: () => void; onTasksChanged: () => void; onWorkingChange: (working: boolean) => void;
}) {
  const { colors, input } = useTheme();
  const lock = useRef(false);
  const titleInput = useRef<TextInput>(null);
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
  }, [db, taskRevision]);

  useEffect(() => {
    if (!editingTask) return;
    setEditing(editingTask.id); setTitle(editingTask.title); setKind(editingTask.kind);
    setDueDate(editingTask.dueDate ?? ''); setGoalId(editingTask.goalId);
    setError('');
  }, [editingTask]);

  function reset() { setTitle(''); setKind('task'); setDueDate(''); setGoalId(null); setEditing(null); }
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
      onTasksChanged();
      closeEditor();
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
  function closeEditor() {
    reset(); setError('');
    onCloseEditor();
  }

  const form = <View style={layout.stack}>
    <Copy>Task or goal title</Copy>
    <TextInput placeholderTextColor={colors.muted} accessibilityLabel="Task or goal title" editable={!busy} style={input} ref={titleInput} autoCapitalize="sentences"
      value={title} onChangeText={setTitle} placeholder="What do you want to do?" returnKeyType="done" onSubmitEditing={() => void save()} />
    <View style={layout.stack}>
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
    </View>
    {!!error && <Copy accessibilityRole="alert" tone="error">{error}</Copy>}
  </View>;

  const archiveCount = items.filter(item => item.status === 'archived').length;
  const visibleItems = items.filter(item => showArchived ? item.status === 'archived' : item.status !== 'archived');
  const selected = editingTask?.id === editing ? editingTask : null;
  return <>
    {showList && <>
      {message && (!showArchived || message.kind === 'error' || loadState === 'loading') && <Copy accessibilityRole={message.kind === 'error' ? 'alert' : undefined} tone={message.kind === 'error' ? 'error' : 'muted'}>{message.text}</Copy>}
      {!editing && !capturing && !!error && <Copy accessibilityRole="alert" tone="error">{error}</Copy>}
      {!showArchived && archiveCount > 0 && <ListRow title={`Archived (${archiveCount})`}
        disabled={busy} onPress={onOpenArchive} />}
      {!showArchived && archiveCount > 0 && !visibleItems.length && <Copy tone="muted">No active items.</Copy>}
      {showArchived && loadState === 'loaded' && !archiveCount && <Copy tone="muted">No archived items.</Copy>}
      {(showArchived ? [visibleItems] : [visibleItems.filter(item => item.kind !== 'goal'), visibleItems.filter(item => item.kind === 'goal')]).map((group, index) => group.length > 0 &&
        <View key={index} style={{ marginTop: 12 }}>
          {!showArchived && <Copy tone="heading" accessibilityRole="header">{index === 0 ? 'Tasks' : 'Goals'}</Copy>}
          {group.map(item => <ListRow key={item.id} title={item.title} disabled={busy}
        subtitle={[kinds.find(k => k.value === item.kind)?.label,
          item.status === 'done' && item.kind !== 'goal' ? 'Done · tap the check to reopen' : item.status !== 'open' ? statuses.find(s => s.value === item.status)?.label : undefined,
          item.dueDate && `Due ${item.dueDate}`,
          item.goalId && `Goal · ${items.find(goal => goal.id === item.goalId)?.title ?? 'Unavailable'}`].filter(Boolean).join(' · ')}
        icon={item.kind === 'goal' ? 'goal' : undefined}
        leading={item.status !== 'archived' && item.kind !== 'goal' ? <IconAction icon={item.status === 'done' ? 'check' : 'circle'}
          label={item.status === 'done' ? `Reopen ${item.title}` : `Complete ${item.title}`} checked={item.status === 'done'}
          disabled={busy} onPress={() => void changeStatus(item.id, item.status === 'done' ? 'open' : 'done')} /> : undefined}
        trailing={<IconAction icon="more" label={`Actions for ${item.title}`} disabled={busy} onPress={() => onTaskMenu(item)} />}
        onPress={() => onEdit(item)} />)}
        </View>)}
    </>}
    {(capturing || selected) && <EditorSheet title={selected ? 'Edit item' : 'Add to Inbox'} onClose={closeEditor} busy={busy}
      onShow={capturing ? () => titleInput.current?.focus() : undefined}
      action={<Action primary label={selected ? 'Save' : 'Add'}
        disabled={!db || busy || loadState === 'loading' || !title.trim()} onPress={() => void save()} />}>
      {form}
    </EditorSheet>}
  </>;
}
