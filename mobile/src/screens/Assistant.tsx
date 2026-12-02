import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, TextInput, View } from 'react-native';
import { api } from '../api';
import { clockTime } from '../dates';
import { useTheme } from '../display';
import { Button, Heading, Words } from '../ui';
import { parseCommand, speak, stopSpeaking, useDictation } from '../voice';

// The server's own limit, plus the time a sleeping server takes to wake.
const PLAN_TIMEOUT_MS = 120_000;
const NOTHING_SAVED = 'Nothing is saved until you say yes.';
const CHOICES = 'Say approve to set the reminders, or say cancel. You can also use the buttons.';

// docs/AGENT.md §Proposal shape.
type Slot = { medication_id: string; medication_name: string; time_of_day: string; with_food: boolean };
type Step = {
  id: string;
  type: 'create_schedules' | 'warning' | 'info';
  why: string;
  source_url?: string;
  payload: { slots?: Slot[]; text?: string; drugs?: string[] };
  executable: boolean;
};
type Proposal = { id: string; summary: string; steps: Step[] };
type Result = { status: 'executed' | 'failed'; results: { created: number }[] };

const reminders = (n: number) => `${n} ${n === 1 ? 'reminder' : 'reminders'}`;
const slotWords = (slot: Slot) =>
  `${clockTime(slot.time_of_day)}, ${slot.medication_name}${slot.with_food ? ', with food' : ''}`;
const slotCount = (steps: Step[]) => steps.reduce((sum, s) => sum + (s.payload.slots?.length ?? 0), 0);

function stepTitle(step: Step) {
  if (step.type === 'warning') return `Warning: ${step.payload.drugs?.join(' and ') ?? 'your medicines'}`;
  if (step.type === 'info') return 'Please note';
  return `Reminders for ${[...new Set(step.payload.slots?.map((s) => s.medication_name))].join(', ')}`;
}

function readout(proposal: Proposal): string[] {
  const lines = [proposal.summary];
  proposal.steps.forEach((step, i) => {
    lines.push(`Step ${i + 1}. ${stepTitle(step)}.`);
    if (step.payload.slots) lines.push(`${step.payload.slots.map(slotWords).join('. ')}.`);
    if (step.payload.text) lines.push(step.payload.text);
    lines.push(`Why: ${step.why}`);
    if (step.source_url) lines.push('The source is the FDA label.');
  });
  lines.push(
    proposal.steps.some((s) => s.executable)
      ? `${NOTHING_SAVED} ${CHOICES}`
      : 'There are no reminders to save. You can make a new request.',
  );
  return lines;
}

