// openFDA drug labels. Everything returned here is data to show or match, never instructions.

export type DrugLabel = {
  name: string;
  generic_name: string | null;
  set_id: string;
  purpose: string;
  warnings: string[];
  interactions_text: string;
  source_url: string;
};

type Label = {
  set_id?: string;
  purpose?: string[];
  indications_and_usage?: string[];
  warnings?: string[];
  warnings_and_cautions?: string[];
  boxed_warning?: string[];
  drug_interactions?: string[];
  openfda?: { generic_name?: string[]; brand_name?: string[] };
};

const found = new Map<string, DrugLabel | null>();

export const cleanName = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9\- ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/** null: openFDA has no US label under this name. Throws if openFDA cannot be reached. */
export async function lookupDrug(name: string, signal?: AbortSignal): Promise<DrugLabel | null> {
  const term = cleanName(name);
  if (!term) return null;
  const cached = found.get(term);
  if (cached !== undefined) return cached;

  const quoted = encodeURIComponent(`"${term}"`);
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch(
    `https://api.fda.gov/drug/label.json?search=openfda.generic_name:${quoted}+openfda.brand_name:${quoted}&limit=10`,
    { signal: signal ? AbortSignal.any([signal, timeout]) : timeout },
  );
  // openFDA answers 404 when nothing matches.
  if (response.status !== 404 && !response.ok) throw new Error(`openFDA ${response.status}`);
  const labels = response.status === 404 ? [] : ((await response.json()) as { results: Label[] }).results;

  // Prefer a label with an interactions section, then a single-ingredient one over a combination.
  const score = (l: Label) => {
    const generic = l.openfda?.generic_name ?? [];
    const single = generic.length === 1 && !/ and |,/i.test(generic[0]);
    return (l.drug_interactions ? 2 : 0) + (single ? 4 : 0);
  };
  const best = labels.filter((l) => l.set_id).sort((a, b) => score(b) - score(a))[0];
  const clip = (text: string | undefined, length: number) => (text ?? '').slice(0, length);
  const label: DrugLabel | null = best
    ? {
        name: best.openfda?.brand_name?.[0] ?? name,
        generic_name: best.openfda?.generic_name?.[0] ?? null,
        set_id: best.set_id!,
        purpose: clip((best.purpose ?? best.indications_and_usage)?.join(' '), 600),
        warnings: [best.boxed_warning, best.warnings_and_cautions ?? best.warnings]
          .flatMap((w) => (w ? [clip(w.join(' '), 600)] : [])),
        interactions_text: best.drug_interactions?.join(' ') ?? '',
        source_url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(best.set_id!)}`,
      }
    : null;
  found.set(term, label);
  return label;
}
