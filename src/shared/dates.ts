/**
 * Arithmetic on calendar dates alone, with no clock and no time zone (ADR 0002). A date is text such as
 * `2026-12-30`, so dates compare and sort as text.
 */
export type IsoDate = string;

const DAY_MS = 86_400_000;

/** Days since 1 January 1970. */
export function dayOf(date: IsoDate): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

export function dateOf(day: number): IsoDate {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Calendar keeps dates in these years only, so no repeat can run without an end. */
export const FIRST_DATE: IsoDate = "1900-01-01";
export const LAST_DATE: IsoDate = "2199-12-31";

export function isDate(value: unknown): value is IsoDate {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return false;
  }
  const day = dayOf(value);
  return Number.isFinite(day) && dateOf(day) === value && value >= FIRST_DATE && value <= LAST_DATE;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return dateOf(dayOf(date) + days);
}

/** 0 is Sunday. */
export function weekdayOf(date: IsoDate): number {
  return new Date(dayOf(date) * DAY_MS).getUTCDay();
}

/** The year, the month from 1 to 12, and the day of the month. */
export function partsOf(date: IsoDate): readonly [year: number, month: number, day: number] {
  return [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8))];
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function makeDate(year: number, month: number, day: number): IsoDate {
  return dateOf(Date.UTC(year, month - 1, day) / DAY_MS);
}
