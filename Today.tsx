import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, TextInput, View } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { readSources, saveSources, refreshSavedSources, validateUrl, parseBusy, mergeBusy, MAX_BYTES, type CalendarView, type CalendarSnapshot, type FeedFetch } from './calendar/calendar';
import { chatGPTSession } from './chatgpt/android';
import type { Requester } from './chatgpt/oauth';
import { createPlannerProvider } from './planning/provider';
import { saveCommitment, automaticRefresh, completeTodayTask, decideToday, generateToday, isPackedDay, loadToday, localDate, maxTodayEntries, runTodayAction, shouldRefreshCalendarOnOpen, createPickerLifecycle, type TodayDatabase, type TodayState } from './planning/today';

import { useChatGPT } from './ChatGPTSettings';
import type { Intention, Task } from './storage/contracts';
import { Action, Copy, Detail, IconAction, ListRow, Section, layout, useTheme } from './ui';

export function Today({ db, page, intentions, taskRevision, calendarOpen, onCloseCalendar, onSettings, onTaskMenu, onIntentions, working, onWorkingChange }: {
  db: TodayDatabase | null;
  page: 'Today' | 'Inbox' | 'Settings';
  intentions: Intention[];
  taskRevision: number;
  calendarOpen: boolean;
  onCloseCalendar: () => void;
  onSettings: () => void;
  onTaskMenu: (task: Task) => void;
  onIntentions: (add: boolean) => void;
  working: boolean;
  onWorkingChange: (working: boolean) => void;
}) {
  const { colors, input } = useTheme();
  const session = useChatGPT();
  const [date, setDate] = useState(() => new Date());
  const day = localDate(date);
  const [overrideDay, setOverrideDay] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [commitmentId, setCommitmentId] = useState<string>();
  const [drafting, setDrafting] = useState(false);
  const [draftMessage, setDraftMessage] = useState('');
  const [manualError, setManualError] = useState('');
  const [calendarError, setCalendarError] = useState('');
  const [loaded, setLoaded] = useState<{ day: string; state: TodayState } | null>(null);
  const state = loaded?.day === day ? loaded.state : null;
  const [calendar, setCalendar] = useState<CalendarView>({ status: 'disconnected', intervals: [] });
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarDay, setCalendarDay] = useState('');
  const calendarQueue = useRef<Promise<void>>(Promise.resolve());
  const [feedUrl, setFeedUrl] = useState('');
  const [fileSnapshot, setFileSnapshot] = useState<CalendarSnapshot | null>(null);
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const pickerLifecycle = useRef(createPickerLifecycle());
  const [error, setError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [title, setTitle] = useState(''); const [start, setStart] = useState(''); const [end, setEnd] = useState('');
  const refreshVersion = useRef(0);
  const refresh = useCallback(async (report = setError) => {
    if (!db) return;
    const version = ++refreshVersion.current;
    const currentDay = localDate();
    const current = () => version === refreshVersion.current && localDate() === currentDay;
    await automaticRefresh(async () => {
      const state = await loadToday(db, currentDay);
      if (current()) setLoaded({ day: currentDay, state });
    }, updateError => {
      if (current()) report(updateError);
    });
  }, [db]);
  const withCalendarLock = useCallback(async (work: () => Promise<void>) => {
    const next = calendarQueue.current.then(work, work);
    calendarQueue.current = next.catch(() => {});
    await next;
  }, []);
  const refreshCalendarNow = useCallback(async () => {
    const savedFile = await SecureStore.getItemAsync('calendar-file-v1');
    const file = savedFile ? JSON.parse(savedFile) as CalendarSnapshot : null;
    setFileSnapshot(file);
    const day = localDate();
    const result = await refreshSavedSources(SecureStore, day, expoFetch as unknown as FeedFetch);
    setSourceIds(result.sources.map(source => source.id));
    setCalendar(result.view); setCalendarDay(day); setCalendarError('');
  }, []);
  const refreshCalendar = useCallback(async () => {
    setCalendarLoading(true);
    try { await withCalendarLock(refreshCalendarNow); } finally { setCalendarLoading(false); }
  }, [withCalendarLock, refreshCalendarNow]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let refreshedDay = '';
    let previousState: string | null = AppState.currentState;
    const update = (reloadPlan = true) => {
      refreshedDay = localDate();
      setDate(new Date());
      if (db) {
        if (reloadPlan) void refresh();
        void refreshCalendar().catch(() => {
          setCalendar(current => ({ ...current, status: 'stale' }));
          setCalendarError('Could not load calendar settings.');
        });
      }
      clearTimeout(timer);
      const next = new Date(); next.setHours(24, 0, 0, 0);
      timer = setTimeout(() => update(), Math.max(1, next.getTime() - Date.now()));
    };
    update(false);
    const subscription = AppState.addEventListener('change', state => {
      const reopened = shouldRefreshCalendarOnOpen(previousState, state, pickerLifecycle.current.transition(state));
      previousState = state;
      if (state === 'active') {
        if (refreshedDay !== localDate() || reopened) update();
        else void refresh();
      }
    });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [db, refresh, refreshCalendar]);
  useEffect(() => {
    if (page === 'Today') void refresh();
  }, [page, refresh, taskRevision]);
  useEffect(() => { setDraftMessage(''); setReviewId(null); }, [day, page, taskRevision]);

  async function run(work: () => Promise<void>, report = setError) {
    if (!db || working || lock.current) return;
    ++refreshVersion.current;
    lock.current = true; setBusy(true); onWorkingChange(true);
    try { await runTodayAction(work, refresh, report); }
    finally { lock.current = false; setBusy(false); onWorkingChange(false); }
  }
  const busyTimes = mergeBusy([
    ...(calendarDay === day ? calendar.intervals : []),
    ...(fileSnapshot?.day === day ? fileSnapshot.intervals : []),
  ]);
  const packed = isPackedDay([...busyTimes, ...(state?.commitments ?? [])]);
  const allowMore = packed && overrideDay === day;
  const canDraft = session.ready && session.connected && session.planAccess;

  async function generate(swapId?: string) {
    if (!db || working || calendarLoading || lock.current || session.busy) return;
    if (!canDraft) { onSettings(); return; }
    setDrafting(true);
    setDraftMessage('');
    try {
      await run(async () => {
        const ok = await chatGPTSession.authorized((token, _model, signal) =>
          generateToday(db, day, createPlannerProvider(expoFetch as unknown as Requester, token, true), signal, swapId, busyTimes, allowMore));
        if (!ok) setError('Could not get a draft. Try again when you’re ready.');
        else if (!swapId && !(await loadToday(db, day)).entries.some(entry => !entry.accepted)) {
          setDraftMessage('No additional suggestions for today.');
        }
      });
    } finally { setDrafting(false); }
  }

  const button = (label: string, action: () => void, disabled = false) =>
    <Action label={label} disabled={working || !db || disabled} onPress={action} />;
  const calendarStatus = calendarLoading ? 'Updating availability…'
    : calendar.status === 'stale' ? 'Calendar unavailable. Showing any saved busy times for today.'
    : calendar.status === 'disconnected' && fileSnapshot?.day !== day ? 'No calendar connected.'
    : !busyTimes.length ? 'No imported busy time today.' : null;

  if (calendarOpen) return <Detail title="Calendar" onClose={onCloseCalendar} busy={working}>
    <Copy tone="muted">{calendarStatus ?? 'Availability is up to date.'}</Copy>
    <Copy tone="muted">Use a private limited-view Proton Calendar link to import availability automatically. If link sharing is unavailable on your Proton plan, import a read-only ICS file for today.</Copy>
    <Copy tone="muted">Anyone with the link can view availability. Keep it private.</Copy>
    <Copy>Private calendar HTTPS link</Copy>
    <TextInput placeholderTextColor={colors.muted} editable={!working} secureTextEntry autoComplete="off" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Private calendar HTTPS link" placeholder="https://" value={feedUrl} onChangeText={setFeedUrl} style={input} />
    {button('Import read-only ICS file', () => void run(async () => {
      pickerLifecycle.current.start();
      let selection: Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>;
      try { selection = await DocumentPicker.getDocumentAsync({ type: ['text/calendar', 'text/plain', 'application/octet-stream'], copyToCacheDirectory: true }); }
      finally { pickerLifecycle.current.finish(AppState.currentState); }
      if (selection.canceled) return;
      const file = new File(selection.assets[0].uri);
      let intervals;
      try {
        if (!Number.isFinite(file.size) || file.size > MAX_BYTES || (selection.assets[0].size != null && selection.assets[0].size > MAX_BYTES)) throw new Error('The calendar file is unavailable or too large.');
        intervals = parseBusy(await file.text(), localDate());
      } catch { throw new Error('Could not read the calendar file.'); } finally { file.delete(); }
      const snapshot = { day: localDate(), intervals, updated: Date.now() };
      await SecureStore.setItemAsync('calendar-file-v1', JSON.stringify(snapshot)); setFileSnapshot(snapshot);
    }, setSettingsError))}
    {fileSnapshot && button('Remove calendar file', () => void run(async () => {
      await SecureStore.deleteItemAsync('calendar-file-v1');
      setFileSnapshot(null);
    }, setSettingsError))}
    {button('Connect calendar', () => void run(async () => {
      let url: string; try { url = validateUrl(feedUrl); } catch { throw new Error('Enter a valid HTTPS calendar link.'); }
      await withCalendarLock(async () => {
        const sources = await readSources(SecureStore);
        if (sources.some(source => source.url === url)) throw new Error('Calendar is already connected.');
        await saveSources(SecureStore, [...sources, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, url }]);
        setFeedUrl(''); await refreshCalendarNow();
      });
    }, setSettingsError), calendarLoading || !feedUrl.trim())}
    {sourceIds.map((id, index) => <View key={id}>{button(`Disconnect calendar ${index + 1}`, () => void run(async () => {
      await withCalendarLock(async () => {
        const sources = (await readSources(SecureStore)).filter(source => source.id !== id);
        await saveSources(SecureStore, sources); setSourceIds(sources.map(source => source.id));
        const snapshots = sources.map(source => source.snapshot).filter((snapshot): snapshot is CalendarSnapshot => !!snapshot && snapshot.day === localDate());
        const intervals = mergeBusy(snapshots.flatMap(snapshot => snapshot.intervals));
        setCalendar({ status: !sources.length ? 'disconnected' : sources.some(source => source.failed !== false || source.snapshot?.day !== localDate()) ? 'stale' : intervals.length ? 'fresh' : 'empty', intervals, updated: snapshots.length ? Math.max(...snapshots.map(snapshot => snapshot.updated)) : undefined }); setCalendarDay(localDate());
      });
    }, setSettingsError))}</View>)}
    {sourceIds.length > 0 && button('Refresh calendar', () => void run(refreshCalendar, setSettingsError), calendarLoading)}
    {!!(settingsError || calendarError) && <Copy tone="error" accessibilityRole="alert">{settingsError || calendarError}</Copy>}
  </Detail>;
  if (page !== 'Today') return null;

  const accepted = state?.entries.filter(entry => entry.accepted) ?? [];
  const visibleAccepted = accepted.filter(entry => state?.tasks.find(task => task.id === entry.taskId)?.status !== 'archived');
  const review = state?.entries.filter(entry => !entry.accepted) ?? [];
  const selectedSuggestion = review.find(entry => entry.entryId === reviewId);
  const suggestedTask = state?.tasks.find(task => task.id === selectedSuggestion?.taskId);
  const hasOpenTasks = state?.tasks.some(task => task.status === 'open');
  const hasDraftCandidates = accepted.length < maxTodayEntries && state?.tasks.some(task => task.status === 'open'
    && !accepted.some(entry => entry.taskId === task.id)
    && !state.decisions.some(decision => decision.taskId === task.id && decision.decision === 'not_today'));

  function resetCommitment() {
    setManualError(''); setManualOpen(false); setCommitmentId(undefined); setTitle(''); setStart(''); setEnd('');
  }

  return <View style={{ gap: 18 }}>
    <Copy tone="muted">{date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</Copy>
    <Section title="Plan">
      {!state && !error && <Copy tone="muted">Loading your plan…</Copy>}
      {state && !hasOpenTasks && !visibleAccepted.length && !review.length &&
        <Copy tone="muted">Tap + to capture a task.</Copy>}
      {visibleAccepted.map(entry => {
        const task = state?.tasks.find(item => item.id === entry.taskId);
        const done = task?.status === 'done';
        return <ListRow key={entry.entryId} title={task?.title ?? 'Unavailable task'}
          subtitle={done ? 'Done · tap the check to reopen' : task?.status === 'waiting' ? 'Waiting' : undefined}
          leading={task && <IconAction icon={done ? 'check' : 'circle'}
            label={done ? `Reopen ${task.title}` : `Complete ${task.title}`} checked={done}
            disabled={working} onPress={() => void run(() => completeTodayTask(db!, day, entry.entryId, !done))} />}
          trailing={task && <IconAction icon="more" label={`Actions for ${task.title}`}
            disabled={working} onPress={() => onTaskMenu(task)} />} />;
      })}
      {review.length > 0 && <Copy tone="heading" accessibilityRole="header">Suggestions</Copy>}
      {review.map(entry => {
        const task = state?.tasks.find(item => item.id === entry.taskId);
        return <ListRow key={entry.entryId} title={entry.proposedTitle ?? task?.title ?? 'Unavailable task'}
          subtitle={entry.proposedTitle ? `Next action for ${task?.title ?? 'goal'}` : entry.whyNow}
          onPress={() => setReviewId(entry.entryId)} />;
      })}
      {hasOpenTasks && !hasDraftCandidates && !visibleAccepted.length && !review.length &&
        <Copy tone="muted">No more tasks to plan today.</Copy>}
      {!!(error || draftMessage) && <Copy tone={error ? 'error' : 'muted'} accessibilityLiveRegion="polite">{error || draftMessage}</Copy>}
      {packed && <>
        <Copy tone="muted">{allowMore ? 'Fuller draft enabled. Calendar busy time is unchanged.' : 'Busy time makes today look packed.'}</Copy>
        {button(allowMore ? 'Use detected capacity' : 'Allow more tasks today', () => { setOverrideDay(allowMore ? '' : day); setDraftMessage(''); })}
      </>}
      {hasDraftCandidates && !review.length && <View style={layout.stack}>
        <Action primary label={drafting ? 'Preparing draft…' : 'Draft my plan'} disabled={busy || calendarLoading || session.busy}
          onPress={() => void generate()} />
        {canDraft && <Copy tone="muted">Drafting shares open tasks, busy times and planning decisions with ChatGPT.</Copy>}
      </View>}
    </Section>
    <Section title="Intentions">
      {intentions.slice(0, 2).map(item => <Copy key={item.id}>{item.text}</Copy>)}
      <View style={layout.flow}>
        {button('Add intention', () => onIntentions(true))}
        {intentions.length > 0 && button('Manage intentions', () => onIntentions(false))}
      </View>
    </Section>
    <Section title="Availability">
      {!!calendarStatus && <Copy tone="muted">{calendarStatus}</Copy>}
      {busyTimes.map(interval => <ListRow key={interval.start} title={interval.start === '00:00' && interval.end === '24:00' ? 'All day · Busy' : `${interval.start}–${interval.end} · Busy`} />)}
      {state?.commitments.map(commitment => <ListRow key={commitment.id} title={commitment.title}
        subtitle={`${commitment.start}–${commitment.end}`} disabled={busy} onPress={() => {
          setManualError(''); setCommitmentId(commitment.id); setTitle(commitment.title);
          setStart(commitment.start); setEnd(commitment.end); setManualOpen(true);
        }} />)}
      {button('Add a commitment', () => setManualOpen(true))}
    </Section>
    {selectedSuggestion && <Detail title="Review suggestion" onClose={() => setReviewId(null)} busy={busy}
      footer={button(selectedSuggestion.proposedTitle ? 'Keep and save action' : 'Keep',
        () => void run(() => decideToday(db!, day, selectedSuggestion.entryId, 'keep')), suggestedTask?.status !== 'open')}>
      <Copy tone="heading">{selectedSuggestion.proposedTitle ?? suggestedTask?.title ?? 'Unavailable task'}</Copy>
      {selectedSuggestion.proposedTitle && <Copy tone="muted">Next action for {suggestedTask?.title}</Copy>}
      <Copy tone="muted">{selectedSuggestion.whyNow}</Copy>
      <View style={layout.flow}>
        {button('Swap', () => {
          if (!canDraft) setReviewId(null);
          void generate(selectedSuggestion.entryId);
        }, calendarLoading || session.busy)}
        {button('Not today', () => void run(() => decideToday(db!, day, selectedSuggestion.entryId, 'not_today')))}
      </View>
      {canDraft && <Copy tone="muted">Swapping shares open tasks, busy times and planning decisions with ChatGPT.</Copy>}
      {!!error && <Copy tone="error" accessibilityRole="alert">{error}</Copy>}
    </Detail>}
    {manualOpen && <Detail title={commitmentId ? 'Edit commitment' : 'New commitment'} onClose={resetCommitment} busy={busy}
      footer={<Action primary label="Save commitment" disabled={working || !db} onPress={() => void run(async () => {
        await saveCommitment(db!, day, title, start.trim(), end.trim(), commitmentId);
        resetCommitment();
      }, setManualError)} />}>
      <View style={layout.stack}>
        <Copy>Commitment title</Copy>
        <TextInput editable={!busy} accessibilityLabel="Commitment title" placeholderTextColor={colors.muted} value={title} onChangeText={setTitle} style={input} />
        <Copy>Start time (HH:MM)</Copy>
        <TextInput editable={!busy} accessibilityLabel="Start time (HH:MM)" placeholderTextColor={colors.muted} value={start} onChangeText={setStart} style={input} />
        <Copy>End time (HH:MM)</Copy>
        <TextInput editable={!busy} accessibilityLabel="End time (HH:MM)" placeholderTextColor={colors.muted} value={end} onChangeText={setEnd} style={input} />
        {!!manualError && <Copy tone="error" accessibilityRole="alert">{manualError}</Copy>}
      </View>
    </Detail>}
  </View>;
}
