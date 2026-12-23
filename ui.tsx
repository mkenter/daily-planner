import { useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';

import { palettes } from './theme';

export function useTheme() {
  const dark = useColorScheme() === 'dark';
  const colors = palettes[dark ? 'dark' : 'light'];
  return { colors, dark, input: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.surface, color: colors.text, borderColor: colors.line, borderWidth: 1, borderRadius: 8, fontSize: 16 } };
}

export const layout = StyleSheet.create({
  stack: { gap: 10 },
  flow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
});

export function Copy({ tone, style, ...props }: ComponentProps<typeof Text> & { tone?: 'title' | 'heading' | 'muted' | 'error' }) {
  const { colors } = useTheme();
  return <Text {...props} style={[
    { fontSize: 16, color: tone === 'muted' ? colors.muted : tone === 'error' ? colors.error : colors.text },
    tone === 'title' && { fontSize: 30, fontWeight: '700' },
    tone === 'heading' && { fontSize: 19, fontWeight: '700' },
    style,
  ]} />;
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  return <View style={[layout.stack, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingTop: 16 }]}>
    <Copy tone="heading" accessibilityRole="header">{title}</Copy>
    {children}
  </View>;
}

export function Action({ label, primary, ...props }: Omit<ComponentProps<typeof Pressable>, 'children' | 'style'> & { label: string; primary?: boolean }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const selected = props.accessibilityState?.selected || props.accessibilityState?.checked;
  return <Pressable accessibilityRole="button" {...props} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    accessibilityState={{ ...props.accessibilityState, disabled: props.disabled ?? undefined }}
    style={({ pressed }) => ({
      minHeight: 48, minWidth: 48, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8,
      borderWidth: 2, borderColor: focused ? colors.line : 'transparent',
      backgroundColor: primary ? colors.accent : selected || pressed ? colors.tint : 'transparent',
      opacity: props.disabled ? 0.55 : 1,
    })}>
    <Text style={{ fontSize: 16, fontWeight: '600', color: primary ? colors.onAccent : colors.accent }}>{label}</Text>
  </Pressable>;
}