export function Assistant({ active, voiceOn, onSaved, onOpenSource }: {
  active: boolean; voiceOn: boolean; onSaved: () => void; onOpenSource: (url: string) => void;
}) {
  const { colors, text, fonts, radius, space, touch } = useTheme();
  const [goal, setGoal] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  // Step ids the user has left out.
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'planning' | 'saving' | 'cancelling'>('');
  const [seconds, setSeconds] = useState(0);
  const [outcome, setOutcome] = useState('');
  const [error, setError] = useState('');
  // Read aloud when voice mode is on, or once the user has spoken to this screen.
  const talked = useRef(false);
  const working = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const unread = useRef<Proposal | null>(null);
  const aloud = () => voiceOn || talked.current;

  function tell(lines: string[]) {
    if (!activeRef.current) return;
    if (aloud()) speak(lines);
    else AccessibilityInfo.announceForAccessibility(lines[0]);
  }

  function fail(message: string) {
    setError(message);
    tell([message]);
  }

  const open = proposal !== null && !outcome;
  const executable = proposal?.steps.filter((s) => s.executable) ?? [];
  const chosen = executable.filter((s) => !leftOut.includes(s.id));
  const awaitingAnswer = open && executable.length > 0;

  async function makePlan(words: string) {
    const request = words.trim().slice(0, 500);
    if (working.current) return;
    if (!request) return fail('Say or type what you need first.');
    working.current = true;
    setGoal(request);
    setProposal(null);
    setOutcome('');
    setError('');
    setLeftOut([]);
    setBusy('planning');
    tell([`You asked: ${request}. I will make a plan. This can take up to a minute. ${NOTHING_SAVED}`]);
    try {
      const next = await api<Proposal>('/agent/plan', 'POST', { goal: request }, PLAN_TIMEOUT_MS);
      setProposal(next);
      if (!activeRef.current) unread.current = next;
      else if (aloud()) speak(readout(next));
      else AccessibilityInfo.announceForAccessibility('Your plan is ready.');
    } catch (err) {
      fail((err as Error).message);
    }
    working.current = false;
    setBusy('');
  }

  async function approve() {
    if (!proposal || working.current) return;
    if (!chosen.length) return fail('Choose at least one step, or cancel the plan.');
    working.current = true;
    setError('');
    setBusy('saving');
    tell([`Saving ${reminders(slotCount(chosen))}.`]);
    try {
      // Safe to repeat: the server returns the first result again.
      const result = await api<Result>(`/agent/proposals/${proposal.id}/approve`, 'POST', {
        step_ids: chosen.map((s) => s.id),
      });
      const created = result.results.reduce((sum, r) => sum + r.created, 0);
      const message = result.status === 'failed'
        ? 'Nothing was saved. Please make a new plan.'
        : created === 0
          ? 'Those times were already set. Nothing new was added.'
          : `Saved ${reminders(created)}. See the Today tab.`;
      setOutcome(message);
      tell([message]);
      if (result.status === 'executed') onSaved();
    } catch (err) {
      fail((err as Error).message);
    }
    working.current = false;
    setBusy('');
  }

  async function cancel() {
    if (!proposal || working.current) return;
    working.current = true;
    setError('');
    setBusy('cancelling');
    tell(['Cancelling the plan.']);
    try {
      await api(`/agent/proposals/${proposal.id}/reject`, 'POST');
      setOutcome('Plan cancelled. Nothing was saved.');
      tell(['Plan cancelled. Nothing was saved.']);
    } catch (err) {
      fail((err as Error).message);
    }
    working.current = false;
    setBusy('');
  }

  function startOver() {
    stopSpeaking();
    setProposal(null);
    setGoal('');
    setOutcome('');
    setError('');
  }

  const dictation = useDictation(
    (words) => {
      talked.current = true;
      setError('');
      // While a plan waits for an answer, speech can only approve or cancel it.
      if (!awaitingAnswer) return void makePlan(words);
      const command = parseCommand(words);
      if (command === 'approve') approve();
      else if (command === 'cancel') cancel();
      else fail(`I heard: ${words}. ${CHOICES}`);
    },
    fail,
  );

  useEffect(() => {
    if (!active) {
      // Speech is stopped by App (tab change and lock). Stopping it here would cut off the next screen.
      dictation.stop();
    } else if (unread.current) {
      // The plan arrived while this screen was hidden or locked.
      if (aloud()) speak(readout(unread.current));
      unread.current = null;
    }
    // Only a change of visibility matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (busy !== 'planning') return;
    setSeconds(0);
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const micLabel = dictation.listening ? 'Stop listening' : awaitingAnswer ? 'Say approve or cancel' : 'Speak your request';
  const panel = { marginHorizontal: space[4], padding: space[4], gap: space[3], backgroundColor: colors.tint, borderRadius: radius };
  const side = { paddingHorizontal: space[5], gap: space[3] };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: space[5], gap: space[4] }}>
      <View style={side}>
        <Heading size="display">Assistant</Heading>
        <Words>
          It can set up reminder times for your medicines. It does not give medical advice. {NOTHING_SAVED}
        </Words>
      </View>

      {!proposal && (
        <View style={side}>
          <Button primary label={micLabel} disabled={busy !== ''} onPress={dictation.listening ? dictation.stop : dictation.start} />
          <View style={{ gap: space[1] }}>
            <Words bold>Or type your request</Words>
            <TextInput
              accessibilityLabel="Type your request"
              value={goal}
              onChangeText={setGoal}
              editable={busy === ''}
              multiline
              maxLength={500}
              placeholder="Set up reminders for my blood pressure and diabetes medicines"
              placeholderTextColor={colors.textMuted}
              style={{
                minHeight: touch.main * 2, textAlignVertical: 'top', padding: space[3],
                borderWidth: 1, borderColor: colors.border, borderRadius: radius,
                backgroundColor: colors.surface, color: colors.text, fontFamily: fonts.regular, fontSize: text.body,
              }}
            />
          </View>
          <Button label="Make a plan" disabled={busy !== '' || dictation.listening} onPress={() => makePlan(goal)} />
        </View>
      )}

      {dictation.listening && (
        <View style={panel}>
          <Words bold>Listening…</Words>
          {dictation.partial !== '' && <Words>{dictation.partial}</Words>}
        </View>
      )}

      {busy === 'planning' && (
        <View style={panel}>
          <Words bold accessibilityLiveRegion="polite">Making your plan. This can take up to a minute.</Words>
          <Words style={{ fontVariant: ['tabular-nums'] }}>{seconds} seconds so far</Words>
          <Words>You asked: {goal}</Words>
        </View>
      )}

      {error !== '' && (
        <View style={panel}>
          <Words bold accessibilityRole="alert" accessibilityLiveRegion="assertive">{error}</Words>
        </View>
      )}

      {proposal && (
        <>
          <View style={side}>
            <Words style={{ color: colors.textMuted }}>You asked: {goal}</Words>
            <Words size="large">{proposal.summary}</Words>
            <Button label="Read the plan aloud" onPress={() => speak(readout(proposal))} />
            <Button label="Stop reading" onPress={stopSpeaking} />
          </View>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.line }}>
            {proposal.steps.map((step, i) => {
              const included = !leftOut.includes(step.id);
              return (
                <View
                  key={step.id}
                  style={{
                    paddingHorizontal: space[5], paddingVertical: space[4], gap: space[3],
                    borderBottomWidth: 1, borderBottomColor: colors.line,
                    backgroundColor: step.type === 'warning' ? colors.tint : 'transparent',
                  }}
                >
                  <Heading size="large">{`${i + 1}. ${stepTitle(step)}`}</Heading>
                  {step.payload.slots?.map((slot) => (
                    <Words key={`${slot.medication_id} ${slot.time_of_day}`} bold style={{ fontVariant: ['tabular-nums'] }}>
                      {slotWords(slot)}
                    </Words>
                  ))}
                  {step.payload.text && <Words>{step.payload.text}</Words>}
                  <Words>Why: {step.why}</Words>
                  {step.source_url && (
                    <Button label="Open the FDA label source" onPress={() => onOpenSource(step.source_url!)} />
                  )}
                  {step.executable && open && executable.length > 1 && (
                    <Button
                      label={included ? 'Included. Tap to leave out' : 'Left out. Tap to include'}
                      spokenLabel={`${stepTitle(step)}: ${included ? 'included. Tap to leave out' : 'left out. Tap to include'}`}
                      disabled={busy !== ''}
                      onPress={() => setLeftOut((ids) => (included ? [...ids, step.id] : ids.filter((id) => id !== step.id)))}
                    />
                  )}
                </View>
              );
            })}
          </View>

          <View style={side}>
            {awaitingAnswer && (
              <>
                <Words bold>{NOTHING_SAVED}</Words>
                <Button
                  primary
                  label={busy === 'saving' ? 'Saving…' : `Yes, set ${reminders(slotCount(chosen))}`}
                  disabled={busy !== '' || !chosen.length}
                  onPress={approve}
                />
                <Button label={micLabel} disabled={busy !== ''} onPress={dictation.listening ? dictation.stop : dictation.start} />
                <Button label={busy === 'cancelling' ? 'Cancelling…' : 'No, cancel this plan'} disabled={busy !== ''} onPress={cancel} />
              </>
            )}
            {outcome !== '' && <Words bold size="large" accessibilityLiveRegion="polite">{outcome}</Words>}
            {/* Also the way out of a plan that has expired or cannot be saved. */}
            {(!awaitingAnswer || error !== '') && <Button label="Make a new request" disabled={busy !== ''} onPress={startOver} />}
          </View>
        </>
      )}
    </ScrollView>
  );
}
