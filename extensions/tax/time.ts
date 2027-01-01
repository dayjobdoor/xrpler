// Tax years, quote dates and exports are all in Japan time, which has no summer time.

const JST_MS = 9 * 3600_000;

/** "2026-03-15T00:30:00.000Z", read as the clock in Japan. `time` is ISO 8601 or milliseconds. */
const wall = (time: string | number): string => new Date((typeof time === "number" ? time : Date.parse(time)) + JST_MS).toISOString();

export const jstYear = (time: string | number): number => Number(wall(time).slice(0, 4));
/** "2026-03-15" */
export const jstDate = (time: string | number): string => wall(time).slice(0, 10);
/** "2026-03-15 00:30:00" */
export const jstDateTime = (time: string | number): string => wall(time).slice(0, 19).replace("T", " ");

/** Whether a "YYYY-MM-DD" is on the calendar: 2026-02-29 is not. */
export function isDay(date: string): boolean {
  const time = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(date);
}

/** Milliseconds of a date and time on the clock in Japan; `month` from 1. */
export const fromJst = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number => Date.UTC(year, month - 1, day, hour, minute, second) - JST_MS;

/**
 * 15 March of `year`, moved to Monday when it falls on a weekend (国税通則法 10条②). No national holiday falls on
 * 15-17 March, so weekends are the only shift.
 */
export function filingDeadline(year: number): string {
  const day = new Date(Date.UTC(year, 2, 15)).getUTCDay();
  return new Date(Date.UTC(year, 2, 15 + (day === 6 ? 2 : day === 0 ? 1 : 0))).toISOString().slice(0, 10);
}

/** From 1 January to the filing deadline in Japan, when the year before is filed. */
export const inFilingSeason = (now: Date): boolean => jstDate(now.getTime()) <= filingDeadline(jstYear(now.getTime()));
