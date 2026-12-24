import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Task, TaskStatus } from './storage/contracts';
import { Action, BottomTray, Copy, ListRow, layout } from './ui';

export function TaskActions({ task, busy, error, onClose, onEdit, onStatus, onDelete, onClearError }: {
  task: Task; busy: boolean; error: string; onClose: () => void; onEdit: () => void;
  onStatus: (status: TaskStatus) => void; onDelete: () => void; onClearError: () => void;
}) {
  const [confirm, setConfirm] = useState(false);

  function cancelConfirmation() {
    if (!confirm) return false;
    onClearError();
    setConfirm(false);
    return true;
  }

  return <BottomTray dismissLabel="Dismiss task actions" busy={busy} onClose={onClose} interceptDismiss={cancelConfirmation}>
    {dismiss => <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20 }}>
      <Copy tone="heading" accessibilityRole="header">{confirm ? 'Delete this item?' : task.title}</Copy>
      {confirm ? <View style={layout.stack}>
        <Copy>This removes “{task.title}” from Inbox and any plans.{task.kind === 'goal' ? ' Linked next actions stay in Inbox.' : ''}</Copy>
        <View style={layout.flow}>
          <Action label="Cancel" disabled={busy} onPress={dismiss} />
          <Action primary label="Delete permanently" disabled={busy} onPress={onDelete} />
        </View>
      </View> : <>
        <ListRow title="Edit details" disabled={busy} onPress={onEdit} />
        {task.status !== 'open' && <ListRow title="Move to open" disabled={busy} onPress={() => onStatus('open')} />}
        {task.status !== 'waiting' && <ListRow title="Mark waiting" disabled={busy} onPress={() => onStatus('waiting')} />}
        {task.status !== 'done' && <ListRow title="Mark done" disabled={busy} onPress={() => onStatus('done')} />}
        {task.status !== 'archived' && <ListRow title="Archive" disabled={busy} onPress={() => onStatus('archived')} />}
        <ListRow title="Delete" disabled={busy} onPress={() => { onClearError(); setConfirm(true); }} />
        <Action label="Close" disabled={busy} onPress={dismiss} />
      </>}
      {!!error && <Copy tone="error" accessibilityRole="alert">{error}</Copy>}
    </ScrollView>}
  </BottomTray>;
}
