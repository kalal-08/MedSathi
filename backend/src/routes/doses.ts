import type { SupabaseClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { ApiError } from '../errors.js';
import { dayRange, isDate, localDate, localTime, shiftDate, weekday, zonedToUtc } from '../time.js';
import { idParam, isUuid, parseBody } from '../validate.js';

export const doses = Router();

const CREATE_DAYS_AHEAD = 7;

type Schedule = { id: string; medication_id: string; time_of_day: string; days_of_week: number[]; dose_qty: number; with_food: boolean };
type Medication = { id: string; name: string; strength: string | null };

doses.get('/today', async (req, res) => {
  const { db, userId } = res.locals;
  const profile = await db.from('profiles').select('timezone').eq('id', userId).maybeSingle();
  if (profile.error) throw new ApiError(502, 'Could not load profile');
  if (!profile.data) throw new ApiError(404, 'Profile not found');
  const timezone: string = profile.data.timezone;

  const today = localDate(new Date(), timezone);
  const date = req.query.date ?? today;
  if (!isDate(date)) throw new ApiError(400, 'date must be YYYY-MM-DD');

  const [medications, schedules] = await Promise.all([
    db.from('medications').select('id,name,strength').eq('patient_id', userId).eq('active', true),
    db.from('schedules').select('id,medication_id,time_of_day,days_of_week,dose_qty,with_food').eq('patient_id', userId),
  ]);
  if (medications.error || schedules.error) throw new ApiError(502, 'Could not load doses');
  const medicationById = new Map((medications.data as Medication[]).map((m) => [m.id, m]));
  const current = (schedules.data as Schedule[]).filter((s) => medicationById.has(s.medication_id));
  const scheduleById = new Map(current.map((s) => [s.id, s]));

  if (date >= today && date <= shiftDate(today, CREATE_DAYS_AHEAD)) {
    const due = current
      .filter((s) => s.days_of_week.includes(weekday(date)))
      .map((s) => ({
        patient_id: userId,
        schedule_id: s.id,
        medication_id: s.medication_id,
        scheduled_for: zonedToUtc(date, s.time_of_day.slice(0, 5), timezone).toISOString(),
      }));
    if (due.length) {
      // The (schedule_id, scheduled_for) key makes repeat reads harmless.
      const { error } = await db
        .from('dose_events')
        .upsert(due, { onConflict: 'schedule_id,scheduled_for', ignoreDuplicates: true });
      if (error) throw new ApiError(502, 'Could not prepare doses');
    }
  }

  const [start, end] = dayRange(date, timezone);
  const events = await db
    .from('dose_events')
    .select('id,schedule_id,medication_id,scheduled_for,status,taken_at')
    .eq('patient_id', userId)
    .gte('scheduled_for', start.toISOString())
    .lt('scheduled_for', end.toISOString())
    .order('scheduled_for');
  if (events.error) throw new ApiError(502, 'Could not load doses');

  res.json(
    events.data.flatMap((event) => {
      const medication = medicationById.get(event.medication_id);
      const schedule = scheduleById.get(event.schedule_id);
      if (!medication || (!schedule && event.status === 'pending')) return [];
      return [{
        dose_event_id: event.id,
        medication,
        scheduled_for: new Date(event.scheduled_for).toISOString(),
        time: localTime(new Date(event.scheduled_for), timezone),
        dose_qty: Number(schedule?.dose_qty ?? 1),
        with_food: schedule?.with_food ?? false,
        status: event.status,
        taken_at: event.taken_at,
      }];
    }),
  );
});

type Resolution = { client_id: string; dose_event_id: string; status: 'taken' | 'skipped'; taken_at: string };
type Outcome = { applied: boolean; found: boolean; status?: string; taken_at?: string | null };

const isTimestamp = (v: unknown) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v));

