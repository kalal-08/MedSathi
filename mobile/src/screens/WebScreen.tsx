import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { supabase } from '../auth';
import { useTheme } from '../display';
import { Button, Words } from '../ui';

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL!;
const WEB_ORIGIN = new URL(WEB_URL).origin;

// The token must only ever reach our own pages.
function isOurs(url: string): boolean {
  try {
    return new URL(url).origin === WEB_ORIGIN;
  } catch {
    return false;
  }
}

export type WebAuth = {
  token: string;
  user: { id: string; email: string };
  display: { theme: 'light' | 'dark'; high_contrast: boolean; text_scale: number };
};

/** `what` names the page in the loading and error messages, e.g. "your medicines". */
export function WebScreen({ auth, what }: { auth: WebAuth; what: string }) {
  const { colors, space } = useTheme();
  const web = useRef<WebView<object>>(null);
  const ready = useRef(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const message = JSON.stringify({ type: 'medsathi:auth', ...auth });

  const send = useCallback(() => {
    if (ready.current) web.current?.postMessage(message);
  }, [message]);

  // Runs again whenever the token is refreshed or a display setting changes.
  useEffect(send, [send]);

  function receive(event: WebViewMessageEvent) {
    if (!isOurs(event.nativeEvent.url)) return;
    let type: unknown;
    try {
      type = JSON.parse(event.nativeEvent.data).type;
    } catch {
      return;
    }
    if (type === 'medsathi:ready') {
      ready.current = true;
      send();
    } else if (type === 'medsathi:expired') {
      // A new token reaches the page through the effect above.
      supabase.auth.refreshSession();
    }
  }

  if (failed) {
    return (
      <View style={{ flex: 1, padding: space[4], gap: space[4] }}>
        <Words bold accessibilityRole="alert">
          Cannot open {what}. Check your internet connection and try again.
        </Words>
        <Button primary label="Try again" onPress={() => { setFailed(false); setAttempt((n) => n + 1); }} />
      </View>
    );
  }

  return (
    // The library's default type argument turns its props into `never`, hence <object>.
    <WebView<object>
      key={attempt}
      ref={web}
      source={{ uri: WEB_URL }}
      style={{ flex: 1, backgroundColor: colors.bg }}
      onMessage={receive}
      onLoadStart={() => { ready.current = false; }}
      onError={() => setFailed(true)}
      onHttpError={(e) => { if (e.nativeEvent.url.startsWith(WEB_URL)) setFailed(true); }}
      originWhitelist={[WEB_ORIGIN]}
      onShouldStartLoadWithRequest={(request) => isOurs(request.url)}
      setSupportMultipleWindows={false}
      startInLoadingState
      renderLoading={() => (
        <View style={[StyleSheet.absoluteFill, { justifyContent: 'center', backgroundColor: colors.bg }]}>
          <ActivityIndicator accessibilityLabel={`Loading ${what}`} size="large" color={colors.accent} />
        </View>
      )}
    />
  );
}
