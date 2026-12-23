import { useEffect, useRef, useState } from 'react';
import { ScrollView, StatusBar, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Today } from './Today';
import type { TodayDatabase } from './planning/today';
import { TaskBacklog } from './TaskBacklog';
import { ChatGPTSettings } from './ChatGPTSettings';
import { chatGPTSession } from './chatgpt/android';
import { Action, Copy, Section, layout, useTheme } from './ui';
import { openPlannerDatabase } from './storage/database';
import { activeIntentions, addIntention, deactivateIntention, editIntention, type IntentionDatabase } from './storage/intentions';
import type { Intention } from './storage/contracts';
import { loadIntentions, saveAndRefresh } from './storage/intentionLifecycle';

const pages = ['Today', 'Inbox', 'Settings'] as const;
type Page = typeof pages[number];

export default function App() {
  const { colors, dark, input } = useTheme();
  const scroll = useRef<ScrollView>(null);
  const [page, setPage] = useState<Page>('Today');
  const [needsDraft, setNeedsDraft] = useState(false);
  const [working, setWorking] = useState(false);
  const [showIntentionForm, setShowIntentionForm] = useState(false);

  useEffect(() => { void chatGPTSession.restore(); }, []);

  function navigate(next: Page, draft = false) {
    setNeedsDraft(draft);
    setPage(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  const [db, setDb] = useState<(IntentionDatabase & TodayDatabase) | null>(null);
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
      } catch { if (!cancelled) { setDatabaseFailed(true); setError('Could not open Daily Planner. Please restart the app.'); } }
    })();
    return () => { cancelled = true; if (opened) void opened.closeAsync(); };
  }, []);

  async function save() {
    const value = text.trim();
    if (!db || !value || busy || working) return;
    setBusy(true); setWorking(true); setError('');
    try {
      const result = await saveAndRefresh(
        () => editing ? editIntention(db, editing, value) : addIntention(db, `${Date.now()}-${Math.random().toString(36).slice(2)}`, value),
        () => { setText(''); setEditing(null); setShowIntentionForm(false); },
        async () => { setIntentions(await activeIntentions(db)); },
      );
      if (result === 'save-failed') setError('Could not save the intention. Please try again.');
      if (result === 'refresh-failed') setError('Intention saved, but the list could not be refreshed. Please restart the app.');
    } finally { setBusy(false); setWorking(false); }
  }

  async function deactivate(id: string) {
    if (!db || busy || working) return;
    setBusy(true); setWorking(true); setError('');
    try {
      await deactivateIntention(db, id);
      setIntentions(await activeIntentions(db));
      if (editing === id) { setEditing(null); setText(''); setShowIntentionForm(false); }
    } catch { setError('Could not deactivate the intention. Please try again.'); }
    finally { setBusy(false); setWorking(false); }
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
        <View style={[layout.flow, { paddingHorizontal: 12, paddingBottom: 4, maxWidth: 600, width: '100%', alignSelf: 'center' }]}>
          {pages.map(destination => <Action key={destination} label={destination} accessibilityRole="tab"
            accessibilityState={{ selected: page === destination }} disabled={working && page !== destination}
            onPress={() => { if (destination !== page) navigate(destination); }} />)}
        </View>
        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 36, gap: 20, width: '100%', maxWidth: 600, alignSelf: 'center' }}>
          <Copy tone="title" accessibilityRole="header">{page}</Copy>
          {databaseFailed && <Copy accessibilityRole="alert" tone="error">{error}</Copy>}
          {page === 'Settings' && <ChatGPTSettings needsDraft={needsDraft} disabled={working} />}
          <Today db={db} page={page} intentions={intentions}
            onCapture={() => navigate('Inbox')} onSettings={(draft = false) => navigate('Settings', draft)} onWorkingChange={setWorking} />
          {page === 'Inbox' && <TaskBacklog db={db} databaseFailed={databaseFailed} onWorkingChange={setWorking} />}
          {page === 'Settings' &&
            <Section title="Daily intentions">
              {intentions.length === 0 && <Copy tone="muted">An intention is something you want to keep in mind during the day.</Copy>}
              {intentions.map(item => <View key={item.id}>
                <Copy>{item.text}</Copy>
                <View style={layout.flow}>
                  <Action label="Edit" accessibilityLabel={`Edit ${item.text}`} disabled={busy} onPress={() => { setEditing(item.id); setText(item.text); setShowIntentionForm(true); }} />
                  <Action label="Deactivate" accessibilityLabel={`Deactivate ${item.text}`} disabled={busy} onPress={() => void deactivate(item.id)} />
                </View>
              </View>)}
              {showIntentionForm ? <View style={layout.stack}>
                <Copy>Intention</Copy>
                <TextInput placeholderTextColor={colors.muted} editable={!busy} accessibilityLabel="Intention" style={input} value={text} onChangeText={setText} placeholder="Write an intention" />
                <View style={layout.flow}>
                  <Action primary label={editing ? 'Save changes' : 'Add intention'} disabled={!db || busy || !text.trim()} onPress={() => void save()} />
                  <Action label="Cancel" disabled={busy} onPress={() => { setEditing(null); setText(''); setShowIntentionForm(false); }} />
                </View>
              </View> : <Action label="Add intention" disabled={!db || busy} onPress={() => setShowIntentionForm(true)} />}
              {!databaseFailed && !!error && <Copy tone="error" accessibilityRole="alert">{error}</Copy>}
            </Section>
          }
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
