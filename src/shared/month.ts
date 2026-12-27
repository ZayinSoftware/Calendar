import {
  addDays,
  daysInMonth,
  FIRST_DATE,
  type IsoDate,
  LAST_DATE,
  makeDate,
  partsOf,
  weekdayOf,
} from "./dates.js";

/** A month, such as `2026-12`. Like dates, months compare and sort as text. */
export type Month = string;

export const monthOf = (date: IsoDate): Month => date.slice(0, 7);

const firstOf = (month: Month): IsoDate => `${month}-01`;

export function addMonths(month: Month, count: number): Month {
  const [year, number] = partsOf(firstOf(month));
  return monthOf(makeDate(year, number + count, 1));
}

/** The whole weeks a month touches, each from Sunday to Saturday: four to six of them. */
export function weeksOf(month: Month): readonly (readonly IsoDate[])[] {
  const first = firstOf(month);
  const [year, number] = partsOf(first);
  const before = weekdayOf(first);
  const weeks = Math.ceil((before + daysInMonth(year, number)) / 7);
  return Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => addDays(first, week * 7 + day - before)),
  );
}

/** The first and last day of those weeks. */
export function rangeOf(month: Month): { readonly from: IsoDate; readonly to: IsoDate } {
  const days = weeksOf(month).flat();
  return { from: days[0] ?? firstOf(month), to: days.at(-1) ?? firstOf(month) };
}

/** Whether Calendar can show it: every day of its weeks is one an event may have. */
export function isMonth(value: unknown): value is Month {
  if (typeof value !== "string" || !/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(value)) {
    return false;
  }
  const { from, to } = rangeOf(value);
  return from >= FIRST_DATE && to <= LAST_DATE;
}
