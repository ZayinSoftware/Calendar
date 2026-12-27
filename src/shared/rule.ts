import {
  addDays,
  dateOf,
  dayOf,
  daysInMonth,
  FIRST_DATE,
  type IsoDate,
  isDate,
  LAST_DATE,
  makeDate,
  partsOf,
  weekdayOf,
} from "./dates.js";

/**
 * Repeat rules: the small part of iCalendar's `RRULE` that ADR 0002 lists, in one fixed spelling.
 *
 * A rule and one of its dates, the anchor, fix every date the rule has, before the anchor as well as
 * after it. So "every two weeks" keeps its weeks wherever an event is split.
 */
export type Rule = {
  readonly interval: number;
  readonly end: RuleEnd | null;
} & (
  | { readonly frequency: "DAILY" }
  | { readonly frequency: "WEEKLY"; readonly weekdays: readonly number[] }
  | { readonly frequency: "MONTHLY"; readonly on: DayOfMonth }
  | { readonly frequency: "YEARLY"; readonly month: number; readonly on: DayOfMonth }
);

/** The last date it may fall on, or how many dates it has in all. */
export type RuleEnd = { readonly until: IsoDate } | { readonly count: number };

/** A day of the month, or a weekday's place in it. -1 is the last. */
export type DayOfMonth =
  | { readonly day: number }
  | { readonly nth: number; readonly weekday: number };

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const RULE =
  /^FREQ=(?<frequency>DAILY|WEEKLY|MONTHLY|YEARLY)(?:;INTERVAL=(?<interval>\d{1,2}))?(?:;BYMONTH=(?<month>\d{1,2}))?(?:;BYMONTHDAY=(?<day>-1|\d{1,2}))?(?:;BYDAY=(?<weekdays>[A-Z\d,-]{2,20}))?(?:;WKST=SU)?(?:;UNTIL=(?<until>\d{8})|;COUNT=(?<count>\d{1,3}))?$/u;

function formatDayOfMonth(on: DayOfMonth): string {
  return "day" in on ? `;BYMONTHDAY=${on.day}` : `;BYDAY=${on.nth}${WEEKDAYS[on.weekday]}`;
}

export function formatRule(rule: Rule): string {
  let text = `FREQ=${rule.frequency}`;
  if (rule.interval !== 1) {
    text += `;INTERVAL=${rule.interval}`;
  }
  if (rule.frequency === "WEEKLY") {
    text += `;BYDAY=${rule.weekdays.map((weekday) => WEEKDAYS[weekday]).join(",")};WKST=SU`;
  } else if (rule.frequency === "MONTHLY") {
    text += formatDayOfMonth(rule.on);
  } else if (rule.frequency === "YEARLY") {
    text += `;BYMONTH=${rule.month}${formatDayOfMonth(rule.on)}`;
  }
  if (rule.end !== null) {
    text +=
      "until" in rule.end
        ? `;UNTIL=${rule.end.until.replaceAll("-", "")}`
        : `;COUNT=${rule.end.count}`;
  }
  return text;
}

function parseDayOfMonth(day: string | undefined, weekday: string): DayOfMonth | undefined {
  if (day !== undefined) {
    const number = Number(day);
    return number === -1 || (number >= 1 && number <= 31) ? { day: number } : undefined;
  }
  const nth = Number(weekday.slice(0, -2));
  const index = WEEKDAYS.indexOf(weekday.slice(-2));
  return index !== -1 && (nth === -1 || (nth >= 1 && nth <= 5))
    ? { nth, weekday: index }
    : undefined;
}

/** Reads a rule, or answers `undefined` for anything Calendar does not support or spells otherwise. */
export function parseRule(text: string): Rule | undefined {
  const found = RULE.exec(text)?.groups;
  if (found === undefined) {
    return undefined;
  }
  const { count, day, frequency, until, weekdays = "" } = found;
  const interval = Number(found.interval ?? 1);
  const month = Number(found.month);
  const end: RuleEnd | null =
    until !== undefined
      ? { until: `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6)}` }
      : count !== undefined
        ? { count: Number(count) }
        : null;
  if (interval < 1 || (end !== null && ("until" in end ? !isDate(end.until) : end.count < 1))) {
    return undefined;
  }

  let rule: Rule;
  if (frequency === "DAILY") {
    rule = { end, frequency: "DAILY", interval };
  } else if (frequency === "WEEKLY") {
    const days = weekdays.split(",").map((name) => WEEKDAYS.indexOf(name));
    if (days.some((weekday, index) => weekday <= (days[index - 1] ?? -1))) {
      return undefined;
    }
    rule = { end, frequency: "WEEKLY", interval, weekdays: days };
  } else {
    const on = parseDayOfMonth(day, weekdays);
    if (on === undefined) {
      return undefined;
    }
    if (frequency === "MONTHLY") {
      rule = { end, frequency: "MONTHLY", interval, on };
    } else {
      // 2024 has a 29 February, so this refuses only a date that no year has.
      if (!(month >= 1 && month <= 12) || ("day" in on && on.day > daysInMonth(2024, month))) {
        return undefined;
      }
      rule = { end, frequency: "YEARLY", interval, month, on };
    }
  }
  // Written back, it must be the same text. That refuses every other spelling, and every part of a
  // rule that this kind of rule does not use.
  return formatRule(rule) === text ? rule : undefined;
}

/** Reads a rule that has already been checked. */
export function readRule(text: string): Rule {
  const rule = parseRule(text);
  if (rule === undefined) {
    throw new Error("A stored repeat rule could not be read.");
  }
  return rule;
}

