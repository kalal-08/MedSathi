import type { SupabaseClient } from '@supabase/supabase-js';
import type { RequestHandler } from 'express';
import { authClient, userClient } from './db.js';
import { ApiError } from './errors.js';

declare global {
  namespace Express {
    interface Locals {
      userId: string;
      db: SupabaseClient;
    }
  }
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) throw new ApiError(401, 'Missing bearer token');

  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) {
    // A 5xx or network failure is Supabase's problem, not a bad token.
    if (error && (!error.status || error.status >= 500)) throw new ApiError(502, 'Auth service unavailable');
    throw new ApiError(401, 'Invalid or expired token');
  }

  res.locals.userId = data.user.id;
  res.locals.db = userClient(token);
  next();
};
