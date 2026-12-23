export const palettes = {
  light: { background: '#FFFFFF', surface: '#F4F5F8', text: '#14151A', muted: '#515463', accent: '#353FB9', onAccent: '#FFFFFF', tint: '#E9EBFF', divider: '#7F8393', line: '#747886', error: '#A12130' },
  dark: { background: '#14151A', surface: '#202128', text: '#F2F2F8', muted: '#BFC1CF', accent: '#B9BFFF', onAccent: '#20246B', tint: '#30345B', divider: '#83899E', line: '#9599AC', error: '#FFB3BB' },
};

export function plannerInputStyle(colors: typeof palettes.light) {
  return {
    minHeight: 48, paddingHorizontal: 12, paddingVertical: 10,
    backgroundColor: colors.surface, color: colors.text, borderColor: colors.line,
    borderWidth: 1, borderRadius: 8, fontSize: 16,
  };
}
