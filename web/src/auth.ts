import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
);

export type User = { id: string; email: string };
export type DisplaySettings = { theme: 'light' | 'dark' | 'system'; high_contrast: boolean; text_scale: number };
type NativeAuth = { type: 'medsathi:auth'; token: string; user: User; display: DisplaySettings };

// Set by react-native-webview. Inside the app, the native shell owns sign-in; this page never
// signs in or refreshes tokens itself, so the two cannot invalidate each other's session.
const shell = (window as { ReactNativeWebView?: { postMessage(message: string): void } }).ReactNativeWebView;
export const inApp = shell !== undefined;

let nativeToken: string | null = null;

export async function getToken(): Promise<string | null> {
  if (inApp) return nativeToken;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

// The API refused the token: ask the app for a new one.
export function tokenRejected() {
  shell?.postMessage(JSON.stringify({ type: 'medsathi:expired' }));
}

// Listens for the app's sign-in message and tells the app this page is ready for it.
export function listenToApp(onAuth: (user: User, display: DisplaySettings) => void): () => void {
  function receive(event: Event) {
    const { data, origin } = event as MessageEvent;
    // The app's own messages carry no origin; anything posted by another web page does.
    if (origin || typeof data !== 'string') return;
    let message: NativeAuth;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message?.type !== 'medsathi:auth' || typeof message.token !== 'string') return;
    nativeToken = message.token;
    onAuth(message.user, message.display);
  }
  // Android dispatches the app's messages on document, iOS on window.
  document.addEventListener('message', receive);
  window.addEventListener('message', receive);
  shell?.postMessage(JSON.stringify({ type: 'medsathi:ready' }));
  return () => {
    document.removeEventListener('message', receive);
    window.removeEventListener('message', receive);
  };
}
