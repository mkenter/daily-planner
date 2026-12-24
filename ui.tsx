import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { palettes, plannerInputStyle } from './theme';

export function useTheme() {
  const dark = useColorScheme() === 'dark';
  const colors = palettes[dark ? 'dark' : 'light'];
  return { colors, dark, input: plannerInputStyle(colors) };
}

export const layout = StyleSheet.create({
  stack: { gap: 10 },
  flow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
});

export function Copy({ tone, style, ...props }: ComponentProps<typeof Text> & { tone?: 'title' | 'heading' | 'muted' | 'error' }) {
  const { colors } = useTheme();
  return <Text {...props} style={[
    { fontSize: tone === 'muted' ? 14 : 17, color: tone === 'muted' ? colors.muted : tone === 'error' ? colors.error : colors.text },
    tone === 'title' && { fontSize: 32, fontWeight: '600' },
    tone === 'heading' && { fontSize: 20, fontWeight: '600' },
    style,
  ]} />;
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  return <View style={[layout.stack, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, paddingTop: 12 }]}>
    <Copy tone="heading" accessibilityRole="header">{title}</Copy>
    {children}
  </View>;
}

export function Action({ label, primary, ...props }: Omit<ComponentProps<typeof Pressable>, 'children' | 'style'> & { label: string; primary?: boolean }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const selected = props.accessibilityState?.selected || props.accessibilityState?.checked;
  return <Pressable accessibilityRole="button" {...props} onFocus={event => { setFocused(true); props.onFocus?.(event); }}
    onBlur={event => { setFocused(false); props.onBlur?.(event); }}
    accessibilityState={{ ...props.accessibilityState, disabled: props.disabled ?? undefined }}
    style={({ pressed }) => ({
      minHeight: 48, minWidth: 48, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8,
      borderWidth: 2, borderColor: focused ? colors.line : 'transparent',
      backgroundColor: primary ? colors.accent : selected ? colors.tint : pressed ? colors.surface : 'transparent',
      opacity: props.disabled ? 0.55 : 1,
    })}>
    <Text style={{ fontSize: 16, fontWeight: '600', color: primary ? colors.onAccent : selected ? colors.tintInk : colors.accent }}>{label}</Text>
  </Pressable>;
}

const materialIcons = { Today: 'event', Inbox: 'inbox', Settings: 'settings', calendar: 'event', edit: 'edit' } as const;
const glyphs = { add: '+', back: '‹', next: '›', check: '✓', circle: '○', account: '◎', intention: '✦', more: '⋮', goal: '◎', close: '×' };
type IconName = keyof typeof materialIcons | keyof typeof glyphs;

export function Glyph({ name, color }: { name: IconName; color?: string }) {
  const { colors } = useTheme();
  const ink = color ?? colors.accent;
  if (name === 'Today' || name === 'Inbox' || name === 'Settings' || name === 'calendar' || name === 'edit') {
    return <View importantForAccessibility="no-hide-descendants" style={styles.iconFrame}>
      <MaterialIcons name={materialIcons[name]} size={24} color={ink} allowFontScaling={false} style={styles.materialIcon} />
    </View>;
  }
  return <Text accessible={false} importantForAccessibility="no" allowFontScaling={false}
    style={{ fontSize: 24, lineHeight: 28, color: ink, textAlign: 'center' }}>{glyphs[name]}</Text>;
}

export function IconAction({ icon, label, onPress, disabled, filled, checked }: {
  icon: IconName; label: string; onPress: () => void; disabled?: boolean; filled?: boolean; checked?: boolean;
}) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return <Pressable accessibilityRole={checked === undefined ? 'button' : 'checkbox'} accessibilityLabel={label}
    accessibilityState={{ disabled, checked }} disabled={disabled} onPress={onPress}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} android_ripple={{ color: colors.tint }}
    style={{ minWidth: filled ? 56 : 48, minHeight: filled ? 56 : 48, justifyContent: 'center',
      borderRadius: filled ? 16 : 8, borderWidth: 2, borderColor: focused ? colors.line : 'transparent',
      backgroundColor: filled ? colors.accent : 'transparent', opacity: disabled ? 0.55 : 1 }}>
    <Glyph name={icon} color={filled ? colors.onAccent : colors.accent} />
  </Pressable>;
}

export function AppBar({ title, onBack, busy }: { title: string; onBack?: () => void; busy?: boolean }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: 4,
    paddingLeft: onBack ? 4 : 20, paddingRight: 20, paddingTop: 8 }}>
    {onBack && <IconAction icon="back" label="Back" disabled={busy} onPress={onBack} />}
    <Copy tone="title" accessibilityRole="header" style={{ flex: 1, paddingVertical: 8 }}>{title}</Copy>
  </View>;
}

