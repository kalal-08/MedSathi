// Demo data. All people and history here are made up.
//   npm run seed -- --reset    DELETES the demo patient's medicines, times, doses, alerts and caregiver
//                              links, then adds a fresh week. Run it before each demo or rehearsal.
//   npm run seed -- --miss     Adds one dose that is 31 minutes late, for the next tick to report.
// Needs the accounts from `npm run verify`. SEED_PATIENT / SEED_CAREGIVER pick other accounts.
import { serviceClient } from '../src/db.ts';
import { localDate, localTime, shiftDate, zonedToUtc } from '../src/time.ts';

const PATIENT = process.env.SEED_PATIENT ?? 'patient@medsathi.example';
const CAREGIVER = process.env.SEED_CAREGIVER ?? 'caregiver@medsathi.example';
const [reset, miss] = ['--reset', '--miss'].map((flag) => process.argv.includes(flag));
const admin = serviceClient();

const must = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};
function stop(message) {
  console.error(message);
  process.exit(1);
}
if (reset === miss) stop('Use exactly one of: --reset (replaces the demo data) or --miss (adds one late dose).');

const { users } = must(await admin.auth.admin.listUsers({ perPage: 1000 }));
const idOf = (email) => users.find((u) => u.email === email)?.id ?? stop(`No account ${email}. Run \`npm run verify\` first.`);
const patientId = idOf(PATIENT);
const { timezone } = must(await admin.from('profiles').select('timezone').eq('id', patientId).single());
const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();

if (miss) {
  const schedule = must(await admin.from('schedules').select('*').eq('patient_id', patientId).order('time_of_day').limit(1))[0];
  if (!schedule) stop('The patient has no medicine times. Run --reset first.');
  // So that the tick does not treat the time as just added.
  if ('created_at' in schedule) must(await admin.from('schedules').update({ created_at: weekAgo }).eq('id', schedule.id).select('id'));
  const at = new Date(Date.now() - 31 * 60_000);
  at.setUTCSeconds(0, 0);
  must(await admin.from('dose_events')
    .insert({ patient_id: patientId, medication_id: schedule.medication_id, schedule_id: schedule.id, scheduled_for: at.toISOString() })
    .select('id'));
  console.log(`Added a dose due at ${localTime(at, timezone)}. The next tick marks it missed and alerts the caregiver.`);
  process.exit(0);
}

const caregiverId = idOf(CAREGIVER);
console.log(`Replacing the data of ${PATIENT}`);
// Deleting a medicine also removes its times, doses and alerts. Assistant plans are kept (audit trail).
must(await admin.from('medications').delete().eq('patient_id', patientId).select('id'));
must(await admin.from('care_links').delete().eq('patient_id', patientId).select('id'));
must(await admin.from('profiles').update({
  full_name: 'Asha Verma', theme: 'system', high_contrast: false, text_scale: 1, voice_mode: false,
  notify_caregiver_on_missed: false,
}).eq('id', patientId).select('id'));
must(await admin.from('profiles').update({ full_name: 'Ravi Verma' }).eq('id', caregiverId).select('id'));
must(await admin.from('care_links')
  .insert({ patient_id: patientId, caregiver_id: caregiverId, status: 'active', invite_code: `SEED-${Date.now()}` })
  .select('id'));

// Metformin and Amlodipine have no times yet: the assistant sets them up live. The frequency is in
// the instructions, or the assistant has to ask for it.
const MEDICINES = [
  { name: 'Metformin', strength: '500mg', form: 'tablet', instructions: 'Twice a day with food. For diabetes.', stock_qty: 40, past: ['08:00', '20:00'] },
  { name: 'Amlodipine', strength: '5mg', form: 'tablet', instructions: 'Once a day. For blood pressure.', stock_qty: 5, past: ['08:00'] },
  { name: 'Atorvastatin', strength: '10mg', form: 'tablet', instructions: 'Once a day at bedtime.', stock_qty: 24, past: ['21:30'], times: ['21:30'] },
];
// "days ago, medicine, time" of the doses that were not taken.
const MISSED = new Set(['1 Metformin 20:00', '4 Amlodipine 08:00']);

const today = localDate(new Date(), timezone);
const ids = {};
const events = [];
for (const { past, times = [], ...medicine } of MEDICINES) {
  const { id } = must(await admin.from('medications')
    .insert({ ...medicine, patient_id: patientId, refill_threshold: 7 }).select('id').single());
  ids[medicine.name] = id;
  for (const time_of_day of times) {
    const row = must(await admin.from('schedules')
      .insert({ patient_id: patientId, medication_id: id, time_of_day }).select('*').single());
    if ('created_at' in row) must(await admin.from('schedules').update({ created_at: weekAgo }).eq('id', row.id).select('id'));
  }
  // The six days before today. No schedule_id, so nothing here can turn up on Today.
  for (let daysAgo = 6; daysAgo >= 1; daysAgo--) {
    for (const time of past) {
      const at = zonedToUtc(shiftDate(today, -daysAgo), time, timezone);
      const missed = MISSED.has(`${daysAgo} ${medicine.name} ${time}`);
      events.push({
        patient_id: patientId, medication_id: id, scheduled_for: at.toISOString(),
        status: missed ? 'missed' : 'taken',
        taken_at: missed ? null : new Date(at.getTime() + (5 + daysAgo * 2) * 60_000).toISOString(),
      });
    }
  }
}
const saved = must(await admin.from('dose_events').insert(events).select('id,medication_id,scheduled_for,status'));

// Already marked as pushed: these are history, not news for the caregiver's phone.
const lastMiss = saved.filter((e) => e.status === 'missed').sort((a, b) => b.scheduled_for.localeCompare(a.scheduled_for))[0];
const yesterday = new Date(`${shiftDate(today, -1)}T00:00:00Z`)
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const now = new Date().toISOString();
must(await admin.from('alerts').insert([
  { patient_id: patientId, kind: 'missed_dose', dose_event_id: lastMiss.id, medication_id: lastMiss.medication_id,
    message: `Missed dose: Metformin 500mg, due 20:00 on ${yesterday}.`, pushed_at: now },
  { patient_id: patientId, kind: 'refill', medication_id: ids.Amlodipine,
    message: 'Amlodipine 5mg is running low: 5 left.', pushed_at: now },
]).select('id'));

const taken = saved.filter((e) => e.status === 'taken').length;
console.log(`Added 3 medicines, ${saved.length} past doses (${taken} taken), 2 alerts and the caregiver link.`);
