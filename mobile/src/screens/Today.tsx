import * as Speech from 'expo-speech';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Linking, RefreshControl, ScrollView, View } from 'react-native';
import { findDose, parseTodayCommand, takeable, tidy } from '../commands';
import { clockTime, dateString } from '../dates';
import { loadDay, pendingEvents, queueTaken, type Dose } from '../db';
import { useTheme } from '../display';
import { cancelReminder, prepareReminders } from '../notifications';
import { sync } from '../sync';
import { tabularNums } from '../theme';
import { Button, Heading, Words } from '../ui';
import { speak, stopSpeaking, useDictation } from '../voice';

const CHECK_EVERY_MS = 15_000;
const REFRESH_AFTER_MS = 60_000;
const OVERDUE_AFTER_MS = 30 * 60_000;

const medicineName = ({ medication }: Dose) => [medication.name, medication.strength].filter(Boolean).join(' ');
const amount = (dose: Dose) => `Take ${dose.dose_qty}${dose.with_food ? ', with food' : ''}`;
const isDue = (dose: Dose, now: number) => Date.parse(dose.scheduled_for) <= now;
const canTake = (dose: Dose) => dose.status === 'pending' || dose.status === 'missed';

/** Words, icon and colour for a dose. The words alone carry the meaning. */
function statusOf(dose: Dose, now: number) {
  if (dose.status === 'taken') {
    const at = dose.taken_at ? new Date(dose.taken_at) : null;
    const when = at ? ` at ${clockTime(`${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`)}` : '';
    return { words: `Taken${when}`, icon: '✓', tone: 'taken' as const };
  }
  if (dose.status === 'skipped') return { words: 'Skipped', icon: '', tone: 'textMuted' as const };
  if (dose.status === 'missed') return { words: 'Missed', icon: '!', tone: 'missed' as const };
  if (!isDue(dose, now)) return { words: 'Later today', icon: '', tone: 'textMuted' as const };
  const late = now - Date.parse(dose.scheduled_for) > OVERDUE_AFTER_MS;
  return { words: late ? 'Overdue, not marked as taken' : 'Due now', icon: '○', tone: 'due' as const };
}

const spokenDose = (dose: Dose, now: number) =>
  `${clockTime(dose.time)}, ${medicineName(dose)}. ${amount(dose)}. ${statusOf(dose, now).words}.`;

const COMMAND_HELP = 'You can say: what is next. Read my medicines. Or, I took my, and the medicine name.';

const inOrder = (doses: Dose[]) => [...doses].sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for));

/** The oldest dose that is due and not recorded, otherwise the next one coming. */
const nextDose = (doses: Dose[], now: number) => {
  const open = inOrder(doses).filter((d) => d.status === 'pending');
  return open.find((d) => isDue(d, now)) ?? open[0];
};

function nextLines(doses: Dose[], now: number): string[] {
  const next = nextDose(doses, now);
  if (!next) return [doses.length ? 'No more doses waiting today.' : 'No doses today.'];
  return [`${isDue(next, now) ? 'Due' : 'Next'}: ${spokenDose(next, now)}`];
}

function summary(doses: Dose[], now: number): string[] {
  const waiting = doses.filter((d) => d.status === 'pending').length;
  const missed = doses.filter((d) => d.status === 'missed').length;
  const counts = [
    waiting && `${waiting} ${waiting === 1 ? 'dose' : 'doses'} waiting`,
    missed && `${missed} missed`,
  ].filter(Boolean).join(', ');
  return [...(counts ? [`${counts}.`] : []), ...nextLines(doses, now)];
}

