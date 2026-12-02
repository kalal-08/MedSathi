// Checks the tick, its pushes and the stock count against real Supabase + the running API.
// Run `npm run verify` once (creates the accounts), `npm run dev`, then `npm run verify:tick`.
// The tick is limited to the "stranger" test account, Expo is faked, and everything is removed again.
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { serviceClient } from '../src/db.ts';
import { runTick } from '../src/tick.ts';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, DEMO_PASSWORD } = process.env;
const API = process.env.API_URL ?? `http://localhost:${process.env.PORT || 4000}/api`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = serviceClient();

function check(name, ok, detail) {
  console.log(ok ? 'PASS' : 'FAIL', name, !ok && detail !== undefined ? `-> ${JSON.stringify(detail)}` : '');
  if (!ok) process.exitCode = 1;
}
const must = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};

async function account(email) {
  const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts);
  const { data, error } = await db.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return { db, id: data.user.id, token: data.session.access_token };
}

// Expo is faked, so no real phone is pushed.
const realFetch = globalThis.fetch;
const pushed = [];
let expoAnswer = () => ({ status: 'ok' });
globalThis.fetch = async (input, init) => {
  if (!String(input).startsWith('https://exp.host/')) return realFetch(input, init);
  const messages = JSON.parse(init.body);
  pushed.push(...messages);
  return new Response(JSON.stringify({ data: messages.map(expoAnswer) }), { status: 200 });
};

const tickHttp = async (secret) =>
  (await fetch(`${API}/internal/tick`, { method: 'POST', headers: secret ? { 'X-Cron-Secret': secret } : {} })).status;

const patient = await account('stranger@medsathi.example');
const caregiver = await account('caregiver@medsathi.example');

const existing = must(await admin.from('medications').select('id').eq('patient_id', patient.id).eq('active', true));
const links = must(await admin.from('care_links').select('id').eq('patient_id', patient.id));
if (existing.length || links.length) throw new Error('The test patient must have no medicines or care links.');
const keptProfiles = must(await admin.from('profiles').select('id,push_token,notify_caregiver_on_missed').in('id', [patient.id, caregiver.id]));

check('tick without a secret is 401', (await tickHttp()) === 401);
check('tick with a wrong secret is 401', (await tickHttp('not-the-secret-at-all-000')) === 401);

