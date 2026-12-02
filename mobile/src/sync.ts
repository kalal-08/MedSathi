import { api } from './api';
import { dateString } from './dates';
import { finishEvents, loadDay, pendingEvents, saveDay, type Dose } from './db';
import { scheduleReminders } from './notifications';

// Tomorrow too, so early doses still ring if the app is not opened in the morning.
const DAYS = [0, 1];

async function run(userId: string) {
  try {
    const events = pendingEvents(userId);
    if (events.length) {
      const { applied, skipped } = await api<{ applied: string[]; skipped: string[] }>('/doses/sync', 'POST', { events });
      finishEvents(userId, applied, skipped);
    }
    for (const offset of DAYS) {
      const date = dateString(offset);
      saveDay(userId, date, await api<Dose[]>(`/today?date=${date}`));
    }
  } finally {
    // Also when offline: the cache is still the best list of what is due.
    await scheduleReminders(() => DAYS.flatMap((offset) => loadDay(userId, dateString(offset)) ?? [])).catch(
      (err) => console.warn('Reminders not updated', err),
    );
  }
}

// One run at a time: an upload always finishes before the next download, and nothing is sent twice.
let last: Promise<unknown> = Promise.resolve();
export function sync(userId: string): Promise<void> {
  const next = last.then(() => run(userId));
  last = next.catch(() => {});
  return next;
}
