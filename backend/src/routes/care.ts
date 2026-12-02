import { randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { adherence, loadDays } from '../adherence.js';
import { serviceClient } from '../db.js';
import { ApiError } from '../errors.js';
import { parseBody } from '../validate.js';

export const care = Router();

// No 0/O, 1/I/L: the code is read out or typed by hand.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LIFE_MS = 24 * 60 * 60 * 1000;
const oldestUsable = () => new Date(Date.now() - CODE_LIFE_MS).toISOString();

const newCode = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
const tidy = (code: string) => code.replace(/\s/g, '').toUpperCase();

async function requireRole(db: SupabaseClient, userId: string, role: 'patient' | 'caregiver') {
  const { data, error } = await db.from('profiles').select('role').eq('id', userId).maybeSingle();
  if (error) throw new ApiError(502, 'Could not load profile');
  if (data?.role !== role) throw new ApiError(403, `Only a ${role} can do this`);
}

care.post('/care/invites', async (_req, res) => {
  const { db, userId } = res.locals;
  await requireRole(db, userId, 'patient');

  const unused = await db
    .from('care_links')
    .select('invite_code')
    .eq('patient_id', userId)
    .eq('status', 'pending')
    .gte('created_at', oldestUsable())
    .order('created_at', { ascending: false })
    .limit(1);
  if (unused.error) throw new ApiError(502, 'Could not make a code');
  if (unused.data.length) return void res.json({ code: unused.data[0].invite_code });

  const code = newCode();
  const { error } = await db.from('care_links').insert({ patient_id: userId, invite_code: code });
  if (error) throw new ApiError(502, 'Could not make a code');
  res.json({ code });
});

care.post('/care/accept', async (req, res) => {
  const { db, userId } = res.locals;
  await requireRole(db, userId, 'caregiver');
  const body = parseBody(req.body, { code: (v) => typeof v === 'string' && /^[A-Z0-9]{6}$/.test(tidy(v)) }, ['code']);
  const code = tidy(body.code);

  // Service role: until this succeeds the caregiver may not see the link at all.
  // Every query below is pinned to this one code and this caller.
  const admin = serviceClient();
  const claim = await admin
    .from('care_links')
    .update({ caregiver_id: userId, status: 'active' })
    .eq('invite_code', code)
    .eq('status', 'pending')
    .is('caregiver_id', null)
    .gte('created_at', oldestUsable())
    .select('patient_id')
    .maybeSingle();
  if (claim.data) return void res.json({ patient_id: claim.data.patient_id });
  // 23505: this caregiver is already linked to the patient who made the code.
  if (claim.error && claim.error.code !== '23505') throw new ApiError(502, 'Could not link');

  const existing = await admin.from('care_links').select('patient_id,caregiver_id').eq('invite_code', code).maybeSingle();
  if (existing.error) throw new ApiError(502, 'Could not link');
  const alreadyMine = existing.data && (existing.data.caregiver_id === userId || claim.error);
  if (!alreadyMine) throw new ApiError(404, 'That code is wrong, already used or expired');
  res.json({ patient_id: existing.data!.patient_id });
});

care.get('/care/patients', async (_req, res) => {
  const { db, userId } = res.locals;
  await requireRole(db, userId, 'caregiver');
  const links = await db.from('care_links').select('patient_id').eq('caregiver_id', userId).eq('status', 'active');
  if (links.error) throw new ApiError(502, 'Could not load your people');
  const ids = links.data.map((l) => l.patient_id);
  if (!ids.length) return void res.json([]);

  const profiles = await db.from('profiles').select('id,full_name,timezone').in('id', ids).order('full_name');
  if (profiles.error) throw new ApiError(502, 'Could not load your people');
  res.json(
    await Promise.all(
      profiles.data.map(async (p) => ({
        id: p.id,
        full_name: p.full_name,
        adherence_7d: adherence((await loadDays(db, p.id, p.timezone, 7)).daily),
      })),
    ),
  );
});