/** Takes a dose out of stock. Never fails the request: the dose itself is already saved. */
async function useStock(db: SupabaseClient, userId: string, medicationId: string, scheduleId: string | null) {
  const schedule = scheduleId
    ? await db.from('schedules').select('dose_qty').eq('id', scheduleId).eq('patient_id', userId).maybeSingle()
    : null;
  // Stock is counted in whole units, so half a tablet uses one.
  const used = Math.ceil(Number(schedule?.data?.dose_qty ?? 1));
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await db.from('medications').select('stock_qty').eq('id', medicationId).eq('patient_id', userId).maybeSingle();
    if (!current.data) break;
    if (current.data.stock_qty === 0) return;
    // Only applies if the stock is still what we read (a refill may arrive at the same time).
    const saved = await db
      .from('medications')
      .update({ stock_qty: Math.max(0, current.data.stock_qty - used) })
      .eq('id', medicationId)
      .eq('stock_qty', current.data.stock_qty)
      .select('id');
    if (saved.data?.length) return;
  }
  console.warn(`Stock not updated for medicine ${medicationId}`);
}

/** Marks one dose. Safe to repeat: the same client_id is reported as applied again. */
async function resolve(db: SupabaseClient, userId: string, event: Resolution): Promise<Outcome> {
  // A phone clock that runs ahead must not block the upload.
  const takenAt = new Date(Math.min(Date.parse(event.taken_at), Date.now())).toISOString();
  const update = await db
    .from('dose_events')
    .update({ status: event.status, taken_at: event.status === 'taken' ? takenAt : null, client_id: event.client_id })
    .eq('id', event.dose_event_id)
    .eq('patient_id', userId)
    .in('status', ['pending', 'missed'])
    .select('status,taken_at,schedule_id,medication_id')
    .maybeSingle();
  // 23505: this client_id is already on another dose.
  if (update.error && update.error.code !== '23505') throw new ApiError(502, 'Could not save the dose');
  if (update.data) {
    const { schedule_id, medication_id, ...saved } = update.data;
    // Only the request that changed the dose gets here, so a repeat cannot count it twice.
    if (event.status === 'taken') await useStock(db, userId, medication_id, schedule_id);
    return { applied: true, found: true, ...saved };
  }

  const existing = await db
    .from('dose_events')
    .select('status,taken_at,client_id')
    .eq('id', event.dose_event_id)
    .eq('patient_id', userId)
    .maybeSingle();
  if (existing.error) throw new ApiError(502, 'Could not save the dose');
  if (!existing.data) return { applied: false, found: false };
  return {
    applied: existing.data.client_id === event.client_id.toLowerCase(),
    found: true,
    status: existing.data.status,
    taken_at: existing.data.taken_at,
  };
}

doses.post('/doses/sync', async (req, res) => {
  const { db, userId } = res.locals;
  const isEvent = (v: any) =>
    typeof v === 'object' && v !== null && isUuid(v.client_id) && isUuid(v.dose_event_id) &&
    (v.status === 'taken' || v.status === 'skipped') && isTimestamp(v.taken_at);
  const { events } = parseBody(
    req.body,
    { events: (v) => Array.isArray(v) && v.length <= 100 && v.every(isEvent) },
    ['events'],
  );

  const applied: string[] = [];
  const skipped: string[] = [];
  for (const event of events as Resolution[]) {
    const outcome = await resolve(db, userId, event);
    (outcome.applied ? applied : skipped).push(event.client_id);
  }
  res.json({ applied, skipped });
});

doses.post('/doses/:id/take', async (req, res) => {
  const { db, userId } = res.locals;
  const id = idParam(req.params.id);
  const body = parseBody(req.body, { taken_at: isTimestamp, client_id: isUuid }, ['taken_at', 'client_id']);
  const outcome = await resolve(db, userId, {
    dose_event_id: id, status: 'taken', taken_at: body.taken_at, client_id: body.client_id,
  });
  if (!outcome.found) throw new ApiError(404, 'Dose not found');
  if (!outcome.applied) throw new ApiError(409, 'This dose was already recorded');
  res.json({ dose_event_id: id, status: outcome.status, taken_at: outcome.taken_at });
});
