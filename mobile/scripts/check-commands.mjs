// Checks what the Today voice commands do and, more importantly, do not do. Run: npm run check:commands
import { findDose, parseTodayCommand } from '../src/commands.ts';

function check(name, got, wanted) {
  const ok = JSON.stringify(got) === JSON.stringify(wanted);
  if (!ok) process.exitCode = 1;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `-> ${JSON.stringify(got)}`);
}
const took = (medicine) => ({ kind: 'took', medicine });
const says = (words, wanted) => check(`"${words}"`, parseTodayCommand(words), wanted);

says("What's next?", { kind: 'next' });
says('what is my next dose', { kind: 'next' });
says('Read my medicines', { kind: 'list' });
says('Yes.', { kind: 'yes' });
says('cancel', { kind: 'no' });
says('I took my metformin', took('metformin'));
says("I've taken my Metformin tablet.", took('metformin'));
says('I have just taken the metformin 500mg', took('metformin 500 mg'));
says('mark amlodipine as taken', took('amlodipine'));
says('I took it', took(null));
says('I took my medicine', took(null));
says('I took my metformin just now', took('metformin'));
says('I took my metformin today.', took('metformin'));
says("What's my next dose", { kind: 'next' });
says('What do I take today', { kind: 'list' });
for (const never of [
  'I did not take my metformin', "I haven't taken my metformin", 'I never took it', 'do not mark metformin as taken',
  'mark metformin as not taken', 'did I take my metformin', 'should I take my metformin', 'have I taken it',
  'yes but not yet', 'no yes', 'constructor', 'toString', '',
]) says(never, null);
// These parse as a name that no medicine has, so nothing is recorded (checked below).
const odd = ['I took my metformin yesterday', 'I took two metformin', 'I took my metformin and amlodipine', 'I took nothing'];

const now = Date.parse('2026-11-28T09:00:00Z');
const dose = (id, med, name, strength, hours, status = 'pending') => ({
  dose_event_id: id, medication: { id: med, name, strength }, scheduled_for: new Date(now + hours * 3_600_000).toISOString(), status,
});
const day = [
  dose('a', 'm1', 'Metformin', '500mg', -5, 'missed'),
  dose('b', 'm1', 'Metformin', '500mg', -1),
  dose('c', 'm1', 'Metformin', '500mg', 8),
  dose('d', 'm2', 'Amlodipine', '5mg', 0.5),
  dose('e', 'm3', 'Atorvastatin', '10mg', 5),
  dose('f', 'm4', 'Aspirin', '75mg', -1, 'taken'),
];
const found = (medicine, doses = day) => {
  const match = findDose(doses, medicine, now);
  return match.dose?.dose_event_id ?? match.problem;
};
check('latest due time of one medicine', found('metformin'), 'b');
check('name with strength', found('metformin 500 mg'), 'b');
check('a different strength does not match', found('metformin 850 mg'), 'none');
check('up to an hour early', found('amlodipine'), 'd');
check('not hours early', found('atorvastatin'), 'none');
check('not twice', found('aspirin'), 'none');
check('part of a name does not match', found('met'), 'none');
check('a split name matches', found('met formin'), 'b');
check('strength without its unit', found('metformin 500'), 'b');
check('a wrong number does not match', found('metformin 50'), 'none');
check('a wrong letter does not match', found('met forming'), 'none');
check('"it" with two medicines waiting asks which', found(null), 'which');
check('"it" with one medicine waiting', found(null, [day[1], day[4]]), 'b');
check('two medicines with one first word ask which', found('insulin', [
  dose('g', 'm5', 'Insulin glargine', null, 0), dose('h', 'm6', 'Insulin aspart', null, 0),
]), 'which');
for (const words of odd) {
  const command = parseTodayCommand(words);
  check(`"${words}" records nothing`, command?.kind === 'took' ? found(command.medicine) : 'none', 'none');
}
console.log(process.exitCode ? '\nSome checks FAILED.' : '\nAll checks passed.');
