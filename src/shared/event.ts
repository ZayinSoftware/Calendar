import { addDays, dayOf, FIRST_DATE, type IsoDate, LAST_DATE } from "./dates.js";
import {
  datesBackFrom,
  datesFrom,
  first,
  formatRule,
  lastDateOf,
  moveRule,
  parseRule,
  type RuleEnd,
  readRule,
} from "./rule.js";

/**
 * An event as Calendar keeps it (ADR 0001): its parts, its single dates, and the dates they add up to.
 * Everything here is worked out from the values given, with no clock, time zone, or database.
 */

export type Visibility = "public" | "internal";

/** The most characters each text may have, and the most days an all-day event. */
export const TEXT_LIMITS = { details: 5000, name: 200, place: 200, search: 100 } as const;
export const MAX_ALL_DAYS = 366;

/** All day, start, and length change together, as one field. */
export interface EventTime {
  readonly allDay: boolean;
  /** The church's clock time, `18:30`. Null for an all-day event. */
  readonly start: string | null;
  /** From start to end by the clock: under a day for a timed event, whole days for an all-day one. */
  readonly minutes: number;
}

export interface EventDetails {
  readonly name: string;
  readonly place: string;
  readonly visibility: Visibility;
  readonly details: string;
}

/** What someone fills in for an event, seen from one of its dates. */
export interface EventFields extends EventDetails {
  readonly date: IsoDate;
  readonly time: EventTime;
  /** The repeat rule in ADR 0002's spelling. Null: the event does not repeat. */
  readonly rule: string | null;
}

export type EventChanges = Partial<EventFields>;

/** A stretch of an event's dates with one schedule and one set of details. */
export interface EventPart extends EventDetails {
  readonly startDate: IsoDate;
  readonly lastDate: IsoDate | null;
  readonly rule: string | null;
  readonly time: EventTime;
  readonly cancelled: boolean;
  readonly deletedIn: number | null;
}

/** What differs on one date. Null is "as the part says". */
export interface EventDate {
  readonly originalDate: IsoDate;
  readonly date: IsoDate | null;
  readonly time: EventTime | null;
  readonly name: string | null;
  readonly place: string | null;
  readonly visibility: Visibility | null;
  readonly details: string | null;
  readonly cancelled: boolean | null;
  readonly deletedIn: number | null;
}

export interface Schedule {
  /** In order of their dates. They never overlap. */
  readonly parts: readonly EventPart[];
  readonly dates: readonly EventDate[];
}

/** An event on one date. With the event's id, `originalDate` names it for good. */
export interface Occurrence extends EventDetails {
  readonly originalDate: IsoDate;
  readonly date: IsoDate;
  readonly time: EventTime;
  readonly cancelled: boolean;
}

const DAY_MINUTES = 1440;

export function startMinutes(time: EventTime): number {
  return time.start === null
    ? 0
    : Number(time.start.slice(0, 2)) * 60 + Number(time.start.slice(3, 5));
}

export function sameTime(a: EventTime, b: EventTime): boolean {
  return a.allDay === b.allDay && a.start === b.start && a.minutes === b.minutes;
}

/** How many days after its first an event still touches. One that ends at midnight does not touch the
 * day that begins then. */
function daysAfter(time: EventTime): number {
  return Math.max(0, Math.ceil((startMinutes(time) + time.minutes) / DAY_MINUTES) - 1);
}

export function lastDayOf({ date, time }: Pick<Occurrence, "date" | "time">): IsoDate {
  return addDays(date, daysAfter(time));
}

/** A part's dates on or after `from`, in order. */
export function* partDatesFrom(part: EventPart, from: IsoDate): Generator<IsoDate> {
  const start = from > part.startDate ? from : part.startDate;
  const dates =
    part.rule === null
      ? [part.startDate].filter((date) => date >= from)
      : datesFrom(readRule(part.rule), part.startDate, start);
  for (const date of dates) {
    if (part.lastDate !== null && date > part.lastDate) {
      return;
    }
    yield date;
  }
}

