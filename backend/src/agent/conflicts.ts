// Flags pairs worth asking about. It never says a pair is safe, and never advises a change.
import { cleanName, lookupDrug, type DrugLabel } from './openfda.js';

export const ADVICE = 'Ask your doctor or pharmacist';

export type Warning = { key: string; drugs: string[]; text: string; advice: typeof ADVICE; source_url: string };
export type ConflictCheck = { warnings: Warning[]; unchecked: string[] };

const BLOOD_PRESSURE_CCB = ['amlodipine', 'nifedipine', 'diltiazem', 'verapamil'];
const DIURETICS = ['hydrochlorothiazide', 'chlorthalidone', 'furosemide'];
const ACE_INHIBITORS = ['lisinopril', 'enalapril', 'ramipril'];

// Each entry restates the drug-interactions section of the FDA label of `source`.
const CURATED: { source: string; others: string[]; says: (other: string) => string }[] = [
  { source: 'metformin', others: BLOOD_PRESSURE_CCB,
    says: (o) => `lists calcium channel blockers, such as ${o}, among medicines that can raise blood sugar` },
  { source: 'metformin', others: DIURETICS,
    says: (o) => `lists water pills (diuretics), such as ${o}, among medicines that can raise blood sugar` },
  { source: 'metformin', others: ['glimepiride', 'glipizide', 'glyburide', 'gliclazide', 'insulin'],
    says: (o) => `says taking it with ${o} may increase the chance of low blood sugar` },
  { source: 'glimepiride', others: ACE_INHIBITORS,
    says: (o) => `lists ACE inhibitors, such as ${o}, among medicines that can increase the chance of low blood sugar` },
  { source: 'glimepiride', others: DIURETICS,
    says: (o) => `lists water pills (diuretics), such as ${o}, among medicines that can make it work less well on blood sugar` },
  { source: 'lisinopril', others: ['metformin', 'glipizide', 'glyburide', 'insulin'],
    says: (o) => `says that with diabetes medicines, such as ${o}, there is a risk of low blood sugar` },
  { source: 'lisinopril', others: ['ibuprofen', 'naproxen', 'diclofenac', 'celecoxib'],
    says: (o) => `says anti-inflammatory painkillers, such as ${o}, may affect the kidneys and blood pressure control` },
  { source: 'lisinopril', others: ['spironolactone', 'amiloride', 'triamterene'],
    says: (o) => `says taking it with ${o} can raise potassium levels` },
  { source: 'amlodipine', others: ['simvastatin'],
    says: (o) => `says it can raise the amount of ${o} in the body` },
];

type Checked = { display: string; ingredients: string[]; label: DrugLabel | null; failed: boolean };

const SALTS = /\b(hydrochloride|hcl|besylate|maleate|sodium|potassium|calcium|succinate|tartrate|mesylate|er|xr|sr|tablets?|usp|\d+ ?mg)\b/g;

/** "Lisinopril and Hydrochlorothiazide" -> ["lisinopril", "hydrochlorothiazide"] */
const ingredientsOf = (name: string) =>
  name.split(/ and |,|\+|\//i).map((part) => cleanName(part).replace(SALTS, '').replace(/\s+/g, ' ').trim()).filter(Boolean);

async function check(display: string, signal?: AbortSignal): Promise<Checked> {
  let label: DrugLabel | null = null;
  let failed = false;
  try {
    label = await lookupDrug(display, signal);
  } catch (err) {
    console.error(err);
    failed = true;
  }
  return { display, ingredients: ingredientsOf(label?.generic_name ?? display), label, failed };
}

const labelSearch = (name: string) => `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(name)}`;

function curated(a: Checked, b: Checked) {
  for (const [from, to] of [[a, b], [b, a]]) {
    for (const rule of CURATED) {
      if (!from.ingredients.includes(rule.source)) continue;
      const other = to.ingredients.find((i) => rule.others.includes(i));
      if (other) {
        return {
          text: `The FDA label for ${rule.source} ${rule.says(other)}.`,
          source_url: from.label?.source_url ?? labelSearch(rule.source),
        };
      }
    }
  }
}

function mentioned(a: Checked, b: Checked) {
  for (const [from, to] of [[a, b], [b, a]]) {
    const text = from.label?.interactions_text.toLowerCase();
    const hit = text && to.ingredients.find((i) => new RegExp(`\\b${i}\\b`).test(text));
    if (hit) {
      return {
        text: `The FDA label for ${from.display} mentions ${hit} in its drug interactions section.`,
        source_url: from.label!.source_url,
      };
    }
  }
}

export async function flagConflicts(names: string[], signal?: AbortSignal): Promise<ConflictCheck> {
  const drugs = await Promise.all([...new Set(names)].map((n) => check(n, signal)));
  const warnings = new Map<string, Warning>();
  for (let i = 0; i < drugs.length; i++) {
    for (let j = i + 1; j < drugs.length; j++) {
      const [a, b] = [drugs[i], drugs[j]];
      // The same ingredient under two names is not an interaction pair.
      const key = [a, b].map((d) => [...d.ingredients].sort().join('+')).sort();
      if (key[0] === key[1]) continue;
      const hit = curated(a, b) ?? mentioned(a, b);
      if (hit) warnings.set(key.join('|'), { key: key.join('|'), drugs: [a.display, b.display], advice: ADVICE, ...hit });
    }
  }
  return {
    warnings: [...warnings.values()],
    unchecked: drugs.filter((d) => d.failed || !d.label?.interactions_text).map((d) => d.display),
  };
}
