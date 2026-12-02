// Checks invite/accept, the caregiver dashboard and alerts against real Supabase + the running API.
// Run `npm run verify` once (creates the accounts), `npm run dev`, then `npm run verify:care`.
// Uses the "stranger" test account as the patient, and removes everything it adds.
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, DEMO_PASSWORD } = process.env;
const API = process.env.API_URL ?? `http://localhost:${process.env.PORT || 4000}/api`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, opts);

function check(name, ok, detail) {
  console.log(ok ? 'PASS' : 'FAIL', name, !ok && detail !== undefined ? `-> ${JSON.stringify(detail)}` : '');
  if (!ok) process.exitCode = 1;
}

async function account(email) {
  const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts);
  const { data, error } = await db.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return { db, id: data.user.id, token: data.session.access_token };
}

async function call(who, path, method = 'GET', body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${who.token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const patient = await account('stranger@medsathi.example');
const caregiver = await account('caregiver@medsathi.example');
const other = await account('patient@medsathi.example');

const before = await admin.from('care_links').select('id').eq('patient_id', patient.id);
if (before.error) throw new Error(before.error.message);
const keep = new Set(before.data.map((l) => l.id));
if (before.data.length) throw new Error('The test patient already has care links. Remove them first.');

let medicationId;
try {
  const dashboardPath = `/patients/${patient.id}/dashboard`;
  check('unlinked caregiver gets 403', (await call(caregiver, dashboardPath)).status === 403);
  check('caregiver cannot make a code', (await call(caregiver, '/care/invites', 'POST')).status === 403);

  const invite = await call(patient, '/care/invites', 'POST');
  check('patient gets a 6-character code', /^[A-Z2-9]{6}$/.test(invite.body?.code), invite);
  const again = await call(patient, '/care/invites', 'POST');
  check('asking again returns the same code', again.body?.code === invite.body?.code, again);
  const code = invite.body.code;
  check('patient cannot accept a code', (await call(patient, '/care/accept', 'POST', { code })).status === 403);
  check('wrong code is 404', (await call(caregiver, '/care/accept', 'POST', { code: '000000' })).status === 404);

  const accepted = await call(caregiver, '/care/accept', 'POST', { code: ` ${code.toLowerCase()} ` });
  check('caregiver accepts (case and spaces ignored)', accepted.body?.patient_id === patient.id, accepted);
  const repeat = await call(caregiver, '/care/accept', 'POST', { code });
  check('accepting again is fine', repeat.body?.patient_id === patient.id, repeat);
  const second = await call(patient, '/care/invites', 'POST');
  check('a used code is not handed out again', second.body?.code && second.body.code !== code, second);
  const linkedTwice = await call(caregiver, '/care/accept', 'POST', { code: second.body.code });
  check('a second code from the same person is fine', linkedTwice.body?.patient_id === patient.id, linkedTwice);

  // One medicine, low on stock, with doses: 2 taken, 1 skipped, 1 overdue (3 days of history) and 1 not yet due.
  const med = await patient.db.from('medications')
    .insert({ patient_id: patient.id, name: 'Care-check medicine', strength: '5mg', stock_qty: 2, refill_threshold: 7 })
    .select('id').single();
  if (med.error) throw new Error(med.error.message);
  medicationId = med.data.id;
  const schedule = await patient.db.from('schedules')
    .insert({ patient_id: patient.id, medication_id: medicationId, time_of_day: '08:00' }).select('id').single();
  if (schedule.error) throw new Error(schedule.error.message);
  const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString();
  const doses = await patient.db.from('dose_events').insert(
    [[-72, 'taken'], [-48, 'taken'], [-24, 'skipped'], [-2, 'pending'], [0, 'pending']].map(([h, status]) => ({
      patient_id: patient.id, medication_id: medicationId, schedule_id: schedule.data.id, scheduled_for: hours(h), status,
    })),
  ).select('id,scheduled_for,status');
  if (doses.error) throw new Error(doses.error.message);

  const seen = await call(caregiver, dashboardPath);
  const d = seen.body;
  check('caregiver sees the dashboard', seen.status === 200, seen);
  check('7 days, oldest first', d?.daily?.length === 7 && d.daily[0].date < d.daily[6].date, d?.daily);
  check('adherence is 2 of 4 due', d?.adherence_pct === 50, d);
  check('only the overdue dose is missed', d?.missed?.length === 1 && d.missed[0].medication_name === 'Care-check medicine 5mg', d?.missed);
  check('low stock is listed', d?.low_stock?.some((m) => m.medication_id === medicationId), d?.low_stock);
  const stored = await patient.db.from('dose_events').select('status').eq('medication_id', medicationId);
  check('reading did not change any dose', stored.data?.filter((r) => r.status === 'pending').length === 2, stored.data);

  const people = await call(caregiver, '/care/patients');
  check('patient list has adherence', people.body?.find((p) => p.id === patient.id)?.adherence_7d === 50, people);
  check('patient sees own dashboard', (await call(patient, dashboardPath)).status === 200);
  check('another patient gets 403', (await call(other, dashboardPath)).status === 403);
  check('bad days is 400', (await call(caregiver, `${dashboardPath}?days=99`)).status === 400);

  const edit = await call(caregiver, `/medications/${medicationId}`, 'PATCH', { name: 'Changed' });
  const stop = await call(caregiver, `/medications/${medicationId}`, 'DELETE');
  const refill = await call(caregiver, `/medications/${medicationId}/refill`, 'POST', { qty: 5 });
  const time = await call(caregiver, '/schedules', 'POST', { medication_id: medicationId, time_of_day: '09:00' });
  check('caregiver cannot edit, stop, refill or add a time', [edit, stop, refill, time].every((r) => r.status === 404), [edit, stop, refill, time]);

  const made = await admin.from('alerts')
    .insert({ patient_id: patient.id, kind: 'refill', medication_id: medicationId, message: 'Care-check medicine is running low' })
    .select('id').single();
  if (made.error) throw new Error(made.error.message);
  const ackPath = `/alerts/${made.data.id}/ack`;
  const list = await call(caregiver, `/alerts?patient_id=${patient.id}`);
  check('caregiver sees the alert', list.body?.[0]?.id === made.data.id, list);
  check('patient cannot acknowledge', (await call(patient, ackPath, 'POST')).status === 403);
  check('another user cannot see it to acknowledge', (await call(other, ackPath, 'POST')).status === 404);
  const ack = await call(caregiver, ackPath, 'POST');
  check('caregiver acknowledges', !!ack.body?.acknowledged_at && !('patient_id' in ack.body), ack);
  const ackAgain = await call(caregiver, ackPath, 'POST');
  check('acknowledging again keeps the first time', ackAgain.body?.acknowledged_at === ack.body?.acknowledged_at, ackAgain);
} finally {
  // Deleting the medicine also removes its times, doses and alerts.
  if (medicationId) await admin.from('medications').delete().eq('id', medicationId);
  const after = await admin.from('care_links').select('id').eq('patient_id', patient.id);
  const mine = (after.data ?? []).map((l) => l.id).filter((id) => !keep.has(id));
  if (mine.length) await admin.from('care_links').delete().in('id', mine);
}
console.log(process.exitCode ? '\nSome checks FAILED.' : '\nAll checks passed.');