/** A part's dates on or before `to`, latest first. */
export function* partDatesBackFrom(part: EventPart, to: IsoDate): Generator<IsoDate> {
  const last = part.lastDate !== null && part.lastDate < to ? part.lastDate : to;
  const dates =
    part.rule === null
      ? [part.startDate].filter((date) => date <= to)
      : datesBackFrom(readRule(part.rule), part.startDate, last);
  for (const date of dates) {
    if (date < part.startDate) {
      return;
    }
    yield date;
  }
}

export function partHasDate(part: EventPart, date: IsoDate): boolean {
  return first(partDatesFrom(part, date)) === date;
}

export function liveParts(schedule: Schedule): readonly EventPart[] {
  return schedule.parts.filter((part) => part.deletedIn === null);
}

/** Whether two parts share a stretch of dates, which no event may have (ADR 0001). */
export function hasOverlap(schedule: Schedule): boolean {
  const parts = liveParts(schedule).toSorted((a, b) => (a.startDate < b.startDate ? -1 : 1));
  return parts.some((part, index) => {
    const next = parts[index + 1];
    return next !== undefined && (part.lastDate === null || part.lastDate >= next.startDate);
  });
}

/** The part an original date belongs to. The date itself may still have been deleted. */
export function partOn(schedule: Schedule, originalDate: IsoDate): EventPart | undefined {
  return liveParts(schedule).find((part) => partHasDate(part, originalDate));
}

const datesByOriginal = (schedule: Schedule): ReadonlyMap<IsoDate, EventDate> =>
  new Map(schedule.dates.map((date) => [date.originalDate, date]));

function occurrenceOf(part: EventPart, originalDate: IsoDate, date?: EventDate): Occurrence {
  return {
    cancelled: date?.cancelled ?? part.cancelled,
    date: date?.date ?? originalDate,
    details: date?.details ?? part.details,
    name: date?.name ?? part.name,
    originalDate,
    place: date?.place ?? part.place,
    time: date?.time ?? part.time,
    visibility: date?.visibility ?? part.visibility,
  };
}

/** The occurrences with a row of their own, which may be moved, longer, or cancelled. */
function singleOccurrences(schedule: Schedule): Occurrence[] {
  return schedule.dates.flatMap((date) => {
    const part = date.deletedIn === null ? partOn(schedule, date.originalDate) : undefined;
    return part === undefined ? [] : [occurrenceOf(part, date.originalDate, date)];
  });
}

export function occurrenceOn(schedule: Schedule, originalDate: IsoDate): Occurrence | undefined {
  const part = partOn(schedule, originalDate);
  const date = datesByOriginal(schedule).get(originalDate);
  return part === undefined || (date !== undefined && date.deletedIn !== null)
    ? undefined
    : occurrenceOf(part, originalDate, date);
}

type Ordered = Pick<Occurrence, "date" | "name" | "time">;

/** Orders occurrences as a day shows them: all-day ones first, then by start, then by name. */
export function compareOccurrences(a: Ordered, b: Ordered): number {
  const key = ({ date, name, time }: Ordered) => `${date} ${time.start ?? ""} ${name}`;
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
}

/** Every occurrence that touches a day from `from` to `to`. */
export function occurrencesBetween(schedule: Schedule, from: IsoDate, to: IsoDate): Occurrence[] {
  const single = datesByOriginal(schedule);
  const found = singleOccurrences(schedule).filter(
    (occurrence) => occurrence.date <= to && lastDayOf(occurrence) >= from,
  );
  for (const part of liveParts(schedule)) {
    for (const date of partDatesFrom(part, addDays(from, -daysAfter(part.time)))) {
      if (date > to) {
        break;
      }
      if (!single.has(date)) {
        found.push(occurrenceOf(part, date));
      }
    }
  }
  return found.sort(compareOccurrences);
}

