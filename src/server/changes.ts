import type { Scope } from "../shared/api.js";
import { addDays, type IsoDate, LAST_DATE } from "../shared/dates.js";
import {
  daysBetween,
  type EventChanges,
  type EventDate,
  type EventPart,
  fieldsOn,
  partDatesBackFrom,
  partDatesFrom,
  partHasDate,
  partOn,
  repeatFrom,
  type Schedule,
  sameTime,
  withChanges,
} from "../shared/event.js";
import {
  datesBackFrom,
  datesFrom,
  first,
  formatRule,
  type Rule,
  type RuleEnd,
  readRule,
} from "../shared/rule.js";

/**
 * Changes to a published event (ADR 0001), worked out on its values alone: nothing here reads a clock or
 * a database. `date` is always the original date the person opened, and the event must still have it.
 */

export type Applied =
  | {
      readonly schedule: Schedule;
      /** The original date of the one that was open, which may have a new one now. */
      readonly date: IsoDate;
      /** Dates changed, cancelled, or deleted on their own that the new schedule no longer has. */
      readonly lost: readonly IsoDate[];
    }
  /** The new date is not after the last of the earlier dates, which stay as they are. */
  | { readonly tooEarly: IsoDate }
  /** The change does not make sense for this scope. */
  | { readonly refused: true };

const NOTHING_DIFFERENT = {
  cancelled: null,
  date: null,
  deletedIn: null,
  details: null,
  name: null,
  place: null,
  time: null,
  visibility: null,
} as const;

const earlier = (a: IsoDate, b: IsoDate): IsoDate => (a < b ? a : b);

function countDates(part: EventPart): number {
  let count = 0;
  for (const _ of partDatesFrom(part, part.startDate)) {
    count += 1;
  }
  return count;
}

function withEnd(rule: Rule, end: RuleEnd | null): string {
  return formatRule({ ...rule, end });
}

/** Splits the part that has `date`, so that one part starts there. */
function startPartAt(parts: readonly EventPart[], date: IsoDate): readonly EventPart[] {
  return parts.flatMap((part) => {
    if (
      part.deletedIn !== null ||
      part.rule === null ||
      part.startDate >= date ||
      !partHasDate(part, date)
    ) {
      return [part];
    }
    const rule = readRule(part.rule);
    const until = first(partDatesBackFrom(part, addDays(date, -1))) ?? part.startDate;
    const before = { ...part, lastDate: until, rule: withEnd(rule, { until }) };
    const end =
      rule.end !== null && "count" in rule.end
        ? { count: rule.end.count - countDates(before) }
        : rule.end;
    return [before, { ...part, rule: withEnd(rule, end), startDate: date }];
  });
}

/** Joins neighbours that a split left alike, so that undoing something leaves no trace of it. */
function joinParts(parts: readonly EventPart[]): readonly EventPart[] {
  const joined: EventPart[] = [];
  const inOrder = parts.toSorted((a, b) => (a.startDate < b.startDate ? -1 : 1));
  for (const part of inOrder) {
    const index = joined.findLastIndex((other) => other.deletedIn === null);
    const before = joined[index];
    const together = before && part.deletedIn === null ? joinedRule(before, part) : undefined;
    if (before === undefined || together === undefined) {
      joined.push(part);
    } else {
      joined[index] = { ...before, lastDate: part.lastDate, rule: together };
    }
  }
  return joined;
}

/** The one rule for two parts, when the second only carries on what the first was doing. */
function joinedRule(before: EventPart, after: EventPart): string | undefined {
  if (
    before.rule === null ||
    after.rule === null ||
    before.lastDate === null ||
    before.cancelled !== after.cancelled ||
    before.name !== after.name ||
    before.place !== after.place ||
    before.visibility !== after.visibility ||
    before.details !== after.details ||
    !sameTime(before.time, after.time)
  ) {
    return undefined;
  }
  const rule = readRule(before.rule);
  const { end, ...pattern } = readRule(after.rule);
  const next = first(datesFrom(rule, before.startDate, addDays(before.lastDate, 1)));
  if (next !== after.startDate || withEnd(rule, null) !== formatRule({ ...pattern, end: null })) {
    return undefined;
  }
  return withEnd(
    rule,
    end !== null && "count" in end ? { count: countDates(before) + end.count } : end,
  );
}

