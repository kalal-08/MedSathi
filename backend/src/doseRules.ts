// Rules shared by /today, the dashboard and the tick.
export const MISSED_AFTER_MS = 30 * 60 * 1000;

/**
 * True if the time was added after this dose was already due, so nobody could have missed it.
 * `created_at` is absent until supabase/migrations/001 has been run; then every dose counts.
 */
export const addedAfterDue = (schedule: { created_at?: string } | undefined, due: Date) =>
  !!schedule?.created_at && due.getTime() < Date.parse(schedule.created_at);