/** The first occurrence that `counts`, looking from `from`: one that is on, or else a cancelled one. */
export function nextOccurrence(
  schedule: Schedule,
  from: IsoDate,
  counts: (occurrence: Occurrence) => boolean,
): Occurrence | undefined {
  const single = datesByOriginal(schedule);
  const found = singleOccurrences(schedule).filter(counts);
  for (const part of liveParts(schedule)) {
    for (const date of partDatesFrom(part, addDays(from, -daysAfter(part.time)))) {
      const occurrence = single.has(date) ? undefined : occurrenceOf(part, date);
      if (occurrence !== undefined && counts(occurrence)) {
        found.push(occurrence);
        break;
      }
    }
  }
  found.sort((a, b) => Number(a.cancelled) - Number(b.cancelled) || compareOccurrences(a, b));
  return found[0];
}

/** The first and last dates of each part, and every date with a row of its own. */
function endsOf(schedule: Schedule): Occurrence[] {
  const single = datesByOriginal(schedule);
  const plain = (date: IsoDate) => !single.has(date);
  return singleOccurrences(schedule).concat(
    liveParts(schedule).flatMap((part) =>
      [
        find(partDatesFrom(part, FIRST_DATE), plain),
        part.lastDate === null ? undefined : find(partDatesBackFrom(part, part.lastDate), plain),
      ].flatMap((date) => (date === undefined ? [] : [occurrenceOf(part, date)])),
    ),
  );
}

/** The last occurrence of an event that ends. */
export function lastOccurrence(schedule: Schedule): Occurrence | undefined {
  return endsOf(schedule).sort(compareOccurrences).at(-1);
}

/** The first and last day an event touches, with a null last day when it never ends. `undefined` when
 * every date has been deleted. */
export function daysOf(
  schedule: Schedule,
): { readonly first: IsoDate; readonly last: IsoDate | null } | undefined {
  const ends = endsOf(schedule);
  const [firstDay] = ends.map((occurrence) => occurrence.date).sort();
  if (firstDay === undefined) {
    return undefined;
  }
  const endless = liveParts(schedule).some((part) => part.lastDate === null);
  return { first: firstDay, last: endless ? null : (ends.map(lastDayOf).sort().at(-1) ?? null) };
}

function find<T>(values: Iterable<T>, matches: (value: T) => boolean): T | undefined {
  for (const value of values) {
    if (matches(value)) {
      return value;
    }
  }
  return undefined;
}

/** An event's original dates on or after `from`, leaving out deleted ones. */
export function* liveDatesFrom(schedule: Schedule, from: IsoDate): Generator<IsoDate> {
  const single = datesByOriginal(schedule);
  for (const part of liveParts(schedule)) {
    for (const date of partDatesFrom(part, from)) {
      if ((single.get(date)?.deletedIn ?? null) === null) {
        yield date;
      }
    }
  }
}

/** The original date nearest to `date`: that one, else the next, else the last there is. */
export function nearestDate(schedule: Schedule, date: IsoDate): IsoDate | undefined {
  const next = first(liveDatesFrom(schedule, date));
  if (next !== undefined) {
    return next;
  }
  const single = datesByOriginal(schedule);
  for (const part of liveParts(schedule).toReversed()) {
    const last = find(
      partDatesBackFrom(part, LAST_DATE),
      (day) => (single.get(day)?.deletedIn ?? null) === null,
    );
    if (last !== undefined) {
      return last;
    }
  }
  return undefined;
}

/** Whether an event has more than one date, so a change has to say which ones it is for. */
export function hasManyDates(schedule: Schedule): boolean {
  let count = 0;
  for (const _ of liveDatesFrom(schedule, FIRST_DATE)) {
    count += 1;
    if (count === 2) {
      return true;
    }
  }
  return false;
}

/**
 * An event's fields as its editor shows them, opened on one original date.
 *
 * The rule is the date's own part's, with the end of the whole event, because where one part stops and
 * the next goes on is Calendar's bookkeeping. A number of times is counted from the event's first date,
 * so every other date shows the last date instead.
 */
