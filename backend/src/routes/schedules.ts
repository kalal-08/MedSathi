import { Router } from 'express';
import { ApiError } from '../errors.js';
import { idParam, isBoolean, isUuid, parseBody } from '../validate.js';

export const schedules = Router();

const COLUMNS = 'id,medication_id,time_of_day,days_of_week,dose_qty,with_food,source';

const fields = {
  medication_id: isUuid,
  time_of_day: (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  days_of_week: (v: unknown) =>
    Array.isArray(v) &&
    v.length > 0 &&
    new Set(v).size === v.length &&
    v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6),
  dose_qty: (v: unknown) => typeof v === 'number' && v > 0 && v <= 100,
  with_food: isBoolean,
};

/** Postgres returns "08:00:00"; the contract is "08:00". */
const toApi = <T extends { time_of_day: string }>(row: T) => ({ ...row, time_of_day: row.time_of_day.slice(0, 5) });

schedules.get('/schedules', async (req, res) => {
  const { db, userId } = res.locals;
  let query = db.from('schedules').select(COLUMNS).eq('patient_id', userId).order('time_of_day');
  if (req.query.medication_id !== undefined) {
    if (!isUuid(req.query.medication_id)) throw new ApiError(400, 'Invalid medication_id');
    query = query.eq('medication_id', req.query.medication_id as string);
  }
  const { data, error } = await query;
  if (error) throw new ApiError(502, 'Could not load times');
  res.json(data.map(toApi));
});

schedules.post('/schedules', async (req, res) => {
  const { db, userId } = res.locals;
  const body = parseBody(req.body, fields, ['medication_id', 'time_of_day']);
  const { data, error } = await db
    .from('schedules')
    .insert({ ...body, patient_id: userId, source: 'manual' })
    .select(COLUMNS)
    .single();
  // The (medication_id, patient_id) foreign key rejects another user's medicine.
  if (error?.code === '23503') throw new ApiError(404, 'Medicine not found');
  if (error) throw new ApiError(502, 'Could not save the time');
  res.status(201).json(toApi(data));
});

schedules.delete('/schedules/:id', async (req, res) => {
  const { db, userId } = res.locals;
  const { data, error } = await db
    .from('schedules')
    .delete()
    .eq('id', idParam(req.params.id))
    .eq('patient_id', userId)
    .select('id')
    .maybeSingle();
  if (error) throw new ApiError(502, 'Could not remove the time');
  if (!data) throw new ApiError(404, 'Time not found');
  res.status(204).end();
});
