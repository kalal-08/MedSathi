import { useState, type FormEvent } from 'react';
import { api } from '../api';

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

const NOTHING_SAVED = 'Nothing is saved until you say yes.';
const reminders = (n: number) => `${n} ${n === 1 ? 'reminder' : 'reminders'}`;

function stepTitle(step: Step) {
  if (step.type === 'warning') return `Warning: ${step.payload.drugs?.join(' and ') ?? 'your medicines'}`;
  if (step.type === 'info') return 'Please note';
  return `Reminders for ${[...new Set(step.payload.slots?.map((s) => s.medication_name))].join(', ')}`;
}

export function Assistant() {
  const [goal, setGoal] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  // Step ids the user has left out.
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'planning' | 'saving' | 'cancelling'>('');
  const [outcome, setOutcome] = useState('');
  const [error, setError] = useState('');

  const executable = proposal?.steps.filter((s) => s.executable) ?? [];
  const chosen = executable.filter((s) => !leftOut.includes(s.id));
  const awaitingAnswer = proposal !== null && !outcome && executable.length > 0;
  const count = chosen.reduce((sum, s) => sum + (s.payload.slots?.length ?? 0), 0);

  async function run(state: 'planning' | 'saving' | 'cancelling', work: () => Promise<void>) {
    setBusy(state);
    setError('');
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy('');
  }

  function makePlan(event: FormEvent) {
    event.preventDefault();
    if (!goal.trim()) return setError('Type what you need first.');
    setProposal(null);
    setOutcome('');
    setLeftOut([]);
    run('planning', async () => setProposal(await api<Proposal>('/agent/plan', 'POST', { goal: goal.trim() })));
  }

  const approve = () => run('saving', async () => {
    const result = await api<Result>(`/agent/proposals/${proposal!.id}/approve`, 'POST', {
      step_ids: chosen.map((s) => s.id),
    });
    const created = result.results.reduce((sum, r) => sum + r.created, 0);
    setOutcome(
      result.status === 'failed'
        ? 'Nothing was saved. Please make a new plan.'
        : created === 0
          ? 'Those times were already set. Nothing new was added.'
          : `Saved ${reminders(created)}. See your Medicines and Today.`,
    );
  });

  const cancel = () => run('cancelling', async () => {
    await api(`/agent/proposals/${proposal!.id}/reject`, 'POST');
    setOutcome('Plan cancelled. Nothing was saved.');
  });

  function startOver() {
    setProposal(null);
    setGoal('');
    setOutcome('');
    setError('');
  }

  return (
    <>
      <h1>Assistant</h1>
      <p>It can set up reminder times for your medicines. It does not give medical advice. {NOTHING_SAVED}</p>

      {!proposal && (
        <form onSubmit={makePlan}>
          <label>
            What do you need?
            <textarea
              rows={4}
              maxLength={500}
              value={goal}
              readOnly={busy !== ''}
              placeholder="Set up reminders for my blood pressure and diabetes medicines"
              onChange={(e) => setGoal(e.target.value)}
            />
          </label>
          <button className="button-primary" disabled={busy !== ''}>Make a plan</button>
        </form>
      )}

      <p role="status" className={busy === 'planning' ? 'notice' : undefined}>
        {busy === 'planning' ? 'Making your plan. This can take up to a minute.' : ''}
      </p>
      {error && <p className="notice" role="alert">{error}</p>}

      {proposal && (
        <>
          <p className="muted">You asked: {goal}</p>
          <p>{proposal.summary}</p>
          <ol className="steps">
            {proposal.steps.map((step) => (
              <li key={step.id} className={step.type === 'warning' ? 'warning' : undefined}>
                <h2>{stepTitle(step)}</h2>
                {step.payload.slots && (
                  <ul className="tabular">
                    {step.payload.slots.map((s) => (
                      <li key={`${s.medication_id} ${s.time_of_day}`}>
                        <strong>{s.time_of_day}</strong>, {s.medication_name}{s.with_food ? ', with food' : ''}
                      </li>
                    ))}
                  </ul>
                )}
                {step.payload.text && <p>{step.payload.text}</p>}
                <p><strong>Why:</strong> {step.why}</p>
                {step.source_url && (
                  <p>
                    <a href={step.source_url} target="_blank" rel="noreferrer" aria-label={`FDA label source for ${stepTitle(step)}`}>
                      FDA label source
                    </a>
                  </p>
                )}
                {step.executable && !outcome && executable.length > 1 && (
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label={`Include: ${stepTitle(step)}`}
                      checked={!leftOut.includes(step.id)}
                      disabled={busy !== ''}
                      onChange={(e) => setLeftOut((ids) => (e.target.checked ? ids.filter((id) => id !== step.id) : [...ids, step.id]))}
                    />
                    Include this step
                  </label>
                )}
              </li>
            ))}
          </ol>

          {awaitingAnswer && (
            <>
              <p><strong>{NOTHING_SAVED}</strong></p>
              <button className="button-primary" disabled={busy !== '' || !chosen.length} onClick={approve}>
                {busy === 'saving' ? 'Saving…' : `Yes, set ${reminders(count)}`}
              </button>
              <button className="button-secondary" disabled={busy !== ''} onClick={cancel}>
                {busy === 'cancelling' ? 'Cancelling…' : 'No, cancel this plan'}
              </button>
            </>
          )}
          <p role="status">{outcome && <strong>{outcome}</strong>}</p>
          {/* Also the way out of a plan that has expired or cannot be saved. */}
          {(!awaitingAnswer || error) && (
            <button className="button-secondary" disabled={busy !== ''} onClick={startOver}>Make a new request</button>
          )}
        </>
      )}
    </>
  );
}
