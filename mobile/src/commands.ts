// What can be said on Today. Pure functions: no phone APIs, so they can be checked on a computer.
// A phrase must match as a whole, so "I did not take my metformin" is never a command.
import type { Dose } from './db';

export type Command = { kind: 'next' | 'list' | 'yes' | 'no' } | { kind: 'took'; medicine: string | null };

const PHRASES: Record<string, 'next' | 'list' | 'yes' | 'no'> = {};
const add = (kind: 'next' | 'list' | 'yes' | 'no', phrases: string[]) => phrases.forEach((p) => { PHRASES[p] = kind; });
add('next', [
  'next', 'whats next', 'what is next', 'next dose', 'next medicine', 'whats my next dose', 'what is my next dose',
  'whats my next medicine', 'what is my next medicine', 'what do i take next',
]);
add('list', [
  'read today', 'read my day', 'read my doses', 'read my medicines', 'what do i take today',
  'what are my medicines today', 'todays doses', 'todays medicines',
]);
add('yes', ['yes', 'yes please', 'yes mark it', 'yes i did', 'yes i took it', 'confirm']);
add('no', ['no', 'no thanks', 'cancel', 'cancel it', 'stop']);

/** Lower case, digits kept, "500mg" and "500 mg" made the same. */
export const tidy = (words: string) =>
  words
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/\bmilli ?grams?\b/g, 'mg')
    .trim()
    .replace(/ +/g, ' ');

const TOOK = /^(?:i (?:have |just |have just )?(?:took|taken)|ive (?:just )?taken) (.+)$/;
const MARK = /^mark (.+) as taken$/;
// "it" or "my medicine": whichever dose is waiting.
const ANY = /^(?:it|that|them|(?:my |the )?(?:medicine|medicines|tablet|tablets|pill|pills|dose))$/;

export function parseTodayCommand(heard: string): Command | null {
  // "just now" and "today" change nothing. "yesterday" is left in, so it matches no medicine.
  const phrase = tidy(heard).replace(/(?<=.) (?:just now|right now|now|today)$/, '');
  const whole = tidy(heard);
  if (Object.hasOwn(PHRASES, whole)) return { kind: PHRASES[whole] };
  const what = (TOOK.exec(phrase) ?? MARK.exec(phrase))?.[1];
  if (!what) return null;
  if (ANY.test(what)) return { kind: 'took', medicine: null };
  const medicine = what.replace(/^(?:my|the) /, '').replace(/ (?:tablets?|pills?|medicine|capsules?|dose)$/, '');
  return { kind: 'took', medicine };
}

// A dose can be recorded by voice from an hour before it is due.
const EARLY_MS = 60 * 60_000;

export const takeable = (doses: Dose[], now: number) =>
  doses.filter((d) => (d.status === 'pending' || d.status === 'missed') && Date.parse(d.scheduled_for) <= now + EARLY_MS);

// The recogniser may split a drug name ("met formin"), so spaces do not count. Every letter does.
const joined = (words: string) => words.replace(/ /g, '');

/** The whole name, with or without its strength, or the first word of the name. Nothing fuzzy. */
function isCalled({ medication }: Dose, said: string) {
  const name = tidy(medication.name);
  const full = tidy(`${medication.name} ${medication.strength ?? ''}`);
  // People often leave out the unit: "metformin 500".
  return [name, full, full.replace(/ (?:mg|mcg|g|ml)$/, ''), name.split(' ')[0]].map(joined).includes(joined(said));
}

export type Match = { dose: Dose } | { problem: 'none' | 'which' };

/**
 * The one dose that was meant. Two different medicines that fit are never guessed between.
 * Of two times for one medicine, the latest is offered; the confirmation says which time it is.
 */
export function findDose(doses: Dose[], medicine: string | null, now: number): Match {
  const fits = takeable(doses, now).filter((d) => medicine === null || isCalled(d, medicine));
  if (!fits.length) return { problem: 'none' };
  if (new Set(fits.map((d) => d.medication.id)).size > 1) return { problem: 'which' };
  return { dose: fits.reduce((a, b) => (Date.parse(b.scheduled_for) > Date.parse(a.scheduled_for) ? b : a)) };
}
