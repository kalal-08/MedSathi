import { Router } from 'express';
import { ApiError } from '../errors.js';

export const me = Router();

const isString = (v: unknown) => typeof v === 'string';
const isBoolean = (v: unknown) => typeof v === 'boolean';

function isTimezone(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

const editable: Record<string, (v: unknown) => boolean> = {
  full_name: isString,
  timezone: isTimezone,
  theme: (v) => v === 'light' || v === 'dark' || v === 'system',
  high_contrast: isBoolean,
  text_scale: (v) => typeof v === 'number' && v >= 1 && v <= 2,
  voice_mode: isBoolean,
  push_token: (v) => v === null || isString(v),
  notify_caregiver_on_missed: isBoolean,
};

me.get('/me', async (_req, res) => {
  const { db, userId } = res.locals;
  const { data, error } = await db.from('profiles').select('*').eq('id', userId).maybeSingle();
  if (error) throw new ApiError(502, 'Could not load profile');
  if (!data) throw new ApiError(404, 'Profile not found');
  res.json(data);
});

me.patch('/me', async (req, res) => {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'Body must be a JSON object');
  }
  const entries = Object.entries(body);
  if (entries.length === 0) throw new ApiError(400, 'Nothing to update');
  for (const [key, value] of entries) {
    if (!Object.hasOwn(editable, key)) throw new ApiError(400, `Unknown field: ${key}`);
    if (!editable[key](value)) throw new ApiError(400, `Invalid value for ${key}`);
  }

  const { db, userId } = res.locals;
  const { data, error } = await db
    .from('profiles')
    .update(Object.fromEntries(entries))
    .eq('id', userId)
    .select('*')
    .maybeSingle();
  if (error) throw new ApiError(502, 'Could not update profile');
  if (!data) throw new ApiError(404, 'Profile not found');
  res.json(data);
});