function tidy(parts: readonly EventPart[], dates: readonly EventDate[]): Schedule {
  return {
    dates: dates
      .filter((date) =>
        Object.keys(NOTHING_DIFFERENT).some(
          (field) => date[field as keyof typeof NOTHING_DIFFERENT] !== null,
        ),
      )
      .toSorted((a, b) => (a.originalDate < b.originalDate ? -1 : 1)),
    parts: joinParts(parts),
  };
}

/** Splits off the parts a change is for, when it is not for one date alone. */
function chosenParts(schedule: Schedule, date: IsoDate, scope: "following" | "all") {
  const parts = scope === "following" ? startPartAt(schedule.parts, date) : schedule.parts;
  const isChosen = (part: EventPart): boolean =>
    part.deletedIn === null && (scope === "all" || part.startDate >= date);
  return {
    chosen: parts.filter(isChosen),
    others: parts.filter((part) => !isChosen(part)),
  };
}

function changeOneDate(schedule: Schedule, date: IsoDate, change: Partial<EventDate>): Schedule {
  const others = schedule.dates.filter((other) => other.originalDate !== date);
  const before = schedule.dates.find((other) => other.originalDate === date);
  return tidy(schedule.parts, [
    ...others,
    { ...NOTHING_DIFFERENT, ...before, ...change, originalDate: date },
  ]);
}

/**
 * Gives the chosen parts a new pattern. Each keeps its own details and its place in the order, and
 * `from`, the date the person opened, becomes `to`.
 */
function reschedule(
  parts: readonly EventPart[],
  from: IsoDate,
  to: IsoDate,
  rule: Rule,
  last: IsoDate | null,
  typed: boolean,
): readonly EventPart[] {
  const shift = daysBetween(from, to);
  const starting = parts.flatMap((part) => {
    const start = first(datesFrom(rule, to, addDays(part.startDate, shift)));
    return start === undefined || (last !== null && start > last) ? [] : [{ part, start }];
  });
  return starting.flatMap(({ part, start }, index) => {
    const next = starting[index + 1];
    if (next === undefined) {
      const counted = rule.end !== null && "count" in rule.end && last !== null && start !== to;
      const end = counted ? { until: last } : rule.end;
      return [{ ...part, lastDate: last, rule: withEnd(rule, end), startDate: start }];
    }
    const lastDay = earlier(
      addDays(next.start, -1),
      part.rule === null && !typed ? start : lastDayBeforeGap(part, next.part, shift),
    );
    const until = first(datesBackFrom(rule, to, lastDay));
    return until === undefined || until < start
      ? []
      : [{ ...part, lastDate: until, rule: withEnd(rule, { until }), startDate: start }];
  });
}

/** The last day a part may reach so that a stretch without dates before the next part stays one. */
function lastDayBeforeGap(part: EventPart, next: EventPart, shift: number): IsoDate {
  if (part.rule === null) {
    return LAST_DATE;
  }
  const rule = readRule(part.rule);
  const dateAfter = (date: IsoDate) =>
    first(datesFrom(rule, part.startDate, addDays(date, 1))) ?? LAST_DATE;
  const missed = dateAfter(part.lastDate ?? part.startDate);
  return next.startDate >= dateAfter(missed) ? addDays(missed, shift - 1) : LAST_DATE;
}