export function fieldsOn(schedule: Schedule, originalDate: IsoDate): EventFields | undefined {
  const occurrence = occurrenceOn(schedule, originalDate);
  const part = partOn(schedule, originalDate);
  if (occurrence === undefined || part === undefined) {
    return undefined;
  }
  const { cancelled: _cancelled, originalDate: _originalDate, ...fields } = occurrence;
  if (part.rule === null) {
    return { ...fields, rule: null };
  }
  const last = liveParts(schedule).at(-1) ?? part;
  let end: RuleEnd | null = last.rule === null ? null : readRule(last.rule).end;
  if (last.lastDate !== null && (end === null || "count" in end)) {
    const counted = end !== null && last === part && part.startDate === originalDate;
    end = counted ? end : { until: last.lastDate };
  }
  return { ...fields, rule: formatRule({ ...readRule(part.rule), end }) };
}

/** The fields after some changes. When only the date changes, the rule moves with it. */
export function withChanges(
  fields: EventFields,
  originalDate: IsoDate,
  changes: EventChanges,
): EventFields {
  const next = { ...fields, ...changes };
  if (changes.date === undefined || changes.rule !== undefined || fields.rule === null) {
    return next;
  }
  return {
    ...next,
    rule: formatRule(moveRule(readRule(fields.rule), originalDate, changes.date)),
  };
}

/** What is different between one set of fields and the next, leaving out a rule that only moved with its
 * date. `withChanges` with these gives `next` again. */
export function changesBetween(
  fields: EventFields,
  originalDate: IsoDate,
  next: EventFields,
): EventChanges {
  const moved: EventChanges = next.date === fields.date ? {} : { date: next.date };
  return {
    ...moved,
    ...(next.details === fields.details ? {} : { details: next.details }),
    ...(next.name === fields.name ? {} : { name: next.name }),
    ...(next.place === fields.place ? {} : { place: next.place }),
    ...(next.rule === withChanges(fields, originalDate, moved).rule ? {} : { rule: next.rule }),
    ...(sameTime(next.time, fields.time) ? {} : { time: next.time }),
    ...(next.visibility === fields.visibility ? {} : { visibility: next.visibility }),
  };
}

/** The last date a set of fields has: null when it never ends, and undefined when its rule is no rule,
 * or has no such first date. */
export function lastDateIn({
  date,
  rule,
}: Pick<EventFields, "date" | "rule">): IsoDate | null | undefined {
  if (rule === null) {
    return date;
  }
  const parsed = parseRule(rule);
  return parsed === undefined ? undefined : lastDateOf(parsed, date);
}

const withoutEnd = (rule: string): string => rule.replace(/;(?:UNTIL|COUNT)=\d+$/u, "");

/**
 * The date a repeat is counted from once `next` replaces what `originalDate` shows, and the last date it
 * then has. `undefined` when it has no such date, or `next` has no rule Calendar knows.
 *
 * That is the date on screen, unless that date was moved on its own: a Wednesday held on a Thursday is
 * not one of its repeat's dates. While it stays there, the repeat goes on counting from the Wednesday.
 */
export function repeatFrom(
  shown: EventFields,
  originalDate: IsoDate,
  next: EventFields,
): { readonly from: IsoDate; readonly last: IsoDate | null } | undefined {
  const stays = next.rule !== null && next.date === shown.date;
  const samePattern =
    stays && shown.rule !== null && withoutEnd(shown.rule) === withoutEnd(next.rule);
  // A new pattern was picked for the date on screen, so it starts there when it can.
  const dates = samePattern ? [originalDate] : stays ? [next.date, originalDate] : [next.date];
  for (const from of dates) {
    const last = lastDateIn({ date: from, rule: next.rule });
    if (last !== undefined) {
      return { from, last };
    }
  }
  return undefined;
}

/** A whole event made from one set of fields, as publishing a new event makes it. */
export function scheduleOf(fields: EventFields, lastDate: IsoDate | null): Schedule {
  const { date, ...rest } = fields;
  return {
    dates: [],
    parts: [{ ...rest, cancelled: false, deletedIn: null, lastDate, startDate: date }],
  };
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return dayOf(to) - dayOf(from);
}
