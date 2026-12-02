import type { SupabaseClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { adherence, loadDays } from '../adherence.js';
import { ApiError } from '../errors.js';
import { idParam, isUuid } from '../validate.js';

export const dashboard = Router();

const ALERT_COLUMNS = 'id,kind,message,created_at,acknowledged_at';

/** The patient themselves, or a caregiver with an active link. */
async function requireAccess(db: SupabaseClient, userId: string, patientId: string) {
  if (patientId === userId) return;
  const { data, error } = await db
    .from('care_links')
    .select('id')
    .eq('patient_id', patientId)
    .eq('caregiver_id', userId)
    .eq('status', 'active')
    .limit(1);
  if (error) throw new ApiError(502, 'Could not check access');
  if (!data.length) throw new ApiError(403, 'You are not linked to this person');
}

async function loadAlerts(db: SupabaseClient, patientId: string) {
  const { data, error } = await db
    .from('alerts')
    .select(ALERT_COLUMNS)
    .eq('patient_id', patientId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new ApiError(502, 'Could not load alerts');
  return data;
}

dashboard.get('/patients/:id/dashboard', async (req, res) => {
  const { db, userId } = res.locals;
  const patientId = idParam(req.params.id).toLowerCase();
  const days = Number(req.query.days ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > 30) throw new ApiError(400, 'days must be 1 to 30');
  await requireAccess(db, userId, patientId);

  const profile = await db.from('profiles').select('timezone').eq('id', patientId).maybeSingle();
  if (profile.error) throw new ApiError(502, 'Could not load profile');
  if (!profile.data) throw new ApiError(404, 'Profile not found');

  const [{ daily, missed, lowStock }, alerts] = await Promise.all([
    loadDays(db, patientId, profile.data.timezone, days),
    loadAlerts(db, patientId),
  ]);
  res.json({ adherence_pct: adherence(daily), missed, low_stock: lowStock, alerts, daily });
});

dashboard.get('/alerts', async (req, res) => {
  const { db, userId } = res.locals;
  const wanted = req.query.patient_id ?? userId;
  if (!isUuid(wanted)) throw new ApiError(400, 'Invalid patient_id');
  const patientId = (wanted as string).toLowerCase();
  await requireAccess(db, userId, patientId);
  res.json(await loadAlerts(db, patientId));
});

dashboard.post('/alerts/:id/ack', async (req, res) => {
  const { db, userId } = res.locals;
  const id = idParam(req.params.id);
  const alert = await db.from('alerts').select(`patient_id,${ALERT_COLUMNS}`).eq('id', id).maybeSingle();
  if (alert.error) throw new ApiError(502, 'Could not load the alert');
  if (!alert.data) throw new ApiError(404, 'Alert not found');
  const { patient_id, ...found } = alert.data;
  if (patient_id === userId) throw new ApiError(403, 'Only a caregiver can mark an alert as seen');
  if (found.acknowledged_at) return void res.json(found);

  const update = await db
    .from('alerts')
    .update({ acknowledged_at: new Date().toISOString() })
    .eq('id', id)
    .is('acknowledged_at', null)
    .select(ALERT_COLUMNS)
    .maybeSingle();
  if (update.error) throw new ApiError(502, 'Could not mark the alert');
  // No row means someone else marked it in between.
  if (!update.data) throw new ApiError(409, 'The alert changed, try again');
  res.json(update.data);
});
