// MedSathi design tokens. Keep values identical to web/src/styles/tokens.css (see docs/DESIGN.md).

export const palettes = {
  light: {
    bg: '#F7F6F2', surface: '#FFFFFF', tint: '#EEECE4', text: '#18181B', textMuted: '#3F3F46',
    accent: '#0F766E', onAccent: '#FFFFFF', line: '#DAD7CD', border: '#71717A',
    taken: '#14532D', due: '#754503', missed: '#991B1B', focus: '#18181B',
  },
  dark: {
    bg: '#18181A', surface: '#242427', tint: '#2C2C30', text: '#F7F6F2', textMuted: '#D4D4D8',
    accent: '#5FC4B6', onAccent: '#0B1F1C', line: '#3F3F46', border: '#909099',
    taken: '#8FD6A4', due: '#F0C56B', missed: '#FFABA3', focus: '#F7F6F2',
  },
  highContrast: {
    bg: '#000000', surface: '#000000', tint: '#000000', text: '#FFFFFF', textMuted: '#FFFFFF',
    accent: '#FFFFFF', onAccent: '#000000', line: '#FFFFFF', border: '#FFFFFF',
    taken: '#8CFF9A', due: '#FFD400', missed: '#FFB8B0', focus: '#FFD400',
  },
} as const;

export type Palette = { [K in keyof (typeof palettes)['light']]: string };

export const fontSizes = { body: 18, large: 22, title: 28, display: 40, time: 56 } as const;
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32, 7: 48 } as const;
export const radius = 8;
export const touch = { min: 48, action: 52, main: 60 } as const;
// Font family names to register with the font loader.
export const fonts = {
  regular: 'AtkinsonHyperlegible_400Regular',
  bold: 'AtkinsonHyperlegible_700Bold',
} as const;
// Apply to every medicine time and dose: <Text style={{ fontVariant: [...tabularNums] }}>
export const tabularNums = ['tabular-nums'] as const;

export function getTheme(
  mode: 'light' | 'dark' | 'system',
  highContrast: boolean,
  textScale: number,
  systemScheme: 'light' | 'dark',
) {
  const scheme = mode === 'system' ? systemScheme : mode;
  const colors: Palette = palettes[highContrast ? 'highContrast' : scheme];
  const scale = Math.min(2, Math.max(1, textScale));
  const text = Object.fromEntries(
    Object.entries(fontSizes).map(([k, v]) => [k, Math.round(v * scale)]),
  ) as Record<keyof typeof fontSizes, number>;
  return { colors, text, space, radius, touch, fonts };
}
