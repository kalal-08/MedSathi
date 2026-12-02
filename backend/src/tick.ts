// Missed-dose and refill alerts (docs/API.md §Internal). Safe to repeat and to run twice at once.
import type { SupabaseClient } from '@supabase/supabase-js';
import { addedAfterDue, MISSED_AFTER_MS } from './doseRules.js';
import { isPushToken, sendPush, type PushMessage } from './push.js';
import { localDate, localTime, weekday, zonedToUtc } from './time.js';

const ALERT_WINDOW_MS = 24 * 60 * 60 * 1000;
// Older alerts are not worth waking a caregiver for, for example after consent is switched on.
const PUSH_WINDOW_MS = 60 * 60 * 1000;

type Medication = { id: string; patient_id: string; name: string; strength: string | null; stock_qty: number; refill_threshold: number };
type Schedule = { id: string; patient_id: string; medication_id: string; time_of_day: string; days_of_week: number[]; created_at?: string };
type Profile = { id: string; full_name: string; timezone: string; notify_caregiver_on_missed: boolean };

function must<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

const label = (m: Medication) => [m.name, m.strength].filter(Boolean).join(' ');
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Inserts one alert. The unique indexes make a second copy a no-op. */
async function addAlert(db: SupabaseClient, alert: Record<string, unknown>): Promise<number> {
  const { error } = await db.from('alerts').insert(alert);
  if (error && error.code !== '23505') throw new Error(error.message);
  return error ? 0 : 1;
}

/** `db` must be the service client. `only` limits the run to some patients (used by the checks). */
export async function runTick(db: SupabaseClient, { only }: { only?: string[] } = {}) {
  let medicationQuery = db.from('medications').select('id,patient_id,name,strength,stock_qty,refill_threshold').eq('active', true);
  if (only) medicationQuery = medicationQuery.in('patient_id', only);
  const medications = must(await medicationQuery) as Medication[];
  const counts = { missed_marked: 0, alerts_created: 0, pushes_sent: 0 };
  const patientIds = [...new Set(medications.map((m) => m.patient_id))];

  if (patientIds.length) {
    const [profileRows, scheduleRows] = await Promise.all([
      db.from('profiles').select('id,full_name,timezone,notify_caregiver_on_missed').in('id', patientIds),
      // "*" so that this works before and after the created_at migration.
      db.from('schedules').select('*').in('patient_id', patientIds),
    ]);
    const profiles = new Map((must(profileRows) as Profile[]).map((p) => [p.id, p]));
    const medicationById = new Map(medications.map((m) => [m.id, m]));
    const schedules = (must(scheduleRows) as Schedule[]).filter((s) => medicationById.has(s.medication_id));
    const scheduleById = new Map(schedules.map((s) => [s.id, s]));

    // 1. Today's doses, so that one is noticed even if the phone is never opened.
    const upcoming = schedules.flatMap((s) => {
      const profile = profiles.get(s.patient_id);
      if (!profile) return [];
      const date = localDate(new Date(), profile.timezone);
      if (!s.days_of_week.includes(weekday(date))) return [];
      const at = zonedToUtc(date, s.time_of_day.slice(0, 5), profile.timezone);
      // A time already well past may have been added just now. /today creates those when asked.
      if (at.getTime() <= Date.now() - MISSED_AFTER_MS || addedAfterDue(s, at)) return [];
      return [{ patient_id: s.patient_id, schedule_id: s.id, medication_id: s.medication_id, scheduled_for: at.toISOString() }];
    });
    if (upcoming.length) {
      must(await db.from('dose_events').upsert(upcoming, { onConflict: 'schedule_id,scheduled_for', ignoreDuplicates: true }).select('id'));
    }

    // 2. Mark what is 30 minutes late.
    const late = must(
      await db
        .from('dose_events')
        .select('id,schedule_id,medication_id,scheduled_for')
        .eq('status', 'pending')
        // Filtered here, not after: these rows stay pending for ever and would fill the limit.
        .in('medication_id', [...medicationById.keys()])
        .not('schedule_id', 'is', null)
        .lte('scheduled_for', ago(MISSED_AFTER_MS))
        .order('scheduled_for', { ascending: false })
        .limit(500),
    ).filter((e) => {
      // Pending doses of a stopped medicine or a removed time were never going to be taken.
      const schedule = scheduleById.get(e.schedule_id);
      return schedule && !addedAfterDue(schedule, new Date(e.scheduled_for));
    });
    if (late.length) {
      const marked = must(
        await db.from('dose_events').update({ status: 'missed' }).in('id', late.map((e) => e.id)).eq('status', 'pending').select('id'),
      );
      counts.missed_marked = marked.length;
    }

    // 3. One alert per missed dose. Looking back a day also repairs a tick that stopped half way.
    const missed = must(
      await db
        .from('dose_events')
        .select('id,patient_id,medication_id,scheduled_for')
        .eq('status', 'missed')
        .in('patient_id', patientIds)
        .gte('scheduled_for', ago(ALERT_WINDOW_MS)),
    );
    const alerted = missed.length
      ? must(await db.from('alerts').select('dose_event_id').eq('kind', 'missed_dose').in('dose_event_id', missed.map((e) => e.id)))
      : [];
    const done = new Set(alerted.map((a) => a.dose_event_id));
    for (const event of missed) {
      const medication = medicationById.get(event.medication_id);
      const profile = profiles.get(event.patient_id);
      if (done.has(event.id) || !medication || !profile) continue;
      const at = new Date(event.scheduled_for);
      const day = at.toLocaleDateString('en-GB', { timeZone: profile.timezone, day: 'numeric', month: 'short' });
      counts.alerts_created += await addAlert(db, {
        patient_id: event.patient_id,
        kind: 'missed_dose',
        dose_event_id: event.id,
        medication_id: event.medication_id,
        message: `Missed dose: ${label(medication)}, due ${localTime(at, profile.timezone)} on ${day}.`,
      });
    }

    // 4. Refills. An alert from the last day, seen or not, means the caregiver has been told.
    const low = medications.filter((m) => m.stock_qty <= m.refill_threshold);
    if (low.length) {
      const told = must(
        await db
          .from('alerts')
          .select('medication_id')
          .eq('kind', 'refill')
          .in('medication_id', low.map((m) => m.id))
          .or(`acknowledged_at.is.null,created_at.gte.${ago(ALERT_WINDOW_MS)}`),
      );
      const skip = new Set(told.map((a) => a.medication_id));
      for (const medication of low.filter((m) => !skip.has(m.id))) {
        counts.alerts_created += await addAlert(db, {
          patient_id: medication.patient_id,
          kind: 'refill',
          medication_id: medication.id,
          message: `${label(medication)} is running low: ${medication.stock_qty} left.`,
        });
      }
    }

    // 5. Only for patients who chose to tell their caregiver.
    const consenting = [...profiles.values()].filter((p) => p.notify_caregiver_on_missed);
    for (const profile of consenting) counts.pushes_sent += await pushFor(db, profile);
  }
  return counts;
}

