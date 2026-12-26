import type { ModuleDrizzleDatabase } from "@ekklesia/module-database/drizzle";
import { and, desc, eq, gte, isNull, lte, or, type SQL, sql } from "drizzle-orm";
import { eventDates, eventDrafts, eventParts, events } from "../schema/tables.js";
import type { IsoDate } from "../shared/dates.js";
import {
  daysOf,
  type EventChanges,
  type EventDate,
  type EventPart,
  type EventTime,
  hasOverlap,
  type Schedule,
  type Visibility,
} from "../shared/event.js";

/** Reads and writes events. What a change means is `changes.ts`'s; what a caller may see is the
 * routes'. */

export type Database = Pick<ModuleDrizzleDatabase, "delete" | "insert" | "select" | "update">;

export interface StoredEvent {
  readonly id: string;
  readonly state: "draft" | "published" | "deleted";
  readonly revision: number;
  readonly lastDay: IsoDate | null;
  readonly schedule: Schedule;
  readonly draft: StoredDraft | null;
}

export interface StoredDraft {
  readonly version: string;
  readonly ready: boolean;
  readonly changes: EventChanges;
  readonly fromDate: IsoDate | null;
  readonly fromRevision: number | null;
}

/** A row as PostgreSQL writes it in JSON. */
interface TimeColumns {
  readonly all_day: boolean | null;
  readonly start_time: string | null;
  readonly minutes: number | null;
}

interface PartRow extends TimeColumns {
  readonly start_date: string;
  readonly last_date: string | null;
  readonly rule: string | null;
  readonly name: string;
  readonly place: string;
  readonly visibility: Visibility;
  readonly details: string;
  readonly cancelled: boolean;
  readonly deleted_in: number | null;
}

interface DateRow extends TimeColumns {
  readonly original_date: string;
  readonly date: string | null;
  readonly name: string | null;
  readonly place: string | null;
  readonly visibility: Visibility | null;
  readonly details: string | null;
  readonly cancelled: boolean | null;
  readonly deleted_in: number | null;
}

/** `18:30:00`, as PostgreSQL has it, is `18:30`. */
const readTime = (row: TimeColumns): EventTime => ({
  allDay: row.all_day === true,
  minutes: row.minutes ?? 0,
  start: row.start_time?.slice(0, 5) ?? null,
});

const readPart = (row: PartRow): EventPart => ({
  cancelled: row.cancelled,
  deletedIn: row.deleted_in,
  details: row.details,
  lastDate: row.last_date,
  name: row.name,
  place: row.place,
  rule: row.rule,
  startDate: row.start_date,
  time: readTime(row),
  visibility: row.visibility,
});

const readDate = (row: DateRow): EventDate => ({
  cancelled: row.cancelled,
  date: row.date,
  deletedIn: row.deleted_in,
  details: row.details,
  name: row.name,
  originalDate: row.original_date,
  place: row.place,
  time: row.all_day === null ? null : readTime(row),
  visibility: row.visibility,
});

const eventId = sql`${events}.id`;

/** One statement reads an event with everything that belongs to it, so it never sees half of someone
 * else's change. */
function selectEvents(database: Database) {
  return database
    .select({
      changes: eventDrafts.changes,
      dates:
        sql`(select coalesce(json_agg(d order by d.original_date), '[]') from ${eventDates} d where d.event_id = ${eventId})`.mapWith(
          (text: string) => (JSON.parse(text) as DateRow[]).map(readDate),
        ),
      fromDate: eventDrafts.fromDate,
      fromRevision: eventDrafts.fromRevision,
      id: events.id,
      lastDay: events.lastDay,
      parts:
        sql`(select coalesce(json_agg(p order by p.start_date), '[]') from ${eventParts} p where p.event_id = ${eventId})`.mapWith(
          (text: string) => (JSON.parse(text) as PartRow[]).map(readPart),
        ),
      ready: eventDrafts.ready,
      revision: events.revision,
      state: events.state,
      version: eventDrafts.version,
    })
    .from(events)
    .leftJoin(eventDrafts, eq(eventDrafts.eventId, events.id));
}

type Row = Awaited<ReturnType<typeof selectEvents>>[number];

const readEvent = (row: Row): StoredEvent => ({
  draft:
    row.version === null
      ? null
      : {
          changes: row.changes as EventChanges,
          fromDate: row.fromDate,
          fromRevision: row.fromRevision,
          ready: row.ready === true,
          version: row.version,
        },
  id: row.id,
  lastDay: row.lastDay,
  revision: row.revision,
  schedule: { dates: row.dates, parts: row.parts },
  state: row.state as StoredEvent["state"],
});

export async function loadEvent(database: Database, id: string): Promise<StoredEvent | undefined> {
  const [row] = await selectEvents(database).where(eq(events.id, id));
  return row === undefined ? undefined : readEvent(row);
}

/** Loads an event to change it. Whoever else wants to change it waits until this transaction ends. */
export async function lockEvent(
  transaction: Database,
  id: string,
): Promise<StoredEvent | undefined> {
  // Two statements on purpose: one that waited for the lock would still see the parts from before it.
  await transaction.select({ id: events.id }).from(events).where(eq(events.id, id)).for("update");
  return loadEvent(transaction, id);
}