/** The date a month has for this, if it has one. */
function dateInMonth(year: number, month: number, on: DayOfMonth): IsoDate | undefined {
  const length = daysInMonth(year, month);
  if ("day" in on) {
    const day = on.day === -1 ? length : on.day;
    return day <= length ? makeDate(year, month, day) : undefined;
  }
  if (on.nth === -1) {
    const last = makeDate(year, month, length);
    return addDays(last, -((weekdayOf(last) - on.weekday + 7) % 7));
  }
  const first = weekdayOf(makeDate(year, month, 1));
  const day = 1 + ((on.weekday - first + 7) % 7) + (on.nth - 1) * 7;
  return day <= length ? makeDate(year, month, day) : undefined;
}

/** The number of the day, week, month, or year that a date is in. Weeks start on Sunday. */
function periodOf(rule: Rule, date: IsoDate): number {
  const [year, month] = partsOf(date);
  switch (rule.frequency) {
    case "DAILY":
      return dayOf(date);
    case "WEEKLY":
      return Math.floor((dayOf(date) + 4) / 7);
    case "MONTHLY":
      return year * 12 + month - 1;
    case "YEARLY":
      return year;
  }
}

const maybe = (date: IsoDate | undefined) => (date === undefined ? [] : [date]);

/** The dates a rule has in one of those periods, in order. */
function datesIn(rule: Rule, period: number): readonly IsoDate[] {
  switch (rule.frequency) {
    case "DAILY":
      return [dateOf(period)];
    case "WEEKLY":
      return rule.weekdays.map((weekday) => dateOf(period * 7 - 4 + weekday));
    case "MONTHLY":
      return maybe(dateInMonth(Math.floor(period / 12), (period % 12) + 1, rule.on));
    case "YEARLY":
      return maybe(dateInMonth(period, rule.month, rule.on));
  }
}

/** A rule's dates on or after `from`, in order. Its end is the caller's to apply. */
export function* datesFrom(rule: Rule, anchor: IsoDate, from: IsoDate): Generator<IsoDate> {
  const start = periodOf(rule, anchor);
  const steps = Math.ceil((periodOf(rule, from) - start) / rule.interval);
  const last = periodOf(rule, LAST_DATE);
  for (let period = start + steps * rule.interval; period <= last; period += rule.interval) {
    for (const date of datesIn(rule, period)) {
      if (date >= from && date >= FIRST_DATE && date <= LAST_DATE) {
        yield date;
      }
    }
  }
}

/** A rule's dates on or before `to`, latest first. */
export function* datesBackFrom(rule: Rule, anchor: IsoDate, to: IsoDate): Generator<IsoDate> {
  const start = periodOf(rule, anchor);
  const steps = Math.floor((periodOf(rule, to) - start) / rule.interval);
  const first = periodOf(rule, FIRST_DATE);
  for (let period = start + steps * rule.interval; period >= first; period -= rule.interval) {
    for (const date of datesIn(rule, period).toReversed()) {
      if (date <= to && date >= FIRST_DATE && date <= LAST_DATE) {
        yield date;
      }
    }
  }
}

/** The first of some dates, if there is one. */
export function first<T>(values: Iterable<T>): T | undefined {
  for (const value of values) {
    return value;
  }
  return undefined;
}

export function ruleHasDate(rule: Rule, anchor: IsoDate, date: IsoDate): boolean {
  return first(datesFrom(rule, anchor, date)) === date;
}

/**
 * The last date of a rule that starts on `start`, or null when it never ends. `undefined` means the rule
 * cannot start there: it ends first, does not fall on that date, or runs past the years Calendar keeps.
 */
export function lastDateOf(rule: Rule, start: IsoDate): IsoDate | null | undefined {
  if (!ruleHasDate(rule, start, start)) {
    return undefined;
  }
  if (rule.end === null) {
    return null;
  }
  if ("until" in rule.end) {
    return rule.end.until < start ? undefined : first(datesBackFrom(rule, start, rule.end.until));
  }
  let left = rule.end.count;
  for (const date of datesFrom(rule, start, start)) {
    left -= 1;
    if (left === 0) {
      return date;
    }
  }
  return undefined;
}

function moveDayOfMonth(on: DayOfMonth, to: IsoDate): DayOfMonth {
  const [year, month, day] = partsOf(to);
  const length = daysInMonth(year, month);
  if ("day" in on) {
    return { day: on.day === -1 && day === length ? -1 : day };
  }
  const nth = Math.ceil(day / 7);
  // A fifth weekday is also the last one, and "the last" is what most months have.
  return {
    nth: nth === 5 || (on.nth === -1 && day > length - 7) ? -1 : nth,
    weekday: weekdayOf(to),
  };
}

/** The same rule, after its date `from` moved to `to`: Wednesdays become Thursdays, the first Friday
 * becomes the second Saturday, and an end date moves by as many days. */
export function moveRule(rule: Rule, from: IsoDate, to: IsoDate): Rule {
  const end =
    rule.end !== null && "until" in rule.end
      ? { until: addDays(rule.end.until, dayOf(to) - dayOf(from)) }
      : rule.end;
  switch (rule.frequency) {
    case "DAILY":
      return { ...rule, end };
    case "WEEKLY": {
      const others = rule.weekdays.filter((weekday) => weekday !== weekdayOf(from));
      const weekdays = [...new Set([...others, weekdayOf(to)])].sort();
      return { ...rule, end, weekdays };
    }
    case "MONTHLY":
      return { ...rule, end, on: moveDayOfMonth(rule.on, to) };
    case "YEARLY":
      return { ...rule, end, month: partsOf(to)[1], on: moveDayOfMonth(rule.on, to) };
  }
}