export function Detail({ title, onClose, busy, children, footer, onShow }: {
  title: string; onClose?: () => void; busy?: boolean; onShow?: () => void; children: React.ReactNode; footer?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return <Modal animationType="slide" statusBarTranslucent navigationBarTranslucent onShow={onShow}
    onRequestClose={() => { if (!busy) onClose?.(); }}>
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <AppBar title={title} onBack={onClose} busy={busy} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 16 }}>
            {children}
          </ScrollView>
          {footer && <View style={{ padding: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider }}>{footer}</View>}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  </Modal>;
}

export function ListRow({ title, subtitle, icon, onPress, disabled, leading, trailing }: {
  title: string; subtitle?: string; icon?: IconName; onPress?: () => void; disabled?: boolean; leading?: React.ReactNode; trailing?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const content = <>
    {icon && <Glyph name={icon} />}
    <View style={{ flex: 1, gap: 2 }}>
      <Copy>{title}</Copy>
      {!!subtitle && <Copy tone="muted">{subtitle}</Copy>}
    </View>
    {onPress && !trailing && <Glyph name="next" color={colors.muted} />}
  </>;
  const row = { minHeight: 64, flexDirection: 'row' as const, alignItems: 'center' as const, paddingVertical: 8, gap: 12 };
  return <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider }}>
    {leading}
    {onPress ? <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)} android_ripple={{ color: colors.tint }} style={[row, { flex: 1, backgroundColor: focused ? colors.tint : 'transparent' }]}>
      {content}
    </Pressable> : <View style={[row, { flex: 1 }]}>{content}</View>}
    {trailing}
  </View>;
}

const styles = StyleSheet.create({
  iconFrame: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  materialIcon: { width: 24, lineHeight: 24, includeFontPadding: false, textAlign: 'center' },
});

export function BottomTray({ busy, dismissLabel, onClose, onShow, interceptDismiss, children }: {
  busy: boolean; dismissLabel: string; onClose: () => void; onShow?: () => void;
  interceptDismiss?: () => boolean; children: (dismiss: () => void) => React.ReactNode;
}) {
  const { colors } = useTheme();
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const height = useRef(0);
  const offset = useRef(new Animated.Value(0)).current;
  const [laidOut, setLaidOut] = useState(false);

  useEffect(() => () => offset.stopAnimation(), [offset]);

  function dismiss() {
    if (busy || closingRef.current || interceptDismiss?.()) return;
    if (!height.current) { onClose(); return; }
    closingRef.current = true;
    setClosing(true);
    Animated.timing(offset, {
      toValue: height.current, duration: 180, easing: Easing.in(Easing.cubic), useNativeDriver: true,
    }).start(({ finished }) => { if (finished) onClose(); });
  }

  // The dialog and backdrop are stationary. Only the measured tray is translated.
  return <Modal transparent animationType="none" statusBarTranslucent navigationBarTranslucent onShow={onShow} onRequestClose={dismiss}>
    <SafeAreaProvider>
      <Pressable accessibilityRole="button" accessibilityLabel={dismissLabel} disabled={busy || closing}
        accessibilityState={{ disabled: busy || closing }} onPress={dismiss}
        style={[StyleSheet.absoluteFill, { backgroundColor: '#0007' }]} />
      <SafeAreaView pointerEvents="box-none" style={{ flex: 1 }}>
        <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, justifyContent: 'flex-end', overflow: 'hidden' }}>
          <Animated.View accessibilityViewIsModal pointerEvents={closing ? 'none' : 'auto'}
            onLayout={({ nativeEvent }) => {
              const nextHeight = nativeEvent.layout.height;
              if (!height.current && nextHeight > 0) {
                offset.setValue(nextHeight);
                setLaidOut(true);
                Animated.timing(offset, {
                  toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true,
                }).start();
              }
              height.current = nextHeight;
            }}
            style={{ maxHeight: '100%', flexShrink: 1, backgroundColor: colors.surface, opacity: laidOut ? 1 : 0,
              borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8, transform: [{ translateY: offset }] }}>
            <View accessible={false} style={{ width: 32, height: 4, borderRadius: 2, backgroundColor: colors.line, alignSelf: 'center' }} />
            {children(dismiss)}
          </Animated.View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  </Modal>;
}

export function EditorSheet({ title, onClose, busy, onShow, action, children }: {
  title: string; onClose: () => void; busy: boolean; onShow?: () => void;
  action: React.ReactNode; children: React.ReactNode;
}) {
  return <BottomTray dismissLabel="Dismiss editor" busy={busy} onClose={onClose} onShow={onShow}>
    {dismiss => <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingTop: 4 }}>
        <IconAction icon="close" label="Close editor" disabled={busy} onPress={dismiss} />
        <Copy tone="heading" accessibilityRole="header" style={{ flex: 1 }}>{title}</Copy>
        {action}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 20, gap: 12 }}>
        {children}
      </ScrollView>
    </>}
  </BottomTray>;
}
