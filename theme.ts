export const palettes = {
  light: { background: '#FBFAF8', surface: '#F2F0EE', text: '#202128', muted: '#585661', accent: '#A64D26', onAccent: '#FFFFFF', tint: '#FFDCCB', tintInk: '#773310', divider: '#DAD5D2', line: '#756E72', error: '#A12130' },
  dark: { background: '#16171D', surface: '#23232B', text: '#F3F2F6', muted: '#B8B7C0', accent: '#FFA77E', onAccent: '#29170E', tint: '#553A31', tintInk: '#FFDCCB', divider: '#373740', line: '#95909E', error: '#FFB3BB' },
};

export function plannerInputStyle(colors: typeof palettes.light) {
  return {
    minHeight: 48, paddingHorizontal: 12, paddingVertical: 10,
    backgroundColor: colors.surface, color: colors.text, borderColor: colors.line,
    borderWidth: 1, borderRadius: 8, fontSize: 16,
  };
}
