// What happened to a patient's doses over the last few days (docs/API.md §Dashboard).
import type { SupabaseClient } from '@supabase/supabase-js';
import { addedAfterDue, MISSED_AFTER_MS } from './doseRules.js';
import { ApiError } from './errors.js';
import { dayRange, localDate, localTime, shiftDate } from './time.js';

export type Day = { date: string; taken: number; missed: number; skipped: number };

export function adherence(daily: Day[]): number | null {
  const sum = (key: 'taken' | 'missed' | 'skipped') => daily.reduce((total, day) => total + day[key], 0);
  const due = sum('taken') + sum('missed') + sum('skipped');
  return due ? Math.round((100 * sum('taken')) / due) : null;
}

/** `db` is the caller's client, so row-level security decides what it may read. */
export async function loadDays(db: SupabaseClient, patientId: string, timezone: string, days: number) {
  const today = localDate(new Date(), timezone);
  const dates = Array.from({ length: days }, (_, i) => shiftDate(today, i - days + 1));

  const [events, medications, schedules] = await Promise.all([
    db
      .from('dose_events')
      .select('id,schedule_id,medication_id,scheduled_for,status')
      .eq('patient_id', patientId)
      .gte('scheduled_for', dayRange(dates[0], timezone)[0].toISOString())
      .lt('scheduled_for', dayRange(today, timezone)[1].toISOString())
      .order('scheduled_for', { ascending: false }),
    db.from('medications').select('id,name,strength,stock_qty,refill_threshold,active').eq('patient_id', patientId).order('name'),
    db.from('schedules').select('*').eq('patient_id', patientId),
  ]);
  if (events.error || medications.error || schedules.error) throw new ApiError(502, 'Could not load doses');
  const scheduleById = new Map(schedules.data.map((s) => [s.id, s]));

  const medicationById = new Map(medications.data.map((m) => [m.id, m]));
  const label = (m: { name: string; strength: string | null }) => [m.name, m.strength].filter(Boolean).join(' ');
  const daily: Day[] = dates.map((date) => ({ date, taken: 0, missed: 0, skipped: 0 }));
  const dayByDate = new Map(daily.map((d) => [d.date, d]));
  const missed = [];

  for (const event of events.data) {
    const medication = medicationById.get(event.medication_id);
    const at = new Date(event.scheduled_for);
    const day = dayByDate.get(localDate(at, timezone));
    if (!medication || !day) continue;
    let status: string = event.status;
    // Pending doses of a stopped medicine or a removed time were never going to be taken.
    const overdue = Date.now() - at.getTime() >= MISSED_AFTER_MS;
    if (status === 'pending' && medication.active && event.schedule_id && overdue && !addedAfterDue(scheduleById.get(event.schedule_id), at)) {
      status = 'missed';
    }
    if (status === 'taken') day.taken += 1;
    else if (status === 'skipped') day.skipped += 1;
    else if (status === 'missed') {
      day.missed += 1;
      missed.push({
        dose_event_id: event.id,
        medication_name: label(medication),
        scheduled_for: at.toISOString(),
        date: day.date,
        time: localTime(at, timezone),
      });
    }
  }

  const lowStock = medications.data
    .filter((m) => m.active && m.stock_qty <= m.refill_threshold)
    .map((m) => ({ medication_id: m.id, name: label(m), stock_qty: m.stock_qty, refill_threshold: m.refill_threshold }));

  return { daily, missed, lowStock };
}
