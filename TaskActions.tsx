import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { Task, TaskStatus } from './storage/contracts';
import { Action, Copy, ListRow, layout, useTheme } from './ui';

export function TaskActions({ task, busy, error, onClose, onEdit, onStatus, onDelete, onClearError }: {
  task: Task; busy: boolean; error: string; onClose: () => void; onEdit: () => void;
  onStatus: (status: TaskStatus) => void; onDelete: () => void; onClearError: () => void;
}) {
  const { colors } = useTheme();
  const [confirm, setConfirm] = useState(false);
  function back() {
    if (busy) return;
    if (confirm) { onClearError(); setConfirm(false); }
    else onClose();
  }

  return <Modal transparent animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={back}>
    <SafeAreaProvider>
      <SafeAreaView edges={['top', 'right', 'left', 'bottom']} style={{ flex: 1, backgroundColor: '#0007', justifyContent: 'flex-end' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss task actions" disabled={busy}
          accessibilityState={{ disabled: busy }} style={{ flex: 1 }} onPress={back} />
        <View accessibilityViewIsModal style={{ maxHeight: '90%', backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 }}>
          <View accessible={false} style={{ width: 32, height: 4, borderRadius: 2, alignSelf: 'center', backgroundColor: colors.line }} />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20 }}>
            <Copy tone="heading" accessibilityRole="header">{confirm ? 'Delete this item?' : task.title}</Copy>
            {confirm ? <View style={layout.stack}>
              <Copy>This removes “{task.title}” from Inbox and any plans.{task.kind === 'goal' ? ' Linked next actions stay in Inbox.' : ''}</Copy>
              <View style={layout.flow}>
                <Action label="Cancel" disabled={busy} onPress={back} />
                <Action primary label="Delete permanently" disabled={busy} onPress={onDelete} />
              </View>
            </View> : <>
              <ListRow title="Edit details" disabled={busy} onPress={onEdit} />
              {task.status !== 'open' && <ListRow title="Move to open" disabled={busy} onPress={() => onStatus('open')} />}
              {task.status !== 'waiting' && <ListRow title="Mark waiting" disabled={busy} onPress={() => onStatus('waiting')} />}
              {task.status !== 'done' && <ListRow title="Mark done" disabled={busy} onPress={() => onStatus('done')} />}
              {task.status !== 'archived' && <ListRow title="Archive" disabled={busy} onPress={() => onStatus('archived')} />}
              <ListRow title="Delete" disabled={busy} onPress={() => { onClearError(); setConfirm(true); }} />
              <Action label="Close" disabled={busy} onPress={back} />
            </>}
            {!!error && <Copy tone="error" accessibilityRole="alert">{error}</Copy>}
          </ScrollView>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  </Modal>;
}
