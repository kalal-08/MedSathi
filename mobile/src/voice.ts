// Speech in and out for the voice flow (docs/AGENT.md §Voice flow).
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useEffect, useRef, useState } from 'react';

/** Reads lines in order. One call per line keeps each under the phone's length limit for speech. */
export function speak(lines: string[]) {
  Speech.stop();
  for (const line of lines) Speech.speak(line);
}

export const stopSpeaking = () => { Speech.stop(); };

const APPROVE = ['approve', 'approved', 'approve it', 'approve plan', 'approve the plan', 'yes approve'];
const CANCEL = ['cancel', 'cancel it', 'cancel plan', 'cancel the plan'];

/** The whole phrase must match, so "do not approve" never approves. */
export function parseCommand(heard: string): 'approve' | 'cancel' | null {
  const phrase = heard.toLowerCase().replace(/[^a-z ]/g, ' ').trim().replace(/ +/g, ' ');
  if (APPROVE.includes(phrase)) return 'approve';
  return CANCEL.includes(phrase) ? 'cancel' : null;
}

const PROBLEMS: Record<string, string> = {
  'no-speech': 'I did not hear anything. Try again.',
  'speech-timeout': 'I did not hear anything. Try again.',
  network: 'Voice needs an internet connection. Try again, or type instead.',
  'not-allowed': 'Allow the microphone in phone settings, or type instead.',
};
const PROBLEM = 'Voice did not work. Try again, or type instead.';

/** Tap to talk: listens for one phrase. The app never listens unless the user asks it to. */
export function useDictation(
  onHeard: (words: string) => void,
  onProblem: (message: string) => void,
  // Words to expect, such as medicine names. Android 13 and later use them; older phones ignore them.
  expected: string[] = [],
) {
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState('');
  // False once the user stops, so a late result is ignored.
  const wanted = useRef(false);

  useSpeechRecognitionEvent('result', (event) => {
    if (!wanted.current) return;
    const words = event.results[0]?.transcript.trim() ?? '';
    if (!event.isFinal) return setPartial(words);
    wanted.current = false;
    setPartial('');
    if (words) onHeard(words);
    else onProblem(PROBLEMS['no-speech']);
  });
  useSpeechRecognitionEvent('error', (event) => {
    if (!wanted.current) return;
    wanted.current = false;
    onProblem(PROBLEMS[event.error] ?? PROBLEM);
  });
  useSpeechRecognitionEvent('end', () => {
    setListening(false);
    setPartial('');
  });

  function stop() {
    if (!wanted.current) return;
    wanted.current = false;
    setListening(false);
    setPartial('');
    ExpoSpeechRecognitionModule.abort();
  }

  async function start() {
    // Otherwise the microphone hears the app's own voice.
    stopSpeaking();
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) return onProblem(PROBLEMS['not-allowed']);
      wanted.current = true;
      setListening(true);
      ExpoSpeechRecognitionModule.start({
        lang: 'en-IN', interimResults: true, continuous: false, contextualStrings: expected,
      });
    } catch {
      wanted.current = false;
      setListening(false);
      onProblem(PROBLEM);
    }
  }

  useEffect(() => () => { if (wanted.current) ExpoSpeechRecognitionModule.abort(); }, []);

  return { listening, partial, start, stop };
}
