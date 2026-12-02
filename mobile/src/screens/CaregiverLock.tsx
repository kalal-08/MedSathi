import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { canLock, unlock } from '../auth';
import { useTheme } from '../display';
import { Button, Heading, Words } from '../ui';

export function LockScreen({ title, onUnlock, onSignOut }: {
  title: string; onUnlock: () => void; onSignOut: () => void;
}) {
  const { colors, space } = useTheme();
  const [failed, setFailed] = useState(false);
  const asking = useRef(false);

  const ask = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    setFailed(false);
    const ok = await unlock().catch(() => false);
    asking.current = false;
    if (ok) onUnlock();
    else setFailed(true);
  }, [onUnlock]);

  // Android can only show the prompt while the app is in front.
  useEffect(() => {
    if (AppState.currentState === 'active') ask();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') ask();
      listener.remove();
    });
    return () => listener.remove();
    // Ask once when the lock screen appears; after that the button asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { justifyContent: 'center', padding: space[4], gap: space[4], backgroundColor: colors.bg }]}
    >
      <Heading>{title}</Heading>
      <Words accessibilityLiveRegion="polite">
        {failed ? 'Not unlocked. Try again.' : 'Use your fingerprint or your phone’s screen lock.'}
      </Words>
      <Button primary label="Unlock" onPress={ask} />
      <Button label="Sign out" onPress={onSignOut} />
    </View>
  );
}

/**
 * Someone else's health information, so this is stricter than the app lock: it asks before the first
 * view, even straight after signing in, and again after any trip away from the app.
 */
export function CaregiverLock({ children, onSignOut }: { children: ReactNode; onSignOut: () => void }) {
  const [locked, setLocked] = useState(true);
  // Stays true after the first unlock, so re-locking covers the page without reloading it.
  const [opened, setOpened] = useState(false);
  const open = useCallback(() => { setLocked(false); setOpened(true); }, []);
  // null while checking. A phone with no screen lock has nothing to unlock with.
  const [lockable, setLockable] = useState<boolean | null>(null);

  useEffect(() => {
    canLock().catch(() => true).then((can) => {
      setLockable(can);
      if (!can) open();
    });
  }, [open]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      // The PIN fallback can background the app too, but then it is already locked.
      if (state === 'background' && lockable) setLocked(true);
    });
    return () => listener.remove();
  }, [lockable]);

  if (lockable === null) return null;

  return (
    <View style={{ flex: 1 }}>
      {opened && (
        <View style={{ flex: 1 }} importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}>{children}</View>
      )}
      {locked && <LockScreen title="Caregiver view is locked" onUnlock={open} onSignOut={onSignOut} />}
    </View>
  );
}
