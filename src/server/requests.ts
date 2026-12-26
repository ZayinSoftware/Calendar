import type {
  CancelDates,
  ChangeDates,
  NewDraft,
  PublishDraft,
  RestoreDates,
  SaveDraft,
  Scope,
} from "../shared/api.js";
import { type IsoDate, isDate } from "../shared/dates.js";
import type { EventChanges, EventFields, EventTime } from "../shared/event.js";
import { lastDateOf, parseRule } from "../shared/rule.js";
import { CalendarError } from "./errors.js";

/**
 * Reads what a caller sent. Everything is checked here, before anything is worked out or stored, and a
 * field nobody knows is refused rather than ignored.
 */

export const TEXT_LIMITS = { details: 5000, name: 200, place: 200, search: 100 } as const;
const MAX_DAYS = 366;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;
const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const FIELDS = ["date", "details", "name", "place", "rule", "time", "visibility"] as const;

const invalid = (field: string) => new CalendarError("CALENDAR_INVALID_REQUEST", { field });

type Reader<T> = (value: unknown, field: string) => T;
type Readers<T> = { readonly [K in keyof T]-?: Reader<T[K]> };

function readObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(field);
  }
  return value as Record<string, unknown>;
}

/** Reads an object that has exactly these fields. */
const objectOf =
  <T>(readers: Readers<T>): Reader<T> =>
  (value, field) => {
    const object = readObject(value, field);
    const known = Object.keys(readers);
    const unknown = Object.keys(object).find((key) => !known.includes(key));
    if (unknown !== undefined) {
      throw invalid(field);
    }
    return Object.fromEntries(
      Object.entries<Reader<unknown>>(readers).map(([key, read]) => [key, read(object[key], key)]),
    ) as T;
  };

const check =
  <T>(accepts: (value: unknown) => value is T): Reader<T> =>
  (value, field) => {
    if (!accepts(value)) {
      throw invalid(field);
    }
    return value;
  };

const orNull =
  <T>(read: Reader<T>): Reader<T | null> =>
  (value, field) =>
    value === null ? null : read(value, field);

const readBoolean = check((value) => typeof value === "boolean");
const readDate = check(isDate);
const readScope = check(
  (value): value is Scope => value === "this" || value === "following" || value === "all",
);
const readRevision = check(
  (value): value is number =>
    typeof value === "number" && Number.isInteger(value) && value > 0 && value < 2 ** 31,
);
export const readId = check(
  (value): value is string => typeof value === "string" && UUID.test(value),
);

function text(limit: number, allowed: RegExp): Reader<string> {
  return check(
    (value): value is string =>
      typeof value === "string" &&
      value.length <= limit &&
      value.isWellFormed() &&
      !/\p{Cc}/u.test(value.replace(allowed, "")),
  );
}

const readLine = (limit: number) => text(limit, /(?!)/gu);

function readTime(value: unknown, field: string): EventTime {
  const time = objectOf<EventTime>({
    allDay: readBoolean,
    minutes: check((minutes): minutes is number => Number.isInteger(minutes)),
    start: orNull(
      check((start): start is string => typeof start === "string" && CLOCK_TIME.test(start)),
    ),
  })(value, field);
  const { allDay, minutes, start } = time;
  const fits = allDay
    ? start === null && minutes > 0 && minutes % 1440 === 0 && minutes <= MAX_DAYS * 1440
    : start !== null && minutes >= 0 && minutes < 1440;
  if (!fits) {
    throw invalid(field);
  }
  return time;
}

const FIELD_READERS: Readers<EventFields> = {
  date: readDate,
  details: text(TEXT_LIMITS.details, /[\n\r\t]/gu),
  name: readLine(TEXT_LIMITS.name),
  place: readLine(TEXT_LIMITS.place),
  rule: orNull(
    check((rule): rule is string => typeof rule === "string" && parseRule(rule) !== undefined),
  ),
  time: readTime,
  visibility: check((visibility) => visibility === "public" || visibility === "internal") as Reader<
    EventFields["visibility"]
  >,
};

export const readFields = objectOf<EventFields>(FIELD_READERS);

function readChanges(value: unknown, field: string): EventChanges {
  const given = Object.keys(readObject(value, field));
  return objectOf(
    Object.fromEntries(
      FIELDS.filter((name) => given.includes(name)).map((name) => [name, FIELD_READERS[name]]),
    ),
  )(value, field) as EventChanges;
}

/** The last date of a repeat that starts on the event's own date, or a refusal when it cannot. */
export function lastDateFor({ date, rule }: Pick<EventFields, "date" | "rule">): IsoDate | null {
  const parsed = rule === null ? undefined : parseRule(rule);
  const last = rule === null ? date : parsed === undefined ? undefined : lastDateOf(parsed, date);
  if (last === undefined) {
    throw invalid("rule");
  }
  return last;
}

async function readBody<T>(request: Request, read: Reader<T>): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw invalid("body");
  }
  return read(body, "body");
}

const changeDates: Readers<ChangeDates> = {
  date: readDate,
  revision: readRevision,
  scope: readScope,
};

export const readNewDraft = (request: Request) =>
  readBody(request, objectOf<NewDraft>({ fields: readFields }));

export const readSaveDraft = (request: Request) =>
  readBody(
    request,
    objectOf<SaveDraft>({
      changes: readChanges,
      date: orNull(readDate),
      ready: readBoolean,
      revision: orNull(readRevision),
      version: orNull(readId),
    }),
  );

export const readPublishDraft = (request: Request) =>
  readBody(
    request,
    objectOf<PublishDraft>({
      date: orNull(readDate),
      loseDates: readBoolean,
      revision: orNull(readRevision),
      scope: readScope,
      version: readId,
    }),
  );

export const readChangeDates = (request: Request) =>
  readBody(request, objectOf<ChangeDates>(changeDates));

export const readCancelDates = (request: Request) =>
  readBody(request, objectOf<CancelDates>({ ...changeDates, cancelled: readBoolean }));

export const readRestoreDates = (request: Request) =>
  readBody(request, objectOf<RestoreDates>({ revision: readRevision }));

/** Reads a query that has at most one of each of these names, and no others. */
export function readQuery<Name extends string>(
  request: Request,
  names: readonly Name[],
): Partial<Record<Name, string>> {
  const { searchParams } = new URL(request.url);
  const given = [...searchParams.keys()];
  const known: readonly string[] = names;
  if (given.some((name, index) => !known.includes(name) || given.indexOf(name) !== index)) {
    throw invalid("query");
  }
  return Object.fromEntries(searchParams) as Partial<Record<Name, string>>;
}

export const readQueryDate = (value: string | undefined, field: string): IsoDate =>
  readDate(value, field);

export const readSearch = (value: string | undefined): string =>
  readLine(TEXT_LIMITS.search)(value ?? "", "search").trim();

/** Where a page of past events stopped. */
export function readAfter(
  value: string | undefined,
): { readonly lastDay: IsoDate; readonly id: string } | undefined {
  if (value === undefined) {
    return undefined;
  }
  return { id: readId(value.slice(11), "after"), lastDay: readDate(value.slice(0, 10), "after") };
}
