// The four agent tools. None of them writes to the database, and none has a dose field.
import type Anthropic from '@anthropic-ai/sdk';
import { flagConflicts, type Warning } from './conflicts.js';
import { lookupDrug } from './openfda.js';

export type AgentMedication = {
  id: string;
  name: string;
  generic_name: string | null;
  strength: string | null;
  form: string | null;
  instructions: string | null;
  times: string[];
};

export type Slot = { medication_id: string; time_of_day: string; with_food: boolean; why: string };
export type PlannedSlot = { medication_id: string; medication_name: string; time_of_day: string; with_food: boolean };

/** What the tools collect during one run. The proposal is built from this, not from model prose. */
export type Run = {
  medications: Map<string, AgentMedication>;
  reminders: { step_id: string; why: string; slots: PlannedSlot[] }[];
  warnings: Map<string, Warning>;
  unchecked: Set<string>;
};

export const newRun = (medications: AgentMedication[]): Run => ({
  medications: new Map(medications.map((m) => [m.id, m])),
  reminders: [],
  warnings: new Map(),
  unchecked: new Set(),
});

const text = { type: 'string' };
const list = (items: object) => ({ type: 'array', items });
const object = (properties: Record<string, object>) => ({
  type: 'object' as const,
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const tool = (name: string, description: string, properties: Record<string, object>) => ({
  name,
  description,
  strict: true,
  input_schema: object(properties),
});

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  tool('lookup_drug', 'Look up the US FDA label for a medicine by generic or brand name.', { name: text }),
  tool(
    'build_schedule',
    'Turn stated frequencies into times of day. Only call it with frequencies the user or the medicine instructions state. Times are HH:MM, 24-hour. meal_times may be empty.',
    {
      medications: list(object({
        medication_id: text,
        frequency: { type: 'string', enum: ['once', 'twice', 'thrice', 'bedtime'] },
        with_food: { type: 'boolean' },
      })),
      wake_time: text,
      sleep_time: text,
      meal_times: list(text),
    },
  ),
  tool(
    'flag_conflicts',
    'Check pairs of medicines against FDA label interaction text. Use generic names where known.',
    { medication_names: list(text) },
  ),
  tool(
    'set_reminders',
    'Propose reminders for the user to approve. Nothing is saved. Call it once per medicine. "why" is one short plain sentence explaining that time.',
    { slots: list(object({ medication_id: text, time_of_day: text, with_food: { type: 'boolean' }, why: text })) },
  ),
];

export const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = (total: number) => {
  const m = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

type Frequency = 'once' | 'twice' | 'thrice' | 'bedtime';
type ScheduleInput = {
  medications: { medication_id: string; frequency: Frequency; with_food: boolean }[];
  wake_time: string;
  sleep_time: string;
  meal_times: string[];
};

/** Deterministic: the same input always gives the same times. */
export function buildSchedule({ medications, wake_time, sleep_time, meal_times }: ScheduleInput): Slot[] {
  if (![wake_time, sleep_time, ...meal_times].every(isTime)) throw new Error('Times must be HH:MM');
  const wake = minutes(wake_time);
  // A bedtime after midnight belongs to the same day as the wake time.
  const after = (time: string) => (minutes(time) <= wake ? minutes(time) + 1440 : minutes(time));
  const sleep = after(sleep_time);
  const lastDefault = sleep - 120;
  const given = [...new Set(meal_times)].map(after).sort((a, b) => a - b);
  const meals = given.length >= 3 ? given : [wake + 60, Math.round((wake + lastDefault) / 2 / 30) * 30, lastDefault];
  const breakfast = given[0] ?? meals[0];
  const dinner = given.length >= 2 ? given[given.length - 1] : meals[2];

  return medications.flatMap(({ medication_id, frequency, with_food }) => {
    const slot = (at: number, why: string): Slot => ({ medication_id, time_of_day: clock(at), with_food, why });
    if (frequency === 'bedtime') return [slot(sleep - 30, 'Half an hour before your sleep time.')];
    if (with_food) {
      const times = frequency === 'once' ? [breakfast]
        : frequency === 'twice' ? [breakfast, dinner]
        : [breakfast, meals[Math.floor(meals.length / 2)], dinner];
      return times.map((at) => slot(at, 'At a meal time, because this medicine is taken with food.'));
    }
    const first = wake + 60;
    const last = sleep - 60;
    if (frequency === 'once') return [slot(first, 'Once a day, an hour after you wake up.')];
    const times = frequency === 'twice' ? [first, last] : [first, Math.round((first + last) / 2), last];
    return times.map((at) => slot(at, 'Spread across the time you are awake.'));
  });
}

function ownMedication(run: Run, id: string): AgentMedication {
  const medication = run.medications.get(id);
  if (!medication) throw new Error(`Unknown medication_id ${id}. Use only the ids in the medicine list.`);
  return medication;
}

function setReminders(run: Run, slots: Slot[]) {
  if (!slots.length) throw new Error('slots is empty');
  const taken = new Set(run.reminders.flatMap((r) => r.slots.map((s) => `${s.medication_id} ${s.time_of_day}`)));
  const planned: PlannedSlot[] = [];
  const reasons: string[] = [];
  const skipped: string[] = [];
  for (const slot of slots) {
    const medication = ownMedication(run, slot.medication_id);
    if (!isTime(slot.time_of_day)) throw new Error('time_of_day must be HH:MM');
    const key = `${medication.id} ${slot.time_of_day}`;
    if (medication.times.includes(slot.time_of_day) || taken.has(key)) {
      skipped.push(`${medication.name} ${slot.time_of_day}`);
      continue;
    }
    taken.add(key);
    planned.push({
      medication_id: medication.id,
      medication_name: medication.name,
      time_of_day: slot.time_of_day,
      with_food: slot.with_food,
    });
    const reason = slot.why.trim().slice(0, 300);
    if (reason && !reasons.includes(reason)) reasons.push(reason);
  }
  if (!planned.length) return { step_id: null, already_set: skipped };
  const step_id = `r${run.reminders.length + 1}`;
  run.reminders.push({ step_id, why: reasons.join(' '), slots: planned });
  return { step_id, already_set: skipped };
}

export async function checkConflicts(run: Run, names: string[], signal?: AbortSignal) {
  const result = await flagConflicts(names.slice(0, 20), signal);
  for (const warning of result.warnings) if (!run.warnings.has(warning.key)) run.warnings.set(warning.key, warning);
  for (const name of result.unchecked) run.unchecked.add(name);
  return result;
}

/** Runs one tool call. Errors go back to the model as an error result. Inputs match the strict schemas. */
export async function runTool(run: Run, name: string, input: any, signal?: AbortSignal): Promise<unknown> {
  switch (name) {
    case 'lookup_drug': {
      const label = await lookupDrug(input.name, signal);
      if (!label) return { found: false, note: 'No US FDA label found under this name.' };
      return { ...label, interactions_text: label.interactions_text.slice(0, 1500) };
    }
    case 'build_schedule':
      input.medications.forEach((m: { medication_id: string }) => ownMedication(run, m.medication_id));
      return { slots: buildSchedule(input) };
    case 'flag_conflicts': {
      const { warnings, unchecked } = await checkConflicts(run, input.medication_names, signal);
      return { warnings: warnings.map(({ key, ...warning }) => warning), could_not_check: unchecked };
    }
    case 'set_reminders':
      return setReminders(run, input.slots);
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}
