// What the phone keeps: each day's doses (cache) and doses recorded but not yet uploaded (outbox).
import * as SQLite from 'expo-sqlite';

export type Dose = {
  dose_event_id: string;
  medication: { id: string; name: string; strength: string | null };
  scheduled_for: string;
  time: string;
  dose_qty: number;
  with_food: boolean;
  status: 'pending' | 'taken' | 'missed' | 'skipped';
  taken_at: string | null;
};

export type OutboxEvent = { client_id: string; dose_event_id: string; status: 'taken' | 'skipped'; taken_at: string };

const db = SQLite.openDatabaseSync('medsathi.db');
db.execSync(`
  create table if not exists days (
    user_id text not null, date text not null, doses text not null, primary key (user_id, date)
  );
  create table if not exists outbox (
    dose_event_id text primary key, client_id text not null, user_id text not null,
    status text not null, taken_at text not null
  );
`);

export function saveDay(userId: string, date: string, doses: Dose[]) {
  db.runSync('insert or replace into days (user_id, date, doses) values (?, ?, ?)', userId, date, JSON.stringify(doses));
}

export const pendingEvents = (userId: string) =>
  db.getAllSync<OutboxEvent>(
    'select client_id, dose_event_id, status, taken_at from outbox where user_id = ? limit 100', userId,
  );

/** null means this day was never downloaded. Doses still waiting to upload already show as recorded. */
export function loadDay(userId: string, date: string): Dose[] | null {
  const row = db.getFirstSync<{ doses: string }>('select doses from days where user_id = ? and date = ?', userId, date);
  if (!row) return null;
  const waiting = new Map(pendingEvents(userId).map((e) => [e.dose_event_id, e]));
  return (JSON.parse(row.doses) as Dose[]).map((dose) => {
    const event = waiting.get(dose.dose_event_id);
    return event ? { ...dose, status: event.status, taken_at: event.taken_at } : dose;
  });
}

// An id only has to be unique, not secret, so Math.random is enough (UUID v4 shape).
const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16);
    return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });

/** A second tap on the same dose is ignored, so it keeps one client_id. */
export function queueTaken(userId: string, doseEventId: string) {
  db.runSync(
    'insert or ignore into outbox (dose_event_id, client_id, user_id, status, taken_at) values (?, ?, ?, ?, ?)',
    doseEventId, uuid(), userId, 'taken', new Date().toISOString(),
  );
}

/** Uploaded events move from the outbox into the cached days, in one step. */
export function finishEvents(userId: string, applied: string[], skipped: string[]) {
  db.withTransactionSync(() => {
    const sent = pendingEvents(userId).filter((e) => applied.includes(e.client_id));
    const rows = db.getAllSync<{ date: string; doses: string }>('select date, doses from days where user_id = ?', userId);
    for (const row of rows) {
      saveDay(userId, row.date, (JSON.parse(row.doses) as Dose[]).map((dose) => {
        const event = sent.find((e) => e.dose_event_id === dose.dose_event_id);
        return event ? { ...dose, status: event.status, taken_at: event.taken_at } : dose;
      }));
    }
    for (const id of [...applied, ...skipped]) db.runSync('delete from outbox where client_id = ?', id);
  });
}

/** On sign-out. The outbox stays, so unsent doses upload at the next sign-in. */
export const clearCache = () => db.runSync('delete from days');
