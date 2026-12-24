import { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StatusBar, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { readSources } from './calendar/calendar';
import { Today } from './Today';
import { deletePlannerTask, type TodayDatabase } from './planning/today';
import { TaskActions } from './TaskActions';
import { setTaskStatus, undoTaskArchive } from './storage/tasks';
import { TaskBacklog } from './TaskBacklog';
import { ChatGPTSettings, useChatGPT } from './ChatGPTSettings';
import { chatGPTSession } from './chatgpt/android';
import { Action, AppBar, Copy, Detail, EditorSheet, Glyph, IconAction, ListRow, layout, useTheme } from './ui';
import { openPlannerDatabase } from './storage/database';
import { activeIntentions, addIntention, deactivateIntention, editIntention, type IntentionDatabase } from './storage/intentions';
import type { Intention, Task, TaskStatus } from './storage/contracts';
import { loadIntentions, saveAndRefresh } from './storage/intentionLifecycle';

import { backDestination, destinations, shouldWelcome, type PlannerScreen } from './navigation';

const welcomeKey = 'daily-planner.welcome.v1';
type SettingsPage = 'Calendar' | 'ChatGPT';

export default function App() {
  const { colors, dark, input } = useTheme();
  const scroll = useRef<ScrollView>(null);
  const intentionInput = useRef<TextInput>(null);
  const [page, setPage] = useState<PlannerScreen>('Today');
  const showArchived = page === 'Archived';
  const destination = showArchived ? 'Inbox' : page;
  const [focusedTab, setFocusedTab] = useState<string | null>(null);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [taskRevision, setTaskRevision] = useState(0);
  const [welcome, setWelcome] = useState(false);
  const checkedWelcome = useRef(false);
  const session = useChatGPT();
  const [working, setWorking] = useState(false);
  const [showIntentionForm, setShowIntentionForm] = useState(false);
  const [intentionsOpen, setIntentionsOpen] = useState(false);
  const [taskMenu, setTaskMenu] = useState<Task | null>(null);
  const [taskError, setTaskError] = useState('');
  const [archiveUndo, setArchiveUndo] = useState<{ id: string; status: Exclude<TaskStatus, 'archived'> } | null>(null);
  const [undoError, setUndoError] = useState('');
  const [taskEditor, setTaskEditor] = useState<Task | null>(null);
  const taskMutation = useRef(false);

  useEffect(() => { void chatGPTSession.restore(); }, []);

  function navigate(next: PlannerScreen) {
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

  useEffect(() => {
    if (!db || checkedWelcome.current || (!session.ready && !session.error)) return;
    let active = true;
    void Promise.all([
      SecureStore.getItemAsync(welcomeKey),
      SecureStore.getItemAsync('calendar-file-v1'),
      readSources(SecureStore),
      db.getAllAsync<{ existing: number }>(`SELECT (
        EXISTS (SELECT 1 FROM tasks) OR EXISTS (SELECT 1 FROM commitments)
        OR EXISTS (SELECT 1 FROM intentions)
      ) AS existing`),
    ]).then(([dismissed, file, sources, rows]) => {
      if (!active) return;
      checkedWelcome.current = true;
      setWelcome(shouldWelcome(dismissed !== null, !!rows[0]?.existing, !!file || sources.length > 0 || session.connected));
    }).catch(() => { if (active) checkedWelcome.current = true; });
    return () => { active = false; };
  }, [db, session.ready, session.error, session.connected]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (working) return true;
      const destination = backDestination(page);
      if (!destination) return false;
      setPage(destination);
      scroll.current?.scrollTo({ y: 0, animated: false });
      return true;
    });
    return () => back.remove();
  }, [page, working]);

  function dismissWelcome() {
    setWelcome(false);
    void SecureStore.setItemAsync(welcomeKey, 'seen').catch(() => {});
  }

  function resetIntentionForm() {
    setText(''); setEditing(null); setShowIntentionForm(false); setError('');
  }

  function openIntentions(add: boolean) {
    resetIntentionForm();
    setShowIntentionForm(add);
    setIntentionsOpen(true);
  }

  function openTaskMenu(task: Task) {
    setTaskError('');
    setTaskMenu(task);
  }

  async function updateTaskFromMenu(status?: TaskStatus) {
    if (!db || !taskMenu || working || taskMutation.current) return;
    taskMutation.current = true;
    setWorking(true);
    setTaskError('');
    try {
      if (status) await setTaskStatus(db, taskMenu.id, status);
      else await deletePlannerTask(db, taskMenu.id);
      if (status === 'archived' && taskMenu.status !== 'archived') {
        setArchiveUndo({ id: taskMenu.id, status: taskMenu.status });
        setUndoError('');
      } else if (archiveUndo?.id === taskMenu.id) {
        setArchiveUndo(null);
        setUndoError('');
      }
      setTaskMenu(null);
      setTaskRevision(revision => revision + 1);
    } catch {
      setTaskError(status ? 'Could not change the status. Try again.' : 'Could not delete this item. Try again.');
    } finally {
      taskMutation.current = false;
      setWorking(false);
    }
  }

  async function undoArchive() {
    if (!db || !archiveUndo || working || taskMutation.current) return;
    taskMutation.current = true;
    setWorking(true);
    setUndoError('');
    try {
      if (!await undoTaskArchive(db, archiveUndo.id, archiveUndo.status)) setUndoError('This item is no longer archived.');
      setArchiveUndo(null);
      setTaskRevision(revision => revision + 1);
    } catch {
      setUndoError('Could not undo the archive. Try again.');
    } finally {
      taskMutation.current = false;
      setWorking(false);
    }
  }

  function openIntentionEditor(item: Intention) {
    resetIntentionForm();
    setEditing(item.id);
    setText(item.text);
    setShowIntentionForm(true);
    setIntentionsOpen(true);
  }

  async function save() {
    const value = text.trim();
    if (!db || !value || busy || working) return;
    setBusy(true); setWorking(true); setError('');
    try {
      const result = await saveAndRefresh(
        () => editing ? editIntention(db, editing, value) : addIntention(db, `${Date.now()}-${Math.random().toString(36).slice(2)}`, value),
        () => { setText(''); setEditing(null); },
        async () => { setIntentions(await activeIntentions(db)); },
      );
      if (result === 'saved') { setShowIntentionForm(false); setIntentionsOpen(false); }
      if (result === 'save-failed') setError('Could not save the intention. Please try again.');
      if (result === 'refresh-failed') {
        setShowIntentionForm(false);
        setError('Intention saved, but the list could not be refreshed. Please restart the app.');
      }
    } finally { setBusy(false); setWorking(false); }
  }

  async function deactivate(id: string) {
    if (!db || busy || working) return;
    setBusy(true); setWorking(true); setError('');
    try {
      await deactivateIntention(db, id);
      setIntentions(await activeIntentions(db));
      if (editing === id) { resetIntentionForm(); setIntentionsOpen(false); }
    } catch { setError('Could not deactivate the intention. Please try again.'); }
    finally { setBusy(false); setWorking(false); }
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
        <AppBar title={page} onBack={showArchived ? () => navigate('Inbox') : undefined} busy={working} />
        <View style={{ flex: 1 }}>
          <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 92 }}>
            {databaseFailed && <Copy accessibilityRole="alert" tone="error">{error}</Copy>}
            <Today db={db} page={destination} intentions={intentions} taskRevision={taskRevision} calendarOpen={settingsPage === 'Calendar'}
              onTaskMenu={openTaskMenu} onTaskEdit={setTaskEditor} onIntentions={openIntentions} onEditIntention={openIntentionEditor}
              onCloseCalendar={() => setSettingsPage(null)}
              onSettings={() => { navigate('Settings'); setSettingsPage('ChatGPT'); }}
              working={working} onWorkingChange={setWorking} />
            {(destination === 'Inbox' || capturing || taskEditor) && <TaskBacklog db={db} databaseFailed={databaseFailed} showList={destination === 'Inbox'} showArchived={showArchived} onOpenArchive={() => navigate('Archived')}
              capturing={capturing} taskRevision={taskRevision} editingTask={taskEditor}
              onEdit={setTaskEditor} onTaskMenu={openTaskMenu}
              onCloseEditor={() => { setCapturing(false); setTaskEditor(null); }}
              onTasksChanged={() => setTaskRevision(revision => revision + 1)} onWorkingChange={setWorking} />}
            {page === 'Settings' && <>
              <ListRow title="Calendar" subtitle="Proton Calendar and ICS files" icon="calendar" onPress={() => setSettingsPage('Calendar')} />
              <ListRow title="ChatGPT" subtitle={session.connected ? 'Connected' : 'Connect for AI drafts'} icon="account" onPress={() => setSettingsPage('ChatGPT')} />
            </>}
          </ScrollView>
          {destination !== 'Settings' && !showArchived && db && <View style={{ position: 'absolute', bottom: 12, right: 20 }}>
            <IconAction filled icon="add" label="Add a task" disabled={working || welcome} onPress={() => setCapturing(true)} />
          </View>}
        </View>
        {destination !== 'Settings' && (archiveUndo || undoError) &&
          <View style={{ backgroundColor: colors.surface, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Copy style={{ flex: 1 }} tone={undoError ? 'error' : undefined} accessibilityLiveRegion="polite">{undoError || 'Item archived'}</Copy>
            {archiveUndo && <Action label="Undo" accessibilityLabel="Undo archive" disabled={working} onPress={() => void undoArchive()} />}
            <IconAction icon="close" label="Dismiss archive message" disabled={working} onPress={() => { setArchiveUndo(null); setUndoError(''); }} />
          </View>}
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, backgroundColor: colors.surface }}>
          <View style={{ flexDirection: 'row' }}>
            {destinations.map(tab => <Pressable key={tab} accessibilityRole="tab"
              accessibilityState={{ selected: destination === tab, disabled: working }} disabled={working}
              onPress={() => { if (tab !== page) navigate(tab); }} onFocus={() => setFocusedTab(tab)} onBlur={() => setFocusedTab(null)} android_ripple={{ color: colors.tint }}
              style={{ flex: 1, minHeight: 80, alignItems: 'center', justifyContent: 'center', padding: 4,
                borderWidth: 1, borderColor: focusedTab === tab ? colors.line : 'transparent' }}>
              <View style={{ width: 64, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
                backgroundColor: destination === tab ? colors.tint : 'transparent' }}>
                <Glyph name={tab} color={destination === tab ? colors.tintInk : colors.muted} />
              </View>
              <Copy style={{ textAlign: 'center', fontSize: 14, fontWeight: destination === tab ? '700' : '500' }}>{tab}</Copy>
            </Pressable>)}
          </View>
        </View>
        {settingsPage === 'ChatGPT' && <Detail title="ChatGPT" onClose={() => setSettingsPage(null)} busy={working}>
          <ChatGPTSettings disabled={working} />
        </Detail>}
        {taskMenu && <TaskActions key={taskMenu.id} task={taskMenu} busy={working} error={taskError}
          onClose={() => setTaskMenu(null)} onEdit={() => { setTaskEditor(taskMenu); setTaskMenu(null); }}
          onClearError={() => setTaskError('')} onStatus={status => void updateTaskFromMenu(status)} onDelete={() => void updateTaskFromMenu()} />}
        {intentionsOpen && !showIntentionForm && <Detail title="Daily intentions"
          onClose={() => { resetIntentionForm(); setIntentionsOpen(false); }} busy={working}>
          {intentions.map(item => <ListRow key={item.id} title={item.text} disabled={working} onPress={() => openIntentionEditor(item)} />)}
          <Action label="Add intention" disabled={!db || working} onPress={() => openIntentions(true)} />
          {!!error && <Copy tone="error" accessibilityRole="alert">{error}</Copy>}
        </Detail>}
        {intentionsOpen && showIntentionForm && <EditorSheet title={editing ? 'Edit intention' : 'Add intention'}
          onClose={() => { resetIntentionForm(); setIntentionsOpen(false); }} busy={working}
          onShow={() => intentionInput.current?.focus()}
          action={<Action primary label="Save" disabled={!db || working || !text.trim()} onPress={() => void save()} />}>
          <View style={layout.stack}>
            <Copy>Intention</Copy>
            <TextInput placeholderTextColor={colors.muted} editable={!busy} accessibilityLabel="Intention" style={input} ref={intentionInput}
              value={text} onChangeText={setText} placeholder="Something to keep in mind" multiline numberOfLines={3} />
            {editing && <Action label="Deactivate" disabled={working} onPress={() => void deactivate(editing)} />}
            {!!error && <Copy tone="error" accessibilityRole="alert">{error}</Copy>}
          </View>
        </EditorSheet>}
        {welcome && <Detail title="Daily Planner" onClose={dismissWelcome}
          footer={<Action primary label="Get started" onPress={dismissWelcome} />}>
          <Copy tone="heading">Make a plan for today</Copy>
          <Copy>Add a task, then choose what to work on in Today.</Copy>
          <Copy tone="muted">You can connect a calendar or ChatGPT later in Settings.</Copy>
        </Detail>}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