/** Published events with a date on or after `from`, and on or before `to` when there is one. */
export async function loadBetween(
  database: Database,
  from: IsoDate,
  to?: IsoDate,
  search?: string,
): Promise<readonly StoredEvent[]> {
  const rows = await selectEvents(database).where(
    and(
      eq(events.state, "published"),
      or(isNull(events.lastDay), gte(events.lastDay, from)),
      to === undefined ? undefined : lte(events.firstDay, to),
      matches(search),
    ),
  );
  return rows.map(readEvent);
}

/** Published events whose last day is `today` or earlier, latest first. */
export async function loadEnded(
  database: Database,
  today: IsoDate,
  options: {
    readonly after?: { readonly lastDay: IsoDate; readonly id: string } | undefined;
    readonly limit: number;
    readonly search?: string | undefined;
  },
): Promise<readonly StoredEvent[]> {
  const { after } = options;
  const rows = await selectEvents(database)
    .where(
      and(
        eq(events.state, "published"),
        lte(events.lastDay, today),
        after === undefined
          ? undefined
          : sql`(${events.lastDay}, ${events.id}) < (${after.lastDay}::date, ${after.id}::uuid)`,
        matches(options.search),
      ),
    )
    .orderBy(desc(events.lastDay), desc(events.id))
    .limit(options.limit);
  return rows.map(readEvent);
}

export async function loadDrafts(database: Database): Promise<readonly StoredEvent[]> {
  const rows = await selectEvents(database).where(
    and(
      or(eq(events.state, "draft"), eq(events.state, "published")),
      sql`${eventDrafts.version} is not null`,
    ),
  );
  return rows.map(readEvent);
}

/** Events with these words in a name or a place, on any date they still have. */
function matches(search: string | undefined): SQL | undefined {
  if (search === undefined || search === "") {
    return undefined;
  }
  const words = `%${search.replace(/[\\%_]/gu, "\\$&")}%`;
  const inTable = (table: typeof eventParts | typeof eventDates) =>
    sql`exists (select 1 from ${table} t where t.event_id = ${eventId} and t.deleted_in is null and (t.name ilike ${words} or t.place ilike ${words}))`;
  return or(inTable(eventParts), inTable(eventDates));
}

/** Whether it was new. An event that has this id already is left as it is. */
export async function insertDraftEvent(transaction: Database, id: string): Promise<boolean> {
  const inserted = await transaction
    .insert(events)
    .values({ id, state: "draft" })
    .onConflictDoNothing()
    .returning({ id: events.id });
  return inserted.length > 0;
}

/** Writes an event's schedule and its next revision, in the transaction that locked it. The event is
 * deleted when no date is left. */
export async function saveSchedule(
  transaction: Database,
  id: string,
  revision: number,
  schedule: Schedule,
): Promise<void> {
  if (hasOverlap(schedule)) {
    // Never a caller's doing. Better to refuse the change than to keep an event with a date twice.
    throw new Error("Two parts of an event overlap.");
  }
  const days = daysOf(schedule);
  await transaction
    .update(events)
    .set({
      deletedAt: days === undefined ? sql`now()` : null,
      publishedAt: sql`coalesce(${events.publishedAt}, now())`,
      revision,
      state: days === undefined ? "deleted" : "published",
      updatedAt: sql`now()`,
      ...(days === undefined ? {} : { firstDay: days.first, lastDay: days.last }),
    })
    .where(eq(events.id, id));

  await transaction.delete(eventParts).where(eq(eventParts.eventId, id));
  await transaction
    .insert(eventParts)
    .values(
      schedule.parts.map(({ time, ...part }) => ({ ...part, ...timeColumns(time), eventId: id })),
    );
  await transaction.delete(eventDates).where(eq(eventDates.eventId, id));
  if (schedule.dates.length > 0) {
    await transaction.insert(eventDates).values(
      schedule.dates.map(({ time, ...date }) => ({
        ...date,
        ...(time === null ? { allDay: null, minutes: null, startTime: null } : timeColumns(time)),
        eventId: id,
      })),
    );
  }
}

const timeColumns = ({ allDay, minutes, start }: EventTime) => ({
  allDay,
  minutes,
  startTime: start,
});

export async function saveDraft(
  transaction: Database,
  id: string,
  draft: StoredDraft,
): Promise<void> {
  await transaction
    .insert(eventDrafts)
    .values({ ...draft, eventId: id })
    .onConflictDoUpdate({
      set: { ...draft, updatedAt: sql`now()` },
      target: eventDrafts.eventId,
    });
}

export async function deleteDraft(transaction: Database, id: string): Promise<void> {
  await transaction.delete(eventDrafts).where(eq(eventDrafts.eventId, id));
}

/** Deletes an event that was never published, or brings it back. Its draft stays beside it. */
export async function setDraftDeleted(
  transaction: Database,
  id: string,
  deleted: boolean,
): Promise<void> {
  await transaction
    .update(events)
    .set({
      deletedAt: deleted ? sql`now()` : null,
      state: deleted ? "deleted" : "draft",
      updatedAt: sql`now()`,
    })
    .where(eq(events.id, id));
}
