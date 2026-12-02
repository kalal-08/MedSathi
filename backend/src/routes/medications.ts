import { Router } from 'express';
import { ApiError } from '../errors.js';
import { idParam, isBoolean, isCount, isOptionalText, isText, parseBody } from '../validate.js';

export const medications = Router();

const COLUMNS =
  'id,name,generic_name,strength,form,instructions,fda_set_id,stock_qty,refill_threshold,active';

const fields = {
  name: isText,
  generic_name: isOptionalText,
  strength: isOptionalText,
  form: isOptionalText,
  instructions: isOptionalText,
  fda_set_id: isOptionalText,
  stock_qty: isCount,
  refill_threshold: isCount,
  active: isBoolean,
};

// patient_id is filtered explicitly: RLS alone would also show a caregiver their patients' rows.
medications.get('/medications', async (req, res) => {
  const { db, userId } = res.locals;
  let query = db.from('medications').select(COLUMNS).eq('patient_id', userId).order('name');

  const { active, q } = req.query;
  if (active !== undefined) {
    if (active !== 'true' && active !== 'false') throw new ApiError(400, 'active must be true or false');
    query = query.eq('active', active === 'true');
  }
  if (typeof q === 'string') {
    // Keep only characters that cannot change the meaning of the PostgREST filter.
    const term = q.replace(/[^\p{L}\p{N} \-]/gu, ' ').trim();
    if (term) query = query.or(`name.ilike.*${term}*,generic_name.ilike.*${term}*`);
    else if (q.trim()) return void res.json([]);
  }

  const { data, error } = await query;
  if (error) throw new ApiError(502, 'Could not load medicines');
  res.json(data);
});

medications.post('/medications', async (req, res) => {
  const { db, userId } = res.locals;
  const body = parseBody(req.body, fields, ['name']);
  const { data, error } = await db
    .from('medications')
    .insert({ ...body, patient_id: userId })
    .select(COLUMNS)
    .single();
  if (error) throw new ApiError(502, 'Could not save the medicine');
  res.status(201).json(data);
});

medications.patch('/medications/:id', async (req, res) => {
  const { db, userId } = res.locals;
  const id = idParam(req.params.id);
  const { data, error } = await db
    .from('medications')
    .update(parseBody(req.body, fields))
    .eq('id', id)
    .eq('patient_id', userId)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw new ApiError(502, 'Could not update the medicine');
  if (!data) throw new ApiError(404, 'Medicine not found');
  res.json(data);
});

medications.delete('/medications/:id', async (req, res) => {
  const { db, userId } = res.locals;
  const { data, error } = await db
    .from('medications')
    .update({ active: false })
    .eq('id', idParam(req.params.id))
    .eq('patient_id', userId)
    .select('id')
    .maybeSingle();
  if (error) throw new ApiError(502, 'Could not stop the medicine');
  if (!data) throw new ApiError(404, 'Medicine not found');
  res.status(204).end();
});

medications.post('/medications/:id/refill', async (req, res) => {
  const { db, userId } = res.locals;
  const id = idParam(req.params.id);
  const { qty } = parseBody(req.body, { qty: (v) => isCount(v) && (v as number) >= 1 }, ['qty']);

  const current = await db
    .from('medications')
    .select('stock_qty')
    .eq('id', id)
    .eq('patient_id', userId)
    .maybeSingle();
  if (current.error) throw new ApiError(502, 'Could not add the refill');
  if (!current.data) throw new ApiError(404, 'Medicine not found');

  // Only applies if the stock is still what we read, so two refills cannot overwrite each other.
  const { data, error } = await db
    .from('medications')
    .update({ stock_qty: current.data.stock_qty + qty })
    .eq('id', id)
    .eq('stock_qty', current.data.stock_qty)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw new ApiError(502, 'Could not add the refill');
  if (!data) throw new ApiError(409, 'Stock changed, try again');
  res.json(data);
});
