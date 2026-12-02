import * as Speech from 'expo-speech';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Linking, ScrollView, View } from 'react-native';
import { api } from '../api';
import type { Display } from '../display';
import { useTheme } from '../display';
import type { PushState } from '../push';
import { Button, Choices, Heading, Words } from '../ui';

const ON_OFF: [boolean, string][] = [[false, 'Off'], [true, 'On']];

/** The patient's consent to phone alerts. Not a display setting, so it is only changed online. */
function TellCaregiver({ voiceOn }: { voiceOn: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);

  useEffect(() => {
    setError('');
    api<{ notify_caregiver_on_missed: boolean }>('/me').then(
      (profile) => setOn(profile.notify_caregiver_on_missed),
      (err: Error) => setError(err.message),
    );
  }, [tries]);

  function change(next: boolean) {
    if (next === on) return;
    const before = on;
    setOn(next);
    setError('');
    const words = `Caregiver alerts ${next ? 'on' : 'off'}`;
    if (voiceOn) {
      Speech.stop();
      Speech.speak(words);
    }
    api('/me', 'PATCH', { notify_caregiver_on_missed: next }).catch((err: Error) => {
      setOn(before);
      const message = `Not saved. ${err.message}`;
      setError(message);
      AccessibilityInfo.announceForAccessibility(message);
    });
  }

  return (
    <View>
      {on !== null && <Choices title="Alert my caregiver" options={ON_OFF} value={on} onChange={change} />}
      <Words>
        When on, your linked caregiver gets a phone alert if you miss a dose or run low on a medicine. A caregiver you
        gave a code to can see your medicines and doses even when this is off.
      </Words>
      {error !== '' && <Words bold accessibilityLiveRegion="polite">{error}</Words>}
      {on === null && error !== '' && <Button label="Try again" onPress={() => setTries((n) => n + 1)} />}
    </View>
  );
}

const PUSH_WORDS: Record<PushState, string> = {
  on: 'Alerts on this phone are on. They arrive if the person you care for has turned them on.',
  'not-allowed': 'Alerts on this phone are off. Allow notifications in phone settings.',
  unavailable: 'Alerts could not be set up on this phone. The dashboard still shows them.',
};

export function Settings({ display, onChange, error, email, onSignOut, caregiver, pushState }: {
  display: Display;
  onChange: (change: Partial<Display>, spoken: string) => void;
  error: string;
  email: string;
  onSignOut: () => void;
  caregiver: boolean;
  pushState: PushState | null;
}) {
  const { space } = useTheme();
  return (
    <ScrollView contentContainerStyle={{ padding: space[4], gap: space[3] }}>
      <Heading>Settings</Heading>
      {error !== '' && <Words bold accessibilityRole="alert" accessibilityLiveRegion="assertive">{error}</Words>}
      <Choices
        title="Colours"
        options={[['system', 'Same as phone'], ['light', 'Light'], ['dark', 'Dark']]}
        value={display.theme}
        onChange={(theme) => onChange({ theme }, `Colours: ${theme === 'system' ? 'same as phone' : theme}`)}
      />
      <Choices
        title="High contrast"
        options={ON_OFF}
        value={display.high_contrast}
        onChange={(on) => onChange({ high_contrast: on }, `High contrast ${on ? 'on' : 'off'}`)}
      />
      <Choices
        title="Text size"
        options={[[1, 'Normal'], [1.25, 'Large'], [1.5, 'Larger'], [2, 'Largest']]}
        value={display.text_scale}
        onChange={(text_scale) => onChange({ text_scale }, 'Text size changed')}
      />
      <Choices
        title="Spoken feedback"
        options={ON_OFF}
        value={display.voice_mode}
        onChange={(on) => onChange({ voice_mode: on }, `Spoken feedback ${on ? 'on' : 'off'}`)}
      />
      <Words>When on, MedSathi says the screen name and your setting changes aloud.</Words>
      {!caregiver && <TellCaregiver voiceOn={display.voice_mode} />}
      {caregiver && pushState && <Words bold={pushState !== 'on'}>{PUSH_WORDS[pushState]}</Words>}
      {caregiver && pushState === 'not-allowed' && <Button label="Open phone settings" onPress={() => Linking.openSettings()} />}
      <Words style={{ marginTop: space[5] }}>Signed in as {email}.</Words>
      <Button label="Sign out" onPress={onSignOut} />
    </ScrollView>
  );
}