async function pushFor(db: SupabaseClient, patient: Profile): Promise<number> {
  const links = must(
    await db.from('care_links').select('caregiver_id').eq('patient_id', patient.id).eq('status', 'active'),
  );
  if (!links.length) return 0;
  const caregivers = must(
    await db.from('profiles').select('id,push_token').in('id', links.map((l) => l.caregiver_id)),
  ).filter((c) => isPushToken(c.push_token));
  if (!caregivers.length) return 0;

  // Claimed before sending, so two ticks at once cannot push the same alert twice.
  const claimed = must(
    await db
      .from('alerts')
      .update({ pushed_at: new Date().toISOString() })
      .eq('patient_id', patient.id)
      .is('pushed_at', null)
      .is('acknowledged_at', null)
      .gte('created_at', ago(PUSH_WINDOW_MS))
      .select('id,kind'),
  );
  if (!claimed.length) return 0;

  const count = (kind: string) => claimed.filter((a) => a.kind === kind).length;
  const missed = count('missed_dose');
  const refill = count('refill');
  const parts = [
    missed && `${missed} missed ${missed === 1 ? 'dose' : 'doses'}`,
    refill && `${refill} ${refill === 1 ? 'medicine' : 'medicines'} running low`,
  ].filter(Boolean);
  const messages: PushMessage[] = caregivers.map((c) => ({
    to: c.push_token,
    title: `MedSathi: ${patient.full_name || 'someone you care for'}`,
    body: `${parts.join(' and ')}. Open MedSathi to see more.`,
  }));
  const tickets = await sendPush(messages);

  const gone = caregivers.filter((_, i) => tickets[i].unregistered).map((c) => c.id);
  if (gone.length) must(await db.from('profiles').update({ push_token: null }).in('id', gone).select('id'));
  const sent = tickets.filter((t) => t.ok).length;
  // Nobody got it: release the alerts for the next tick.
  if (!sent) must(await db.from('alerts').update({ pushed_at: null }).in('id', claimed.map((a) => a.id)).select('id'));
  return sent;
}
