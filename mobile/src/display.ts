import * as SecureStore from 'expo-secure-store';
import { createContext, useContext } from 'react';
import type { getTheme } from './theme';

// The display and voice settings from the profile (docs/API.md §Auth & Profile).
export type Display = {
  theme: 'light' | 'dark' | 'system';
  high_contrast: boolean;
  text_scale: number;
  voice_mode: boolean;
};

export const defaultDisplay: Display = { theme: 'system', high_contrast: false, text_scale: 1, voice_mode: false };

export const pickDisplay = ({ theme, high_contrast, text_scale, voice_mode }: Display): Display =>
  ({ theme, high_contrast, text_scale: Number(text_scale), voice_mode });

// Kept on the phone so the lock screen and offline starts already look right.
const KEY = 'medsathi.display';
export const saveDisplay = (display: Display) => SecureStore.setItemAsync(KEY, JSON.stringify(display));
export const clearDisplay = () => SecureStore.deleteItemAsync(KEY);
export async function loadDisplay(): Promise<Display> {
  try {
    const stored = await SecureStore.getItemAsync(KEY);
    return stored ? { ...defaultDisplay, ...JSON.parse(stored) } : defaultDisplay;
  } catch {
    return defaultDisplay;
  }
}

export const ThemeContext = createContext<ReturnType<typeof getTheme> | null>(null);
export const useTheme = () => useContext(ThemeContext)!;
