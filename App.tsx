import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { sampleTasks } from './fixtures';
import { TaskBacklog } from './TaskBacklog';
import { ChatGPTProof } from './ChatGPTProof';
import { openPlannerDatabase } from './storage/database';
import { activeIntentions, addIntention, deactivateIntention, editIntention, type IntentionDatabase } from './storage/intentions';
import type { Intention } from './storage/contracts';
import { loadIntentions, saveAndRefresh } from './storage/intentionLifecycle';

export default function App() {
  const [db, setDb] = useState<IntentionDatabase | null>(null);
  const [databaseFailed, setDatabaseFailed] = useState(false);
  const [intentions, setIntentions] = useState<Intention[]>([]);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let opened: Awaited<ReturnType<typeof openPlannerDatabase>> | null = null;
    (async () => {
      try {
        const result = await loadIntentions(openPlannerDatabase);
        if (cancelled) { await result.db.closeAsync(); return; }
        opened = result.db;
        setIntentions(result.items); setDb(result.db);
      } catch { if (!cancelled) { setDatabaseFailed(true); setError('Could not load intentions. Please restart the app.'); } }
    })();
    return () => { cancelled = true; if (opened) void opened.closeAsync(); };
  }, []);

  async function save() {
    const value = text.trim();
    if (!db || !value || busy) return;
    setBusy(true); setError('');
    try {
      const result = await saveAndRefresh(
        () => editing ? editIntention(db, editing, value) : addIntention(db, `${Date.now()}-${Math.random().toString(36).slice(2)}`, value),
        () => { setText(''); setEditing(null); },
        async () => { setIntentions(await activeIntentions(db)); },
      );
      if (result === 'save-failed') setError('Could not save the intention. Please try again.');
      if (result === 'refresh-failed') setError('Intention saved, but the list could not be refreshed. Please restart the app.');
    } finally { setBusy(false); }
  }

  async function deactivate(id: string) {
    if (!db || busy) return;
    setBusy(true); setError('');
    try {
      await deactivateIntention(db, id);
      setIntentions(await activeIntentions(db));
      if (editing === id) { setEditing(null); setText(''); }
    } catch { setError('Could not deactivate the intention. Please try again.'); }
    finally { setBusy(false); }
  }

  return (
    <SafeAreaProvider><SafeAreaView style={styles.screen}><StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.appName}>Daily Planner</Text><Text accessibilityRole="header" style={styles.title}>Today</Text>
        <Text style={styles.label}>Sample plan</Text>
        <View style={styles.list}>{sampleTasks.map((task) => <View key={task.id} style={styles.task}><Text style={styles.body}>{task.title}</Text>{task.optional && <Text style={styles.label}>Optional</Text>}</View>)}</View>
        <ChatGPTProof />
        <TaskBacklog db={db} databaseFailed={databaseFailed} />
        <View style={styles.intention}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Daily intentions</Text>
          {intentions.length === 0 && <Text style={styles.label}>Add an intention for your day.</Text>}
          {intentions.map((item) => <View key={item.id} style={styles.intentionRow}>
            <Text style={styles.body}>{item.text}</Text>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${item.text}`} disabled={busy} onPress={() => { setEditing(item.id); setText(item.text); }}><Text style={styles.link}>Edit</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Deactivate ${item.text}`} disabled={busy} onPress={() => void deactivate(item.id)}><Text style={styles.link}>Deactivate</Text></Pressable>
            </View>
          </View>)}
          <TextInput editable={!busy} accessibilityLabel={editing ? 'Edit intention' : 'New intention'} style={styles.input} value={text} onChangeText={setText} placeholder="Write an intention" />
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={!db || busy || !text.trim()} onPress={() => void save()}><Text style={styles.link}>{editing ? 'Save changes' : 'Add intention'}</Text></Pressable>
            {editing && <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setEditing(null); setText(''); }}><Text style={styles.link}>Cancel</Text></Pressable>}
          </View>
          {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        </View>
      </ScrollView>
    </SafeAreaView></SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F7F5EF' }, content: { padding: 24, paddingTop: 36, alignSelf: 'center', width: '100%', maxWidth: 560 },
  appName: { color: '#345B49', fontSize: 16, fontWeight: '700' }, title: { color: '#172C24', fontSize: 44, fontWeight: '700', marginTop: 14 },
  label: { color: '#455C50', fontSize: 14 }, list: { gap: 8, marginTop: 12 }, task: { padding: 16, gap: 4, backgroundColor: '#FFFFFF', borderRadius: 12 },
  body: { color: '#172C24', fontSize: 18, lineHeight: 26 }, intention: { marginTop: 24, padding: 16, gap: 12, backgroundColor: '#E3EDE5', borderRadius: 12 },
  sectionTitle: { color: '#234D3B', fontSize: 16, fontWeight: '700' }, intentionRow: { gap: 4 }, actions: { flexDirection: 'row', gap: 24 },
  link: { color: '#234D3B', fontSize: 16, fontWeight: '700', paddingVertical: 8 }, input: { backgroundColor: '#FFFFFF', borderRadius: 8, padding: 12, color: '#172C24', fontSize: 16 }, error: { color: '#9B2020' },
});
