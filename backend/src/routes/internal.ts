import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { serviceClient } from '../db.js';
import { ApiError } from '../errors.js';
import { runTick } from '../tick.js';

/** No user token here: mounted before requireAuth and protected by the cron secret. */
export const internal = Router();

const hash = (v: string) => createHash('sha256').update(v).digest();

function isCron(given: string | undefined): boolean {
  const secret = process.env.CRON_SECRET ?? '';
  if (secret.length < 16 || secret === 'change-me') return false;
  return given !== undefined && timingSafeEqual(hash(given), hash(secret));
}

internal.post('/internal/tick', async (req, res) => {
  if (!isCron(req.get('x-cron-secret'))) throw new ApiError(401, 'Wrong or missing cron secret');
  try {
    res.json(await runTick(serviceClient()));
  } catch (err) {
    console.error(err);
    throw new ApiError(502, 'The check did not finish');
  }
});
