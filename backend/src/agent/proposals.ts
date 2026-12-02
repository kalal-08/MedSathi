// Proposal store and state machine. Reminders are written only by approve().
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../errors.js';
import { ADVICE } from './conflicts.js';
import type { PlannedSlot, Run } from './tools.js';

export type Step = {
  id: string;
  type: 'create_schedules' | 'warning' | 'info';
  why: string;
  source_url?: string;
  payload: any;
  executable: boolean;
};

type Status = 'proposed' | 'approved' | 'rejected' | 'executed' | 'failed' | 'expired';
type Result = { status: 'executed' | 'failed'; results: { step_id: string; ok: boolean; created: number }[] };
type Row = { id: string; status: Status; goal: string; summary: string; expires_at: string; steps: Step[]; result: Result | null };

const COLUMNS = 'id,status,goal,summary,expires_at,steps,result';

const toApi = ({ result: _result, ...row }: Row) => ({ ...row, expires_at: new Date(row.expires_at).toISOString() });

export function buildSteps(run: Run, refused: boolean): Step[] {
  const steps: Omit<Step, 'id'>[] = [];
  if (!refused) {
    for (const reminder of run.reminders) {
      steps.push({ type: 'create_schedules', why: reminder.why, payload: { slots: reminder.slots }, executable: true });
    }
  }
  for (const { drugs, text, advice, source_url } of run.warnings.values()) {
    steps.push({
      type: 'warning',
      why: 'Found by checking FDA label information for your medicines.',
      source_url,
      payload: { drugs, text: `${text} ${advice}.`, advice },
      executable: false,
    });
  }
  if (run.unchecked.size) {
    steps.push({
      type: 'info',
      why: 'MedSathi uses US FDA labels, which do not cover every medicine.',
      payload: { text: `Interactions could not be checked for ${[...run.unchecked].join(', ')}. ${ADVICE}.` },
      executable: false,
    });
  }
  if (!run.warnings.size && run.medications.size > 1) {
    steps.push({
      type: 'info',
      why: 'The check is limited and can miss interactions.',
      payload: { text: `No interaction was flagged. This does not mean the medicines are safe together. ${ADVICE}.` },
      executable: false,
    });
  }
  // Reminder steps come first, so their ids are s1, s2, …
  return steps.map((step, i) => ({ id: `s${i + 1}`, ...step }));
}

export async function createProposal(
  db: SupabaseClient,
  userId: string,
  fields: { goal: string; summary: string; steps: Step[]; model: string },
) {
  const { data, error } = await db
    .from('agent_proposals')
    .insert({ patient_id: userId, ...fields })
    .select(COLUMNS)
    .single();
  if (error) throw new ApiError(502, 'Could not save the plan');
  return toApi(data as Row);
}

async function read(db: SupabaseClient, userId: string, id: string): Promise<Row> {
  const { data, error } = await db.from('agent_proposals').select(COLUMNS).eq('id', id).eq('patient_id', userId).maybeSingle();
  if (error) throw new ApiError(502, 'Could not load the plan');
  if (!data) throw new ApiError(404, 'Plan not found');
  return data as Row;
}

/** Moves a proposal on only if it is still in `from`. null means another request got there first. */
async function transition(
  db: SupabaseClient,
  userId: string,
  id: string,
  from: Status,
  changes: Record<string, unknown>,
  unexpiredAt?: string,
): Promise<Row | null> {
  let query = db.from('agent_proposals').update(changes).eq('id', id).eq('patient_id', userId).eq('status', from);
  if (unexpiredAt) query = query.gt('expires_at', unexpiredAt);
  const { data, error } = await query.select(COLUMNS).maybeSingle();
  if (error) throw new ApiError(502, 'Could not update the plan');
  return data as Row | null;
}

/** Reads a proposal, expiring it first if its time has passed. */
async function current(db: SupabaseClient, userId: string, id: string): Promise<Row> {
  const row = await read(db, userId, id);
  if (row.status !== 'proposed' || Date.parse(row.expires_at) > Date.now()) return row;
  return (await transition(db, userId, id, 'proposed', { status: 'expired' })) ?? read(db, userId, id);
}

