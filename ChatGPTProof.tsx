import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import { chatGPTSession, chatGPTSupported } from './chatgpt/android';
import { syntheticDraft, type SyntheticDraft } from './chatgpt/draft';
import { safeMessage, type Requester } from './chatgpt/oauth';

const attemptKey = 'daily-planner.synthetic-proof-attempted.v1';
export function ChatGPTProof() {
  const state = useSyncExternalStore(chatGPTSession.subscribe, chatGPTSession.getSnapshot, chatGPTSession.getSnapshot);
  const [attempted, setAttempted] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [draft, setDraft] = useState<SyntheticDraft | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void chatGPTSession.restore();
    void SecureStore.getItemAsync(attemptKey).then(value => setAttempted(value !== null)).catch(() => setError('Secure proof storage is unavailable.'));
  }, []);
  async function generate() {
    if (lock.current || attempted || !state.connected || !state.planAccess) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await chatGPTSession.authorized(async (token, model, signal) => {
        // Persist before sending: an interrupted or failed request is still the single attempt.
        await SecureStore.setItemAsync(attemptKey, 'attempted');
        setAttempted(true);
        return syntheticDraft(expoFetch as unknown as Requester, token, model, signal);
      });
      setDraft(result);
    } catch (failure) { setError(safeMessage(failure)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <View style={{ marginTop: 24, padding: 16, gap: 12, backgroundColor: '#E3EDE5', borderRadius: 12 }}>
    <Text accessibilityRole="header" style={{ fontWeight: '700', fontSize: 18 }}>ChatGPT proof</Text>
    <Text>Register Daily Planner separately and choose whether to allow eligible requests to use your ChatGPT plan. The proof sends only a fixed synthetic example.</Text>
    {!chatGPTSupported && <Text>ChatGPT sign-in requires an Android development build.</Text>}
    {state.connected ? <Text>{state.planAccess ? 'Connected; plan permission granted.' : 'Connected; plan permission not granted.'}</Text> : <Text>Not connected.</Text>}
    {chatGPTSupported && <Pressable accessibilityRole="button" disabled={!state.ready || state.busy || busy} onPress={() => void chatGPTSession.signIn(state.active, !state.planAccess && state.connected)}><Text style={{ color: '#234D3B', fontWeight: '700' }}>{state.connected ? 'Reconnect or enable plan access' : 'Continue with ChatGPT'}</Text></Pressable>}
    {state.active && <Pressable accessibilityRole="button" disabled={state.busy || busy} onPress={() => void chatGPTSession.signOut()}><Text>Sign out</Text></Pressable>}
    <Pressable accessibilityRole="button" disabled={attempted || busy || !state.connected || !state.planAccess} onPress={() => void generate()}><Text style={{ color: attempted || !state.planAccess ? '#66776b' : '#234D3B', fontWeight: '700' }}>Generate one synthetic draft</Text></Pressable>
    {attempted && !draft && <Text>The synthetic draft attempt has already been used or secure storage is unavailable.</Text>}
    {draft && <View><Text accessibilityRole="header">Completed synthetic draft</Text>{draft.tasks.map((task, index) => <Text key={index}>{task.title} — {task.reason}</Text>)}</View>}
    {!!(error || state.error) && <Text accessibilityRole="alert">{error || state.error}</Text>}
  </View>;
}
