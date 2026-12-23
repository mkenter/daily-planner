import { useSyncExternalStore } from 'react';
import { chatGPTSession, chatGPTSupported } from './chatgpt/android';
import { Action, Copy, Section } from './ui';

export function useChatGPT() {
  return useSyncExternalStore(chatGPTSession.subscribe, chatGPTSession.getSnapshot, chatGPTSession.getSnapshot);
}

export function ChatGPTSettings({ needsDraft, disabled }: { needsDraft: boolean; disabled: boolean }) {
  const state = useChatGPT();
  return <Section title="ChatGPT">
    <Copy tone="muted">{!chatGPTSupported ? 'ChatGPT sign-in is available in the Android development build.'
      : !state.ready && !state.error ? 'Checking connection…'
      : state.connected ? 'Connected' : 'Connect to request a draft for your day.'}</Copy>
    {chatGPTSupported && state.ready && (needsDraft || !state.connected || !state.planAccess) &&
      <Copy tone="muted">AI drafts use your ChatGPT plan. When you request one, open tasks, busy times and today’s planning decisions are shared with ChatGPT.</Copy>}
    {chatGPTSupported && state.ready && !state.connected &&
      <Action primary label={state.active ? 'Reconnect ChatGPT' : 'Connect ChatGPT'} disabled={disabled || state.busy}
        onPress={() => void chatGPTSession.signIn(state.active, true)} />}
    {state.ready && state.connected && !state.planAccess &&
      <Action primary label="Allow plan access" disabled={disabled || state.busy} onPress={() => void chatGPTSession.signIn(state.active, true)} />}
    {state.active && <Action label="Sign out" disabled={disabled || state.busy} onPress={() => void chatGPTSession.signOut()} />}
    {state.error && <Copy tone="error" accessibilityRole="alert">{state.error}</Copy>}
    {!state.ready && state.error && <Action label="Retry connection check" disabled={state.busy} onPress={() => void chatGPTSession.restore()} />}
  </Section>;
}
