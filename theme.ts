export const palettes = {
  light: { background: '#F7F5EF', surface: '#FFFDF8', text: '#202D24', muted: '#4D5C51', accent: '#2C5843', onAccent: '#FFFFFF', tint: '#E5EEE5', line: '#78877A', error: '#982D25' },
  dark: { background: '#171D19', surface: '#232C25', text: '#EDF2EA', muted: '#B6C5B8', accent: '#AED9B9', onAccent: '#173323', tint: '#304438', line: '#829487', error: '#FFB4AA' },
};

export function plannerInputStyle(colors: typeof palettes.light) {
  return {
    minHeight: 48, paddingHorizontal: 12, paddingVertical: 10,
    backgroundColor: colors.surface, color: colors.text, borderColor: colors.line,
    borderWidth: 1, borderRadius: 8, fontSize: 16,
  };
}