let medicationId;
let linkId;
try {
  linkId = must(await admin.from('care_links')
    .insert({ patient_id: patient.id, caregiver_id: caregiver.id, status: 'active', invite_code: `T-${Date.now()}` })
    .select('id').single()).id;
  must(await admin.from('profiles').update({ push_token: 'ExponentPushToken[verify]' }).eq('id', caregiver.id).select('id'));
  must(await admin.from('profiles').update({ notify_caregiver_on_missed: false }).eq('id', patient.id).select('id'));

  medicationId = must(await patient.db.from('medications')
    .insert({ patient_id: patient.id, name: 'Tick-check medicine', stock_qty: 9, refill_threshold: 7 })
    .select('id').single()).id;
  const columns = must(await admin.from('schedules').select('*').limit(1));
  const migrated = columns.length ? 'created_at' in columns[0] : undefined;
  const schedule = must(await patient.db.from('schedules')
    .insert({ patient_id: patient.id, medication_id: medicationId, time_of_day: '08:00', dose_qty: 1.5 })
    .select('*').single());
  const hasCreatedAt = migrated ?? 'created_at' in schedule;
  // As if the time had been added last week (only matters once the migration has run).
  if (hasCreatedAt) must(await admin.from('schedules').update({ created_at: new Date(Date.now() - 7 * 86_400_000).toISOString() }).eq('id', schedule.id).select('id'));
  const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();
  const doses = must(await patient.db.from('dose_events').insert(
    [-120, -60, -10].map((m) => ({ patient_id: patient.id, medication_id: medicationId, schedule_id: schedule.id, scheduled_for: minutes(m) })),
  ).select('id,scheduled_for')).sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for));

  const alerts = async () => must(await admin.from('alerts').select('id,kind,message,pushed_at,acknowledged_at').eq('medication_id', medicationId));
  const only = { only: [patient.id] };

  const first = await runTick(admin, only);
  check('two doses 30 min late are marked missed', first.missed_marked === 2, first);
  let list = await alerts();
  check('one alert for each', list.filter((a) => a.kind === 'missed_dose').length === 2, list);
  check('no refill alert while stock is above the threshold', !list.some((a) => a.kind === 'refill'), list);
  check('no push without the patient’s consent', first.pushes_sent === 0 && pushed.length === 0, first);
  const recent = must(await admin.from('dose_events').select('status').eq('id', doses[2].id).single());
  check('a dose 10 minutes late stays pending', recent.status === 'pending', recent);

  const again = await runTick(admin, only);
  check('a second tick changes nothing', again.missed_marked === 0 && again.alerts_created === 0, again);

  // Taking a dose uses stock once, even when the upload is repeated.
  const send = async () => (await fetch(`${API}/doses/${doses[2].id}/take`, {
    method: 'POST', headers: { Authorization: `Bearer ${patient.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, taken_at: new Date().toISOString() }),
  })).json();
  const clientId = randomUUID();
  const took = await send();
  const repeated = await send();
  const stock = async () => must(await admin.from('medications').select('stock_qty').eq('id', medicationId).single()).stock_qty;
  check('take answers without extra fields', took.status === 'taken' && !('medication_id' in took), took);
  check('1.5 tablets use 2, once', repeated.status === 'taken' && (await stock()) === 7, await stock());

  must(await admin.from('profiles').update({ notify_caregiver_on_missed: true }).eq('id', patient.id).select('id'));
  expoAnswer = () => ({ status: 'error', message: 'faked failure' });
  const failed = await runTick(admin, only);
  list = await alerts();
  check('refill alert once stock reaches the threshold', list.filter((a) => a.kind === 'refill').length === 1, list);
  check('a failed push leaves the alerts unsent', failed.pushes_sent === 0 && list.every((a) => !a.pushed_at), list);

  pushed.length = 0;
  expoAnswer = () => ({ status: 'ok' });
  const sent = await runTick(admin, only);
  check('the next tick sends one push', sent.pushes_sent === 1 && pushed.length === 1, { sent, pushed });
  check('the push names no medicine', pushed[0] && !pushed[0].body.includes('Tick-check') && /2 missed doses and 1 medicine running low/.test(pushed[0].body), pushed[0]);
  check('nothing is pushed twice', (await runTick(admin, only)).pushes_sent === 0);

  const refill = (await alerts()).find((a) => a.kind === 'refill');
  must(await admin.from('alerts').update({ acknowledged_at: new Date().toISOString() }).eq('id', refill.id).select('id'));
  await runTick(admin, only);
  check('a seen refill alert does not come straight back', (await alerts()).filter((a) => a.kind === 'refill').length === 1);

  must(await patient.db.from('medications').update({ active: false }).eq('id', medicationId).select('id'));
  must(await patient.db.from('dose_events').insert({ patient_id: patient.id, medication_id: medicationId, schedule_id: schedule.id, scheduled_for: minutes(-90) }).select('id'));
  const stopped = await runTick(admin, only);
  check('a stopped medicine is left alone', stopped.missed_marked === 0 && stopped.alerts_created === 0, stopped);

  if (hasCreatedAt) {
    must(await patient.db.from('medications').update({ active: true }).eq('id', medicationId).select('id'));
    must(await admin.from('schedules').update({ created_at: new Date().toISOString() }).eq('id', schedule.id).select('id'));
    const newTime = await runTick(admin, only);
    check('a time added after it was due is not missed', newTime.missed_marked === 0, newTime);
  } else {
    console.log('SKIP a time added after it was due (run supabase/migrations/001_schedule_created_at.sql)');
  }
} finally {
  // Deleting the medicine also removes its times, doses and alerts.
  if (medicationId) await admin.from('medications').delete().eq('id', medicationId);
  if (linkId) await admin.from('care_links').delete().eq('id', linkId);
  for (const { id, ...before } of keptProfiles) await admin.from('profiles').update(before).eq('id', id);
}
console.log(process.exitCode ? '\nSome checks FAILED.' : '\nAll checks passed.');
