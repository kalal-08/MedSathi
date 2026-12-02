import 'react-native-url-polyfill/auto';
import { createClient, type Session } from '@supabase/supabase-js';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';

const SESSION_KEY = 'medsathi.auth';

// The native app owns the session. The WebView only ever receives the short-lived access token.
export const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL!,
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  {
    auth: {
      storageKey: SESSION_KEY,
      storage: {
        getItem: (key) => SecureStore.getItemAsync(key),
        setItem: (key, value) => SecureStore.setItemAsync(key, value),
        removeItem: (key) => SecureStore.deleteItemAsync(key),
      },
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);

// getSession() cannot be used at startup: offline with an expired token it retries for a long time and
// then reports no session, although the sign-in is still saved. This reads the saved one directly.
export async function savedSession(): Promise<Session | null> {
  try {
    const session = JSON.parse((await SecureStore.getItemAsync(SESSION_KEY)) ?? 'null');
    return session?.refresh_token && session.user ? session : null;
  } catch {
    return null;
  }
}

// Timers do not run reliably in the background, so refresh only while the app is open.
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});

// A phone with no screen lock has nothing to unlock with.
export async function canLock(): Promise<boolean> {
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  return level !== LocalAuthentication.SecurityLevel.NONE;
}

// Fingerprint or face first; Android offers the phone's PIN or pattern as the fallback.
export async function unlock(): Promise<boolean> {
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Unlock MedSathi',
    cancelLabel: 'Cancel',
  });
  return result.success;
}