export function Today({ userId, visible, active, voiceOn }: {
  userId: string; visible: boolean; active: boolean; voiceOn: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const [doses, setDoses] = useState<Dose[] | null>(() => loadDay(userId, dateString()));
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(() => pendingEvents(userId).length);
  const [refreshing, setRefreshing] = useState(false);
  const [remindersOff, setRemindersOff] = useState(false);
  const syncedAt = useRef(0);
  const ready = useRef<Promise<unknown>>(Promise.resolve());

  const show = useCallback(() => {
    setDoses(loadDay(userId, dateString()));
    setWaiting(pendingEvents(userId).length);
    setNow(Date.now());
  }, [userId]);

  const refresh = useCallback(async () => {
    syncedAt.current = Date.now();
    await ready.current;
    try {
      await sync(userId);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    show();
  }, [userId, show]);

  // Only asks at startup: the question itself sends the app away and back, which would ask again.
  const checkPermission = useCallback(
    (ask: boolean) => prepareReminders(ask).then((allowed) => setRemindersOff(!allowed), () => setRemindersOff(true)),
    [],
  );

  useEffect(() => {
    ready.current = checkPermission(true);
  }, [checkPermission]);

  // Also covers coming back from the Medicines tab after a change there.
  useEffect(() => {
    if (visible) refresh();
  }, [visible, refresh]);

  useEffect(() => {
    // There is no network listener, so waiting doses are retried on every check.
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      show();
      if (pendingEvents(userId).length || Date.now() - syncedAt.current >= REFRESH_AFTER_MS) refresh();
    }, CHECK_EVERY_MS);
    const listener = AppState.addEventListener('change', async (state) => {
      if (state !== 'active') return;
      show();
      await checkPermission(false);
      refresh();
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [userId, show, refresh, checkPermission]);

  function say(words: string) {
    Speech.stop();
    Speech.speak(words);
  }

  // What was last said back, shown on screen too, and the dose waiting for "yes".
  const [reply, setReply] = useState('');
  const [asked, setAsked] = useState<string | null>(null);

  // Whoever speaks to the app is answered aloud, whatever the setting.
  function answer(...lines: string[]) {
    setReply(lines.join(' '));
    speak(lines);
  }

  // Read when the screen is asked for, not on every refresh. Never while hidden or locked.
  const unread = useRef(false);
  useEffect(() => {
    unread.current = active;
  }, [active]);
  useEffect(() => {
    if (!active || !voiceOn || !unread.current || doses === null) return;
    unread.current = false;
    // Queued, so the tab name that was just spoken is not cut off.
    for (const line of summary(doses, Date.now())) Speech.speak(line);
  }, [active, voiceOn, doses]);

  // Saved on the phone first, so it works without internet.
  function take(dose: Dose, spoken = false) {
    queueTaken(userId, dose.dose_event_id);
    show();
    setAsked(null);
    const words = `${medicineName(dose)} marked as taken.`;
    if (spoken) answer(words);
    else {
      setReply('');
      if (voiceOn) say(words);
      else AccessibilityInfo.announceForAccessibility(words);
    }
    cancelReminder(dose.dose_event_id).catch(() => {});
    refresh();
  }

  const takeLabel = (dose: Dose) => `Mark ${medicineName(dose)} at ${clockTime(dose.time)} as taken`;

  function command(heard: string) {
    // Read again: a dose may have been recorded since the screen was drawn.
    const today = loadDay(userId, dateString()) ?? [];
    const at = Date.now();
    const wanted = parseTodayCommand(heard);
    const waitingFor = asked;
    // Any other phrase drops the question, so a later "yes" cannot record it.
    setAsked(null);
    if (wanted?.kind === 'yes' || wanted?.kind === 'no') {
      if (!waitingFor) return answer(`There is nothing to confirm. ${COMMAND_HELP}`);
      if (wanted.kind === 'no') return answer('Not marked.');
      const dose = takeable(today, at).find((d) => d.dose_event_id === waitingFor);
      return dose ? take(dose, true) : answer('That dose is already recorded. Nothing was changed.');
    }
    if (wanted?.kind === 'next') return answer(...nextLines(today, at));
    if (wanted?.kind === 'list') {
      return today.length ? answer(...inOrder(today).map((d) => spokenDose(d, at))) : answer('No doses today.');
    }
    if (wanted?.kind === 'took') {
      const match = findDose(today, wanted.medicine, at);
      if ('dose' in match) {
        setAsked(match.dose.dose_event_id);
        return answer(
          `Mark ${medicineName(match.dose)}, set for ${clockTime(match.dose.time)}, as taken?`,
          'Press speak and say yes or no.',
        );
      }
      if (match.problem === 'which') {
        const names = [...new Set(takeable(today, at).map(medicineName))].join(', or ');
        return answer(`Which medicine? ${names}. Say, I took my, and the full name.`);
      }
      return answer(
        wanted.medicine === null
          ? 'No dose is waiting to be marked now. Nothing was changed.'
          : `I heard: ${heard}. I found no dose of ${tidy(wanted.medicine)} waiting now. Nothing was changed.`,
      );
    }
    answer(`I heard: ${heard}. Nothing was changed. ${COMMAND_HELP}`);
  }

  const names = [...new Set((doses ?? []).map((d) => d.medication.name))];
  const dictation = useDictation(command, (problem) => answer(problem), [
    ...names,
    ...names.map((name) => `I took my ${name}`),
  ]);

  // Speech is stopped by App (tab change and lock). Stopping it here would cut off the next screen.
  useEffect(() => {
    if (active) return;
    dictation.stop();
    setAsked(null);
    setReply('');
    // Only a change of visibility matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const askedDose = asked ? doses?.find((d) => d.dose_event_id === asked && canTake(d)) : undefined;

  const next = nextDose(doses ?? [], now);
  const others = doses?.filter((d) => d !== next) ?? [];
  const nums = { fontVariant: [...tabularNums] };

  return (
    <ScrollView
      contentContainerStyle={{ paddingVertical: space[5], gap: space[4] }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }}
        />
      }
    >
      <View style={{ paddingHorizontal: space[5] }}>
        <Heading size="display">Today</Heading>
        <Words style={{ color: colors.textMuted }}>
          {new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
        </Words>
      </View>

      <View style={{ paddingHorizontal: space[5], gap: space[3] }}>
        <Button
          label={dictation.listening ? 'Stop listening' : askedDose ? 'Say yes or no' : 'Speak a command'}
          onPress={() => {
            if (dictation.listening) return dictation.stop();
            setReply('');
            dictation.start();
          }}
        />
        {dictation.listening && <Words bold>Listening… {dictation.partial}</Words>}
        {reply !== '' && !dictation.listening && <Words bold>{reply}</Words>}
        {/* The same answer by touch, for when speech is not understood. */}
        {askedDose && (
          <>
            <Button primary label="Yes, mark as taken" spokenLabel={`Yes. ${takeLabel(askedDose)}`} onPress={() => take(askedDose)} />
            <Button label="No, do not mark it" onPress={() => { setAsked(null); setReply('Not marked.'); stopSpeaking(); }} />
          </>
        )}
      </View>

      {(error !== '' || waiting > 0 || remindersOff) && (
        <View accessibilityLiveRegion="polite" style={{ marginHorizontal: space[4], padding: space[4], gap: space[3], backgroundColor: colors.tint, borderRadius: radius }}>
          {waiting > 0 && (
            <Words bold>
              {waiting === 1 ? '1 dose is' : `${waiting} doses are`} saved on this phone and will upload when you are online.
            </Words>
          )}
          {error !== '' && <Words>{error}</Words>}
          {error !== '' && <Button label="Try again" onPress={refresh} />}
          {remindersOff && <Words bold>Reminders are off. Allow notifications to be reminded.</Words>}
          {remindersOff && <Button label="Open phone settings" onPress={() => Linking.openSettings()} />}
        </View>
      )}

      {doses === null && <Words style={{ paddingHorizontal: space[5] }}>{error ? 'No saved doses for today yet.' : 'Loading your doses…'}</Words>}
      {doses?.length === 0 && (
        <Words style={{ paddingHorizontal: space[5] }}>No doses today. Add medicines and times on the Medicines tab.</Words>
      )}
      {!!doses?.length && !next && <Words bold size="large" style={{ paddingHorizontal: space[5] }}>No more doses waiting today.</Words>}

      {next && (
        <View style={{ marginHorizontal: space[4], backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius }}>
          <View accessible style={{ padding: space[4], borderBottomWidth: 1, borderBottomColor: colors.line }}>
            <Words bold style={isDue(next, now) && { color: colors.due }}>
              {isDue(next, now) ? `${statusOf(next, now).words}, set for` : 'Next dose, due at'}
            </Words>
            <Words size="time" bold style={nums}>{clockTime(next.time)}</Words>
          </View>
          <View style={{ padding: space[4], gap: space[4] }}>
            <View accessible>
              <Words size="title" bold>{medicineName(next)}</Words>
              <Words size="large" style={nums}>{amount(next)}</Words>
            </View>
            <Button primary={!askedDose} label="Mark as taken" spokenLabel={takeLabel(next)} onPress={() => take(next)} />
            <Button label="Read this aloud" onPress={() => say(spokenDose(next, now))} />
          </View>
        </View>
      )}

      {others.length > 0 && (
        <View>
          <View style={{ paddingHorizontal: space[5], paddingBottom: space[2] }}>
            <Heading size="large">{next ? 'Rest of the day' : 'Your doses'}</Heading>
          </View>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.line }}>
            {others.map((dose) => {
              const status = statusOf(dose, now);
              const actionable = canTake(dose) && isDue(dose, now);
              return (
                <View
                  key={dose.dose_event_id}
                  style={{
                    paddingHorizontal: space[5], paddingVertical: space[3], gap: space[3],
                    borderBottomWidth: 1, borderBottomColor: colors.line,
                    backgroundColor: dose.status === 'missed' ? colors.tint : 'transparent',
                  }}
                >
                  {/* One TalkBack stop per row. The columns wrap when text is large. */}
                  <View
                    accessible
                    accessibilityLabel={spokenDose(dose, now)}
                    style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space[3] }}
                  >
                    <Words bold style={[{ minWidth: 96 }, nums]}>{clockTime(dose.time)}</Words>
                    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 180 }}>
                      <Words>{medicineName(dose)}</Words>
                      <Words style={nums}>{amount(dose)}</Words>
                      <Words bold={status.tone !== 'textMuted'} style={{ color: colors[status.tone] }}>
                        {status.icon ? `${status.icon} ` : ''}{status.words}
                      </Words>
                    </View>
                  </View>
                  {actionable && <Button label="Mark as taken" spokenLabel={takeLabel(dose)} onPress={() => take(dose)} />}
                </View>
              );
            })}
          </View>
        </View>
      )}
    </ScrollView>
  );
}
