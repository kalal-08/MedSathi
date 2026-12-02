import { Router } from 'express';
import { ApiError } from '../errors.js';

export const drugs = Router();

type Drug = { name: string; generic_name: string | null; set_id: string };
type Product = { brand_name?: string; generic_name?: string; openfda?: { spl_set_id?: string[] } };

drugs.get('/drugs/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const words = q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
  // openFDA wildcards work on one word, so search with the first.
  const term = words[0];
  if (term.length < 2) return void res.json([]);

  const search = `brand_name:${term}*+generic_name:${term}*`;
  // The NDC directory has the same names as the drug labels in records about 70 times smaller.
  let products: Product[];
  try {
    const upstream = await fetch(`https://api.fda.gov/drug/ndc.json?search=${search}&limit=50`, {
      signal: AbortSignal.timeout(6000),
    });
    // openFDA answers 404 when nothing matches.
    if (upstream.status === 404) return void res.json([]);
    if (!upstream.ok) throw new Error(`openFDA ${upstream.status}`);
    products = ((await upstream.json()) as { results: Product[] }).results;
  } catch (err) {
    console.error(err);
    throw new ApiError(502, 'Drug search is unavailable. You can still type the name yourself.');
  }

  const found = new Map<string, Drug>();
  for (const product of products) {
    const name = product.brand_name;
    const set_id = product.openfda?.spl_set_id?.[0];
    if (!name || !set_id) continue;
    const generic_name = product.generic_name ?? null;
    const key = `${name}|${generic_name}`.toLowerCase();
    if (!found.has(key)) found.set(key, { name, generic_name, set_id });
  }
  // Names that start with what was typed come first, shortest first (single-ingredient before combinations).
  const starts = (d: Drug) => (d.name.toLowerCase().startsWith(term) ? 0 : 1);
  res.json(
    [...found.values()]
      .sort((a, b) => starts(a) - starts(b) || a.name.length - b.name.length)
      .slice(0, 8),
  );
});
