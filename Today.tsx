import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, TextInput, View } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import { chatGPTSession } from './chatgpt/android';
import type { Requester } from './chatgpt/oauth';
import { createPlannerProvider } from './planning/provider';
import { addCommitment, automaticRefresh, decideToday, generateToday, loadToday, localDate, type TodayDatabase, type TodayState } from './planning/today';

export function Today({ db }: { db: TodayDatabase | null }) {
  const [state, setState] = useState<TodayState | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState(''); const [start, setStart] = useState(''); const [end, setEnd] = useState('');
  const refresh = useCallback(async () => { if (db) setState(await loadToday(db, localDate())); }, [db]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      if (db) void automaticRefresh(refresh, setError);
      clearTimeout(timer);
      const next = new Date(); next.setHours(24, 0, 0, 0);
      timer = setTimeout(update, Math.max(1, next.getTime() - Date.now()));
    };
    update();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [db, refresh]);
  async function run(work: () => Promise<void>) {
    if (!db || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); await refresh(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not update Today.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function generate(swapId?: string) {
    if (!db) return;
    await run(async () => {
      const ok = await chatGPTSession.authorized(async (token, _model, signal) => generateToday(db, localDate(), createPlannerProvider(expoFetch as unknown as Requester, token, true), signal, swapId));
      if (!ok) setError('A valid draft was unavailable. Your commitments and accepted plan are unchanged.');
    });
  }
  const button = (label: string, action: () => void) => <Pressable accessibilityRole="button" disabled={busy || !db} onPress={action}><Text style={{ color: '#234D3B', fontWeight: '700', paddingVertical: 8 }}>{label}</Text></Pressable>;
  return <View style={{ gap: 12, marginTop: 16 }}>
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
