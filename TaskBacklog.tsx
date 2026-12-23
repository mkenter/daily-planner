import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Task, TaskKind, TaskStatus } from './storage/contracts';
import { addTask, editTask, listTasks, setTaskStatus, validateTask, type TaskDatabase } from './storage/tasks';
import { backlogMessage, type BacklogLoadState } from './storage/backlogLoadState';

const kinds: { value: TaskKind; label: string }[] = [
  { value: 'task', label: 'Task' }, { value: 'goal', label: 'Goal' }, { value: 'next_action', label: 'Next action' },
];
const statuses: { value: TaskStatus; label: string }[] = [
  { value: 'open', label: 'Open' }, { value: 'waiting', label: 'Waiting' }, { value: 'done', label: 'Done' }, { value: 'archived', label: 'Archived' },
];

export function TaskBacklog({ db, databaseFailed }: { db: TaskDatabase | null; databaseFailed: boolean }) {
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

  function reset() { setTitle(''); setKind('task'); setDueDate(''); setGoalId(null); setEditing(null); }
  async function refresh() {
    if (!db) return;
    setLoadState('loading');
    try { setItems(await listTasks(db)); setLoadState('loaded'); }
    catch (e) { setLoadState('failed'); throw e; }
  }
  async function save() {
    if (!db || busy) return;
    const details = { title, kind, dueDate: dueDate.trim() || null, goalId: kind === 'next_action' ? goalId : null };
    const validationError = validateTask(details);
    if (validationError) { setError(validationError); return; }
    setBusy(true); setError('');
    try {
      if (editing) await editTask(db, editing, details);
      else await addTask(db, `${Date.now()}-${Math.random().toString(36).slice(2)}`, details);
      reset();
      try { await refresh(); } catch { setError('Saved, but the backlog could not be refreshed. Please restart the app.'); }
    } catch (e) { setError(e instanceof Error && /goal|action/i.test(e.message) ? e.message : 'Could not save. Please try again.'); }
    finally { setBusy(false); }
  }
  async function changeStatus(id: string, status: TaskStatus) {
    if (!db || busy) return;
    setBusy(true); setError('');
    try {
      await setTaskStatus(db, id, status);
      try { await refresh(); } catch { setError('Status saved, but the backlog could not be refreshed. Please restart the app.'); }
    } catch { setError('Could not change the status. Please try again.'); }
    finally { setBusy(false); }
  }
  const goals = items.filter(item => item.kind === 'goal' && item.id !== editing);
  const message = backlogMessage(databaseFailed ? 'failed' : loadState, items.length);
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.heading}>Tasks and goals</Text>
    <Text style={styles.label}>Task or goal title</Text>
    <TextInput placeholderTextColor="#596B61" accessibilityLabel={editing ? 'Edit task or goal title' : 'New task or goal'} editable={!busy} style={styles.input} value={title} onChangeText={setTitle} placeholder="Capture a task or goal" />
    <Text style={styles.label}>Type</Text>
    <View style={styles.options}>{kinds.map(option => <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: kind === option.value, disabled: busy }} disabled={busy} onPress={() => { setKind(option.value); if (option.value !== 'next_action') setGoalId(null); }}><Text style={kind === option.value ? styles.selected : styles.link}>{option.label}</Text></Pressable>)}</View>
    <Text style={styles.label}>Due date (optional, YYYY-MM-DD)</Text>
    <TextInput placeholderTextColor="#596B61" accessibilityLabel="Optional due date, YYYY-MM-DD" editable={!busy} style={styles.input} value={dueDate} onChangeText={setDueDate} placeholder="Due date (optional, YYYY-MM-DD)" autoCapitalize="none" />
    {kind === 'next_action' && <View><Text style={styles.label}>Goal (optional)</Text><View style={styles.options}>
      <Pressable accessibilityRole="radio" accessibilityState={{ checked: goalId === null, disabled: busy }} disabled={busy} onPress={() => setGoalId(null)}><Text style={goalId === null ? styles.selected : styles.link}>None</Text></Pressable>
      {goals.map(goal => <Pressable key={goal.id} accessibilityRole="radio" accessibilityState={{ checked: goalId === goal.id, disabled: busy }} disabled={busy} onPress={() => setGoalId(goal.id)}><Text style={goalId === goal.id ? styles.selected : styles.link}>{goal.title}</Text></Pressable>)}
    </View></View>}
    <View style={styles.options}><Pressable accessibilityRole="button" disabled={!db || busy || loadState === 'loading' || !title.trim()} onPress={() => void save()}><Text style={styles.link}>{editing ? 'Save changes' : 'Add'}</Text></Pressable>{editing && <Pressable accessibilityRole="button" disabled={busy} onPress={reset}><Text style={styles.link}>Cancel</Text></Pressable>}</View>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {message && <Text accessibilityRole={message.kind === 'error' ? 'alert' : undefined} style={message.kind === 'error' ? styles.error : styles.label}>{message.text}</Text>}
    {items.map(item => <View key={item.id} style={styles.item}>
      <Text style={styles.title}>{item.title}</Text>
      <Text style={styles.label}>{kinds.find(k => k.value === item.kind)?.label} · {statuses.find(s => s.value === item.status)?.label}{item.dueDate ? ` · Due ${item.dueDate}` : ''}{item.goalId ? ` · Goal: ${items.find(g => g.id === item.goalId)?.title ?? 'Unavailable'}` : ''}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${item.title}`} disabled={busy} onPress={() => { setEditing(item.id); setTitle(item.title); setKind(item.kind); setDueDate(item.dueDate ?? ''); setGoalId(item.goalId); setError(''); }}><Text style={styles.link}>Edit</Text></Pressable>
      <View style={styles.options}>{statuses.filter(s => s.value !== item.status).map(status => <Pressable key={status.value} accessibilityRole="button" accessibilityLabel={`Mark ${item.title} ${status.label.toLowerCase()}`} disabled={busy} onPress={() => void changeStatus(item.id, status.value)}><Text style={styles.link}>{status.label}</Text></Pressable>)}</View>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  section: { marginTop: 24, padding: 16, gap: 10, backgroundColor: '#E3EDE5', borderRadius: 12 },
  heading: { color: '#234D3B', fontSize: 18, fontWeight: '700' },
  title: { color: '#172C24', fontSize: 18 }, label: { color: '#455C50', fontSize: 14 },
  input: { backgroundColor: '#FFFFFF', borderRadius: 8, padding: 12, color: '#172C24', fontSize: 16 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  link: { color: '#234D3B', fontSize: 16, fontWeight: '700', paddingVertical: 8 },
  selected: { color: '#234D3B', fontSize: 16, fontWeight: '700', paddingVertical: 8, textDecorationLine: 'underline' },
  item: { backgroundColor: '#FFFFFF', padding: 12, borderRadius: 8, gap: 4 }, error: { color: '#9B2020' },
});