export function applyChanges(
  schedule: Schedule,
  date: IsoDate,
  changes: EventChanges,
  scope: Scope,
): Applied {
  const part = partOn(schedule, date);
  const shown = fieldsOn(schedule, date);
  if (part === undefined || shown === undefined) {
    return { refused: true };
  }
  const { date: newDate, rule: newRule, ...details } = changes;

  if (scope === "this") {
    if (newRule !== undefined) {
      return { refused: true };
    }
    const own = <K extends "details" | "name" | "place" | "visibility">(field: K) =>
      details[field] === undefined
        ? {}
        : { [field]: details[field] === part[field] ? null : details[field] };
    const { time } = details;
    const change: Partial<EventDate> = {
      ...own("details"),
      ...own("name"),
      ...own("place"),
      ...own("visibility"),
      ...(time === undefined ? {} : { time: sameTime(time, part.time) ? null : time }),
      ...(newDate === undefined ? {} : { date: newDate === date ? null : newDate }),
    };
    return { date, lost: [], schedule: changeOneDate(schedule, date, change) };
  }

  const { chosen, others } = chosenParts(schedule, date, scope);
  const detailed = chosen.map((each) => ({ ...each, ...details }));
  // The date on screen shows what was just typed, so its own version of a changed field gives way.
  const opened = {
    ...NOTHING_DIFFERENT,
    ...schedule.dates.find((other) => other.originalDate === date),
    ...Object.fromEntries(Object.keys(details).map((field) => [field, null])),
  };
  const otherDates = schedule.dates.filter((other) => other.originalDate !== date);

  if (newDate === undefined && newRule === undefined) {
    return {
      date,
      lost: [],
      schedule: tidy([...others, ...detailed], [...otherDates, { ...opened, originalDate: date }]),
    };
  }

  const next = withChanges(shown, date, changes);
  if (newRule === undefined && part.rule === null && chosen.length > 1) {
    // One date with no pattern of its own cannot say where the others should go.
    return { refused: true };
  }
  const repeat = repeatFrom(shown, date, next);
  const from = repeat?.from ?? next.date;
  const lastKept = others.filter((other) => other.deletedIn === null).at(-1)?.lastDate ?? null;
  if (lastKept !== null && from <= lastKept) {
    return { tooEarly: lastKept };
  }
  if (repeat === undefined) {
    return { refused: true };
  }
  // A number of times is counted from there too.
  const { last } = repeat;
  const moved =
    next.rule === null
      ? detailed
          .filter((each) => partHasDate(each, date))
          .map((each) => ({ ...each, lastDate: from, rule: null, startDate: from }))
      : reschedule(detailed, date, from, readRule(next.rule), last, newRule !== undefined);

  const result = { dates: [], parts: [...others, ...moved] };
  const lost: IsoDate[] = [];
  const kept = otherDates.filter((other) => {
    const { deletedIn, originalDate } = other;
    const had = partOn(schedule, originalDate) !== undefined;
    const has = partOn(result, originalDate) !== undefined;
    if (originalDate !== from && had === has) {
      return true;
    }
    // Nothing is lost when a deleted date stays gone, or when the opened date takes its place.
    const staysGone = originalDate === from || (last !== null && originalDate > last);
    if (had && (deletedIn === null || !staysGone)) {
      lost.push(originalDate);
    }
    return false;
  });
  const movedAlone = from === next.date ? null : opened.date;
  return {
    date: from,
    lost: lost.sort(),
    schedule: tidy(result.parts, [...kept, { ...opened, date: movedAlone, originalDate: from }]),
  };
}

/** Crosses dates out, or puts them back. */
export function setCancelled(
  schedule: Schedule,
  date: IsoDate,
  scope: Scope,
  cancelled: boolean,
): Schedule {
  if (scope === "this") {
    const usual = partOn(schedule, date)?.cancelled === cancelled;
    return changeOneDate(schedule, date, { cancelled: usual ? null : cancelled });
  }
  const { chosen, others } = chosenParts(schedule, date, scope);
  const isChosen = (originalDate: IsoDate): boolean =>
    chosen.some((part) => partHasDate(part, originalDate));
  return tidy(
    [...others, ...chosen.map((part) => ({ ...part, cancelled }))],
    // A date that was cancelled on its own stays cancelled when the others come back, unless it is the
    // one on screen.
    schedule.dates.map((other) =>
      isChosen(other.originalDate) && (other.originalDate === date || other.cancelled === false)
        ? { ...other, cancelled: null }
        : other,
    ),
  );
}

/** Takes dates off the calendar, marked with the revision that did it. */
export function deleteDates(
  schedule: Schedule,
  date: IsoDate,
  scope: Scope,
  revision: number,
): Schedule {
  if (scope === "this") {
    return changeOneDate(schedule, date, { deletedIn: revision });
  }
  const { chosen, others } = chosenParts(schedule, date, scope);
  return tidy(
    [...others, ...chosen.map((part) => ({ ...part, deletedIn: revision }))],
    schedule.dates,
  );
}

/** Puts back exactly what one revision deleted, or answers `undefined` when it deleted nothing. */
export function restoreDates(schedule: Schedule, revision: number): Schedule | undefined {
  const isDeleted = (row: { readonly deletedIn: number | null }) => row.deletedIn === revision;
  if (!schedule.parts.some(isDeleted) && !schedule.dates.some(isDeleted)) {
    return undefined;
  }
  const restore = <T extends { readonly deletedIn: number | null }>(row: T): T =>
    isDeleted(row) ? { ...row, deletedIn: null } : row;
  return tidy(schedule.parts.map(restore), schedule.dates.map(restore));
}
