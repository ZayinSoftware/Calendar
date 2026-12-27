import { daysInMonth, type IsoDate, partsOf, weekdayOf } from "../shared/dates.js";
import type { DayOfMonth, Rule } from "../shared/rule.js";

/** The ways to say which day of its month a date is: by its number, its place, or as the last. */
export function daysOfMonthLike(date: IsoDate): DayOfMonth[] {
  const [year, month, day] = partsOf(date);
  const weekday = weekdayOf(date);
  const left = daysInMonth(year, month) - day;
  return [
    { day },
    { nth: Math.ceil(day / 7), weekday },
    ...(left < 7 ? [{ nth: -1, weekday }] : []),
    ...(left === 0 ? [{ day: -1 }] : []),
  ];
}

/** The usual repeats an event on this date can have, without an end. The rest are Custom. */
export function usualRules(date: IsoDate): Rule[] {
  const [, month, day] = partsOf(date);
  const weekdays = [weekdayOf(date)];
  const isWeekday = weekdays.every((weekday) => weekday > 0 && weekday < 6);
  const base = { end: null, interval: 1 };
  return [
    { ...base, frequency: "DAILY" },
    ...(isWeekday
      ? [{ ...base, frequency: "WEEKLY", weekdays: [1, 2, 3, 4, 5] } satisfies Rule]
      : []),
    { ...base, frequency: "WEEKLY", weekdays },
    { ...base, frequency: "WEEKLY", interval: 2, weekdays },
    ...daysOfMonthLike(date)
      .filter((on) => ("day" in on ? on.day > 0 : on.nth < 5))
      .map((on): Rule => ({ ...base, frequency: "MONTHLY", on })),
    { ...base, frequency: "YEARLY", month, on: { day } },
  ];
}

/** The same repeat by another unit, on what the date is in it. */
export function withFrequency(
  { end, interval }: Rule,
  frequency: Rule["frequency"],
  date: IsoDate,
): Rule {
  const [, month, day] = partsOf(date);
  const on = daysOfMonthLike(date)[0] ?? { day };
  switch (frequency) {
    case "DAILY":
      return { end, frequency, interval };
    case "WEEKLY":
      return { end, frequency, interval, weekdays: [weekdayOf(date)] };
    case "MONTHLY":
      return { end, frequency, interval, on };
    case "YEARLY":
      return { end, frequency, interval, month, on };
  }
}
