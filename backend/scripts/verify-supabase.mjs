// Checks a real Supabase project + the running API. Run `npm run dev` first, then `npm run verify`.
// Creates three demo accounts (kept for the demo) and one temporary medicine (removed again).
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, DEMO_PASSWORD } = process.env;
const API = process.env.API_URL ?? `http://localhost:${process.env.PORT || 4000}/api`;
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, DEMO_PASSWORD })) {
  if (!v) { console.error(`Missing ${k} in backend/.env`); process.exit(1); }
}

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, opts);

function check(name, ok, detail) {
  console.log(ok ? 'PASS' : 'FAIL', name, !ok && detail ? `-> ${detail}` : '');
  if (!ok) process.exitCode = 1;
}
function need(name, ok, detail) {
  check(name, ok, detail);
  if (!ok) process.exit(1);
}

async function account(email, role, full_name) {
  const created = await admin.auth.admin.createUser({
    email, password: DEMO_PASSWORD, email_confirm: true, user_metadata: { role, full_name },
  });
  const exists = created.error?.code === 'email_exists';
  need(`account ${email}`, !created.error || exists, created.error?.message);
  const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts);
  const { data, error } = await db.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  need(`sign in ${email}`, !error, error?.message);
  return { db, id: data.user.id, token: data.session.access_token };
}

const patient = await account('patient@medsathi.example', 'patient', 'Demo Patient');
const stranger = await account('stranger@medsathi.example', 'patient', 'Demo Stranger');
const caregiver = await account('caregiver@medsathi.example', 'caregiver', 'Demo Caregiver');

const health = await fetch(`${API}/health`).catch((e) => ({ status: e.message }));
need('API /health is 200', health.status === 200, `${health.status} (is the API running at ${API}?)`);
check('API /me without token is 401', (await fetch(`${API}/me`)).status === 401);
const me = await fetch(`${API}/me`, { headers: { Authorization: `Bearer ${patient.token}` } });
const profile = await me.json();
check('API /me returns own profile', me.status === 200 && profile.id === patient.id, JSON.stringify(profile));

const med = await patient.db.from('medications')
  .insert({ patient_id: patient.id, name: 'Verify-check medicine' }).select('id').single();
need('patient can add a medicine', !med.error, med.error?.message);
const link = await admin.from('care_links')
  .insert({ patient_id: patient.id, caregiver_id: caregiver.id, status: 'active', invite_code: `V-${Date.now()}` })
  .select('id').single();
try {
  need('secret key can write care links', !link.error, link.error?.message);
  const read = (who) => who.db.from('medications').select('id').eq('id', med.data.id);
  const other = await read(stranger);
  check('another user cannot read it', !other.error && other.data.length === 0, other.error?.message);
  const seen = await read(caregiver);
  check('linked caregiver can read it', seen.data?.length === 1, seen.error?.message);
  const edit = await caregiver.db.from('medications').update({ name: 'x' }).eq('id', med.data.id).select();
  check('caregiver cannot edit it', !edit.data?.length);
  const role = await patient.db.from('profiles').update({ role: 'caregiver' }).eq('id', patient.id);
  check('user cannot change own role', !!role.error);
} finally {
  if (link.data) await admin.from('care_links').delete().eq('id', link.data.id);
  await admin.from('medications').delete().eq('id', med.data.id);
}
console.log(process.exitCode ? '\nSome checks FAILED.' : '\nAll checks passed.');
