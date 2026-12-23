import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, TextInput, View } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { readSources, saveSources, refreshSources, validateUrl, parseBusy, mergeBusy, MAX_BYTES, type CalendarView, type CalendarSnapshot, type FeedFetch } from './calendar/calendar';
import { chatGPTSession } from './chatgpt/android';
import type { Requester } from './chatgpt/oauth';
import { createPlannerProvider } from './planning/provider';
import { addCommitment, automaticRefresh, decideToday, generateToday, loadToday, localDate, shouldRefreshCalendarOnOpen, createPickerLifecycle, type TodayDatabase, type TodayState } from './planning/today';

export function Today({ db }: { db: TodayDatabase | null }) {
  const [state, setState] = useState<TodayState | null>(null);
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
  const [title, setTitle] = useState(''); const [start, setStart] = useState(''); const [end, setEnd] = useState('');
  const refresh = useCallback(async () => { if (db) setState(await loadToday(db, localDate())); }, [db]);
  const withCalendarLock = useCallback(async (work: () => Promise<void>) => {
    const next = calendarQueue.current.then(work, work);
    calendarQueue.current = next.catch(() => {});
    await next;
  }, []);
  const refreshCalendarNow = useCallback(async () => {
    const sources = await readSources(SecureStore);
    const savedFile = await SecureStore.getItemAsync('calendar-file-v1');
    const file = savedFile ? JSON.parse(savedFile) as CalendarSnapshot : null;
    setFileSnapshot(file?.day === localDate() ? file : null);
    const day = localDate();
    const result = await refreshSources(sources, day, expoFetch as unknown as FeedFetch);
    await saveSources(SecureStore, result.sources);
    setSourceIds(result.sources.map(source => source.id));
    setCalendar(result.view); setCalendarDay(day);
  }, []);
  const refreshCalendar = useCallback(async () => {
    setCalendarLoading(true);
    try { await withCalendarLock(refreshCalendarNow); } finally { setCalendarLoading(false); }
  }, [withCalendarLock, refreshCalendarNow]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let refreshedDay = '';
    let previousState: string | null = AppState.currentState;
    const update = () => {
      refreshedDay = localDate();
      if (db) { void automaticRefresh(refresh, setError); void refreshCalendar().catch(() => { setCalendar(current => ({ ...current, status: 'stale' })); setError('Could not load calendar settings.'); }); }
      clearTimeout(timer);
      const next = new Date(); next.setHours(24, 0, 0, 0);
      timer = setTimeout(update, Math.max(1, next.getTime() - Date.now()));
    };
    update();
    const subscription = AppState.addEventListener('change', state => {
      const reopened = shouldRefreshCalendarOnOpen(previousState, state, pickerLifecycle.current.transition(state));
      previousState = state;
      if (state === 'active') {
        if (refreshedDay !== localDate() || reopened) update();
        else void automaticRefresh(refresh, setError);
      }
    });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [db, refresh, refreshCalendar]);
  async function run(work: () => Promise<void>) {
    if (!db || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); await refresh(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not update Today.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function generate(swapId?: string) {
    if (!db || calendarLoading) return;
    await run(async () => {
      const ok = await chatGPTSession.authorized(async (token, _model, signal) => generateToday(db, localDate(), createPlannerProvider(expoFetch as unknown as Requester, token, true), signal, swapId, mergeBusy([...(calendarDay === localDate() ? calendar.intervals : []), ...(fileSnapshot?.day === localDate() ? fileSnapshot.intervals : [])])));
      if (!ok) setError('A valid draft was unavailable. Your commitments and accepted plan are unchanged.');
    });
  }
  const button = (label: string, action: () => void) => <Pressable accessibilityRole="button" disabled={busy || calendarLoading || !db} onPress={action}><Text style={{ color: '#234D3B', fontWeight: '700', paddingVertical: 8 }}>{label}</Text></Pressable>;
  return <View style={{ gap: 12, marginTop: 16 }}>
    <Text accessibilityRole="header" style={{ fontSize: 19, fontWeight: '700' }}>Calendar availability</Text>
    <Text>Proton Calendar sharing links require a paid Proton plan. Create a limited-view link in Proton Calendar settings (proton.me/support/share-calendar-via-link). Anyone with the link can view availability: keep it private and revoke it in Proton when needed. Updates can take up to eight hours.</Text>
    <Text>If sharing links are unavailable, export a read-only ICS file from Proton Calendar and import it here. File imports are a snapshot for today; import again for updates or another day.</Text>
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
    }))}
    {fileSnapshot && <View><Text>Imported file: {fileSnapshot.intervals.length ? 'busy times shown below' : 'no busy time today'}.</Text>{fileSnapshot.intervals.map((c, i) => <Text key={`${c.start}-${i}`}>{c.start}–{c.end} · Busy</Text>)}{button('Remove imported file', () => void run(async () => { await SecureStore.deleteItemAsync('calendar-file-v1'); setFileSnapshot(null); }))}</View>}
    <Text>Private calendar HTTPS link</Text>
    <TextInput placeholderTextColor="#596B61" editable={!busy} secureTextEntry autoComplete="off" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Private calendar HTTPS link" placeholder="Private HTTPS calendar link" value={feedUrl} onChangeText={setFeedUrl} style={{ backgroundColor: 'white', color: '#172C24', padding: 10, fontSize: 16 }} />
    {button('Connect calendar', () => void run(async () => {
      let url: string; try { url = validateUrl(feedUrl); } catch { throw new Error('Enter a valid HTTPS calendar link.'); }
      await withCalendarLock(async () => {
        const sources = await readSources(SecureStore);
        if (sources.some(source => source.url === url)) throw new Error('Calendar is already connected.');
        await saveSources(SecureStore, [...sources, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, url }]);
        setFeedUrl(''); await refreshCalendarNow();
      });
    }))}
    {sourceIds.map((id, index) => <View key={id}>{button(`Disconnect calendar ${index + 1}`, () => void run(async () => {
      await withCalendarLock(async () => {
        const sources = (await readSources(SecureStore)).filter(source => source.id !== id);
        await saveSources(SecureStore, sources); setSourceIds(sources.map(source => source.id));
        const snapshots = sources.map(source => source.snapshot).filter((snapshot): snapshot is CalendarSnapshot => !!snapshot && snapshot.day === localDate());
        const intervals = mergeBusy(snapshots.flatMap(snapshot => snapshot.intervals));
        setCalendar({ status: !sources.length ? 'disconnected' : sources.some(source => source.failed !== false || source.snapshot?.day !== localDate()) ? 'stale' : intervals.length ? 'fresh' : 'empty', intervals, updated: snapshots.length ? Math.max(...snapshots.map(snapshot => snapshot.updated)) : undefined }); setCalendarDay(localDate());
      });
    }))}</View>)}
    <Text>{calendar.status === 'disconnected' ? 'No calendar connected.' : calendar.status === 'stale' ? 'Calendar unavailable; showing last-known availability for today if available.' : calendar.status === 'empty' ? 'Calendar refreshed: no busy time today.' : 'Calendar availability refreshed.'}{calendar.updated ? ` Last successful refresh: ${new Date(calendar.updated).toLocaleString()}.` : ''}</Text>
    {calendarDay === localDate() && calendar.intervals.map((c, index) => <Text key={`${c.start}-${index}`}>{c.start}–{c.end} · Busy</Text>)}
    {button('Refresh calendar', () => void run(refreshCalendar))}
    <Text accessibilityRole="header" style={{ fontSize: 19, fontWeight: '700' }}>Commitments</Text>
    {state?.commitments.length === 0 && <Text>No commitments added for today.</Text>}
    {state?.commitments.map((c, index) => <Text key={`${c.start}-${index}`}>{c.start}–{c.end} · {c.title}</Text>)}
    <Text style={{ color: '#172C24', fontSize: 16 }}>Commitment title</Text>
    <TextInput editable={!busy} accessibilityLabel="Commitment title" placeholder="Commitment" placeholderTextColor="#596B61" value={title} onChangeText={setTitle} style={{ backgroundColor: 'white', color: '#172C24', padding: 10, fontSize: 16 }} />
    <Text style={{ color: '#172C24', fontSize: 16 }}>Start time (HH:MM)</Text>
    <TextInput editable={!busy} accessibilityLabel="Start time (HH:MM)" placeholder="HH:MM" placeholderTextColor="#596B61" value={start} onChangeText={setStart} style={{ backgroundColor: 'white', color: '#172C24', padding: 10, fontSize: 16 }} />
    <Text style={{ color: '#172C24', fontSize: 16 }}>End time (HH:MM)</Text>
    <TextInput editable={!busy} accessibilityLabel="End time (HH:MM)" placeholder="HH:MM" placeholderTextColor="#596B61" value={end} onChangeText={setEnd} style={{ backgroundColor: 'white', color: '#172C24', padding: 10, fontSize: 16 }} />
    {button('Add commitment', () => void run(async () => { await addCommitment(db!, localDate(), title, start, end); setTitle(''); setStart(''); setEnd(''); }))}
    <Text accessibilityRole="header" style={{ fontSize: 19, fontWeight: '700' }}>Today’s plan</Text>
    <Text>Requesting a draft sends your open tasks, commitments and recent decisions to ChatGPT using your plan allowance.</Text>
    {button('Request AI draft', () => void generate())}
    {button('Refresh Today', () => void run(async () => {}))}
    {state?.entries.length === 0 && <Text>No plan items yet. Request a draft when you are ready.</Text>}
    {state?.entries.map(entry => {
      const task = state.tasks.find(t => t.id === entry.taskId);
      return <View key={entry.entryId} style={{ backgroundColor: 'white', padding: 14, borderRadius: 10, gap: 4 }}>
        <Text style={{ fontSize: 17 }}>{entry.proposedTitle ?? task?.title ?? 'Unavailable task'}</Text>
        {entry.proposedTitle && <Text>Proposed next action for {task?.title}</Text>}
        <Text>{entry.whyNow}{entry.optional ? ' · Optional long-term work' : ''}</Text>
        {entry.accepted ? <Text>Kept</Text> : <View style={{ flexDirection: 'row', gap: 18 }}>
          {button(entry.proposedTitle ? 'Keep and save action' : 'Keep', () => void run(() => decideToday(db!, localDate(), entry.entryId, 'keep')))}
          {button('Swap', () => void generate(entry.entryId))}
          {button('Not today', () => void run(() => decideToday(db!, localDate(), entry.entryId, 'not_today')))}
        </View>}
      </View>;
    })}
    {!!error && <Text accessibilityRole="alert" style={{ color: '#9B2020' }}>{error}</Text>}
  </View>;
}