export const getProposal = async (db: SupabaseClient, userId: string, id: string) => toApi(await current(db, userId, id));

const blocked: Record<Status, string> = {
  proposed: 'The plan changed, try again',
  approved: 'This plan is already being saved',
  rejected: 'This plan was cancelled',
  executed: 'This plan was already saved',
  failed: 'This plan could not be saved. Please make a new one.',
  expired: 'This plan has expired. Please make a new one.',
};

export async function rejectProposal(db: SupabaseClient, userId: string, id: string) {
  const row = await current(db, userId, id);
  if (row.status === 'rejected') return { status: 'rejected' as const };
  const now = new Date().toISOString();
  if (row.status === 'proposed' && (await transition(db, userId, id, 'proposed', { status: 'rejected', decided_at: now }, now))) {
    return { status: 'rejected' as const };
  }
  throw new ApiError(409, blocked[(await current(db, userId, id)).status]);
}

/** Inserts every new reminder in one statement, so a failure writes nothing. */
async function execute(db: SupabaseClient, userId: string, proposalId: string, steps: Step[]): Promise<Result> {
  const slots: PlannedSlot[] = steps.flatMap((s) => s.payload.slots);
  const ids = [...new Set(slots.map((s) => s.medication_id))];
  const [medications, schedules] = await Promise.all([
    db.from('medications').select('id').eq('patient_id', userId).eq('active', true).in('id', ids),
    db.from('schedules').select('medication_id,time_of_day,dose_qty').eq('patient_id', userId).in('medication_id', ids),
  ]);
  if (medications.error || schedules.error) throw new Error('Could not check the medicines');
  // A medicine was stopped after the plan was made.
  if (medications.data.length !== ids.length) throw new Error('A medicine in this plan is no longer active');

  const existing = new Set(schedules.data.map((s) => `${s.medication_id} ${s.time_of_day.slice(0, 5)}`));
  // The dose comes from the user's own records: reuse it if all their times agree, else 1.
  const doseFor = (medicationId: string) => {
    const doses = new Set(schedules.data.filter((s) => s.medication_id === medicationId).map((s) => Number(s.dose_qty)));
    return doses.size === 1 ? [...doses][0] : 1;
  };
  const isNew = (s: PlannedSlot) => !existing.has(`${s.medication_id} ${s.time_of_day}`);
  const rows = slots.filter(isNew).map((s) => ({
    patient_id: userId,
    medication_id: s.medication_id,
    time_of_day: s.time_of_day,
    with_food: s.with_food,
    dose_qty: doseFor(s.medication_id),
    source: 'agent',
    proposal_id: proposalId,
  }));
  if (rows.length) {
    const { error } = await db.from('schedules').insert(rows);
    if (error) throw new Error(error.message);
  }
  return {
    status: 'executed',
    results: steps.map((s) => ({ step_id: s.id, ok: true, created: (s.payload.slots as PlannedSlot[]).filter(isNew).length })),
  };
}

export async function approveProposal(db: SupabaseClient, userId: string, id: string, stepIds: string[]): Promise<Result> {
  const row = await current(db, userId, id);
  // A repeat approval returns what happened the first time.
  if (row.result) return row.result;
  if (row.status !== 'proposed') throw new ApiError(409, blocked[row.status]);

  const steps = row.steps.filter((s) => s.executable && stepIds.includes(s.id));
  if (steps.length !== stepIds.length) throw new ApiError(400, 'step_ids must be steps of this plan that can be approved');

  const now = new Date().toISOString();
  if (!(await transition(db, userId, id, 'proposed', { status: 'approved', decided_at: now }, now))) {
    const latest = await current(db, userId, id);
    if (latest.result) return latest.result;
    throw new ApiError(409, blocked[latest.status]);
  }

  let result: Result;
  try {
    result = await execute(db, userId, id, steps);
  } catch (err) {
    console.error(err);
    result = { status: 'failed', results: steps.map((s) => ({ step_id: s.id, ok: false, created: 0 })) };
  }
  await transition(db, userId, id, 'approved', {
    status: result.status,
    result,
    executed_at: result.status === 'executed' ? new Date().toISOString() : null,
  });
  return result;
}
