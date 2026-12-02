// Calendar maths in the patient's profile timezone. Dates are "YYYY-MM-DD", times "HH:MM".

/** The wall-clock time in a timezone, as "YYYY-MM-DDTHH:MM:SS". */
function wallClock(at: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

export const localDate = (at: Date, timeZone: string) => wallClock(at, timeZone).slice(0, 10);
export const localTime = (at: Date, timeZone: string) => wallClock(at, timeZone).slice(11, 16);

export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  const offset = (at: number) => Date.parse(`${wallClock(new Date(at), timeZone)}Z`) - at;
  // The second pass corrects the offset on days when daylight saving changes.
  return new Date(wanted - offset(wanted - offset(wanted)));
}

export const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export const dayRange = (date: string, timeZone: string) =>
  [zonedToUtc(date, '00:00', timeZone), zonedToUtc(shiftDate(date, 1), '00:00', timeZone)] as const;

export const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && shiftDate(v, 0) === v;
