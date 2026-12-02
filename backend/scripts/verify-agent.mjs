// Agent smoke test. Run `npm run dev`, then `npm run verify:agent` (needs the accounts from `npm run verify`).
// Makes ONE real Claude call. Uses temporary medicines on the demo patient, removed at the end.
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { flagConflicts } from '../src/agent/conflicts.ts';
import { buildSchedule } from '../src/agent/tools.ts';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, DEMO_PASSWORD } = process.env;
const API = process.env.API_URL ?? `http://localhost:${process.env.PORT || 4000}/api`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, opts);

function check(name, ok, detail) {
  console.log(ok ? 'PASS' : 'FAIL', name, !ok && detail ? `-> ${detail}` : '');
  if (!ok) process.exitCode = 1;
}
const json = JSON.stringify;

// --- no accounts needed ---
const times = (frequency, with_food, meal_times = []) =>
  buildSchedule({ medications: [{ medication_id: 'm', frequency, with_food }], wake_time: '07:00', sleep_time: '22:00', meal_times })
    .map((s) => s.time_of_day).join();
check('twice with food -> 08:00,20:00', times('twice', true) === '08:00,20:00', times('twice', true));
check('uses given meal times', times('twice', true, ['09:00', '13:00', '19:30']) === '09:00,19:30');
check('once -> an hour after waking', times('once', false) === '08:00');
check('bedtime -> before sleep', times('bedtime', false) === '21:30');
const late = buildSchedule({ medications: [{ medication_id: 'm', frequency: 'bedtime', with_food: false }], wake_time: '09:00', sleep_time: '00:15', meal_times: [] });
check('bedtime after midnight', late[0].time_of_day === '23:45', late[0].time_of_day);
const pair = await flagConflicts(['Metformin', 'Amlodipine']);
check('metformin + amlodipine is flagged with a source',
  pair.warnings.length === 1 && pair.warnings[0].source_url.startsWith('https://dailymed.'), json(pair));
const unknown = await flagConflicts(['Metformin', 'Zzqxnotadrug']);
check('unknown name is reported as unchecked', unknown.unchecked.includes('Zzqxnotadrug'), json(unknown));

// --- end to end ---
async function account(email) {
  const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts);
  const { data, error } = await db.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return { id: data.user.id, token: data.session.access_token };
}
const patient = await account('patient@medsathi.example');
const stranger = await account('stranger@medsathi.example');

async function call(path, body, who = patient) {
  const res = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' },
    body: body ? json(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const meds = await admin.from('medications').insert([
  { patient_id: patient.id, name: 'Metformin', strength: '500mg', instructions: 'Twice a day with food. For diabetes.' },
  { patient_id: patient.id, name: 'Amlodipine', strength: '5mg', instructions: 'Once a day. For blood pressure.' },
]).select('id,name');
if (meds.error) throw new Error(meds.error.message);
const ids = meds.data.map((m) => m.id);
const saved = async () => (await admin.from('schedules').select('medication_id,time_of_day,source,proposal_id,dose_qty').in('medication_id', ids)).data;

try {
  const started = Date.now();
  const plan = await call('/agent/plan', { goal: 'Set up reminders for my BP and diabetes medicines', medication_ids: ids });
  console.log(`plan took ${((Date.now() - started) / 1000).toFixed(1)} s`);
  check('plan is 200 and proposed', plan.status === 200 && plan.body.status === 'proposed', json(plan));
  console.log(json(plan.body, null, 2));
  const steps = plan.body?.steps ?? [];
  const runnable = steps.filter((s) => s.executable);
  check('has reminder steps, each with a why', runnable.length > 0 && runnable.every((s) => s.why));
  check('has a sourced warning', steps.some((s) => s.type === 'warning' && s.source_url && s.payload.text.includes('Ask your doctor or pharmacist')));
  const slots = runnable.flatMap((s) => s.payload.slots);
  const metformin = slots.filter((s) => s.medication_name === 'Metformin').map((s) => s.time_of_day).sort().join();
  check('Metformin at 08:00 and 20:00', metformin === '08:00,20:00', metformin);
  check('nothing written before approve', (await saved()).length === 0);

  const url = `/agent/proposals/${plan.body.id}`;
  check('another user cannot read it', (await call(url, undefined, stranger)).status === 404);
  check('another user cannot approve it', (await call(`${url}/approve`, { step_ids: ['s1'] }, stranger)).status === 404);
  const warning = steps.find((s) => !s.executable);
  check('cannot approve a warning step', (await call(`${url}/approve`, { step_ids: [warning?.id ?? 'x'] })).status === 400);
  check('still nothing written', (await saved()).length === 0);

  const step_ids = runnable.map((s) => s.id);
  const [a, b] = await Promise.all([call(`${url}/approve`, { step_ids }), call(`${url}/approve`, { step_ids })]);
  check('two approvals at once: one executes', [a, b].some((r) => r.body?.status === 'executed'), json([a, b]));
  const again = await call(`${url}/approve`, { step_ids });
  const first = [a, b].find((r) => r.status === 200);
  check('repeat approve returns the same result', again.status === 200 && isDeepStrictEqual(again.body, first?.body), json(again.body));
  const rows = await saved();
  check('reminders written exactly once', rows.length === slots.length, `${rows.length} rows, ${slots.length} slots`);
  check('marked as agent reminders', rows.every((r) => r.source === 'agent' && r.proposal_id === plan.body.id && Number(r.dose_qty) === 1));
  check('proposal reads as executed', (await call(url)).body.status === 'executed');
  check('cannot reject after saving', (await call(`${url}/reject`, {})).status === 409);

  // Hand-made proposals test the other states without more Claude calls.
  const fake = async (extra = {}) => (await admin.from('agent_proposals').insert({
    patient_id: patient.id, goal: 'verify-agent state test',
    steps: [{ id: 's1', type: 'create_schedules', why: 'test', executable: true,
      payload: { slots: [{ medication_id: ids[0], medication_name: 'Metformin', time_of_day: '11:11', with_food: false }] } }],
    ...extra,
  }).select('id').single()).data.id;
  const approve = (id) => call(`/agent/proposals/${id}/approve`, { step_ids: ['s1'] });

  const rejected = await fake();
  check('reject', (await call(`/agent/proposals/${rejected}/reject`, {})).body?.status === 'rejected');
  check('cannot approve after reject', (await approve(rejected)).status === 409);
  const expired = await fake({ expires_at: new Date(Date.now() - 1000).toISOString() });
  check('cannot approve when expired', (await approve(expired)).status === 409);
  check('reads as expired', (await call(`/agent/proposals/${expired}`)).body?.status === 'expired');
  const stale = await fake();
  await admin.from('medications').update({ active: false }).eq('id', ids[0]);
  const failed = await approve(stale);
  check('stopped medicine -> failed', failed.body?.status === 'failed', json(failed));
  check('rejected, expired and failed wrote nothing', (await saved()).length === rows.length);
  check('bad body is 400', (await call('/agent/plan', { goal: '' })).status === 400);
} finally {
  await admin.from('medications').delete().in('id', ids);
}
console.log(process.exitCode ? '\nSome checks FAILED.' : '\nAll checks passed.');
