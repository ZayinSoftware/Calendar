import { createModuleTable } from "@ekklesia/module-database/drizzle";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Calendar's own PostgreSQL tables (ADR 0001).
 *
 * Kept to pure Drizzle declarations, so Drizzle Kit can load this file; `./index.ts` derives the plain
 * metadata Core validates from these same objects.
 *
 * Dates and clock times are the church's own, with no offset and no zone (ADR 0002). Only a row's
 * history (`created_at` and the like) is an exact moment. No column holds an account identifier.
 */
const moduleTable = createModuleTable("calendar");

const churchDate = (name: string) => date(name, { mode: "string" });
const clockTime = (name: string) => time(name, { precision: 0, withTimezone: false });
const moment = (name: string) => timestamp(name, { mode: "date", withTimezone: true });

/** One event, for good: splitting, moving, cancelling, and repeating never change its id. */
export const events = moduleTable(
  "events",
  {
    id: uuid("id").primaryKey(),
    /** `draft` until it is first published, and `published` for good from then on. Only an event that
     * was never published can be `deleted` (ADR 0003), and it keeps its draft, so Undo can bring it
     * back. */
    state: text("state").notNull(),
    /** Raised by every published change and cancellation. */
    revision: integer("revision").notNull().default(1),
    /** The first and last day any of its dates touches, so a month is read without working out every
     * event. Both are null before it is published; a null last day alone means it never ends. */
    firstDay: churchDate("first_day"),
    lastDay: churchDate("last_day"),
    createdAt: moment("created_at").notNull().defaultNow(),
    updatedAt: moment("updated_at").notNull().defaultNow(),
    publishedAt: moment("published_at"),
    deletedAt: moment("deleted_at"),
    /** The draft that was published last, by its version, and the dates it was for. A page that never
     * heard the answer asks again, and only this tells its own publish from someone else's. */
    publishedDraft: uuid("published_draft"),
    publishedScope: text("published_scope"),
  },
  (table) => [
    index("calendar_events_days_idx").on(table.state, table.lastDay, table.firstDay),
    check("calendar_events_state_check", sql`${table.state} in ('draft', 'published', 'deleted')`),
    check("calendar_events_revision_check", sql`${table.revision} > 0`),
    check(
      "calendar_events_published_check",
      sql`${table.state} <> 'published' or (${table.publishedAt} is not null and ${table.firstDay} is not null)`,
    ),
    check(
      "calendar_events_draft_check",
      sql`${table.state} <> 'draft' or ${table.publishedAt} is null`,
    ),
    check(
      "calendar_events_deleted_check",
      sql`(${table.state} = 'deleted') = (${table.deletedAt} is not null)`,
    ),
    check(
      "calendar_events_published_stays_check",
      sql`${table.state} <> 'deleted' or ${table.publishedAt} is null`,
    ),
    check("calendar_events_days_check", sql`${table.lastDay} >= ${table.firstDay}`),
    check(
      "calendar_events_published_draft_check",
      sql`(${table.publishedDraft} is null) = (${table.publishedScope} is null)`,
    ),
    check(
      "calendar_events_published_scope_check",
      sql`${table.publishedScope} in ('this', 'following', 'all')`,
    ),
  ],
);

/** A stretch of an event's dates with one schedule and one set of details. Parts never overlap;
 * whatever writes them checks that under the event's lock (ADR 0001). */
export const eventParts = moduleTable(
  "event_parts",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** The part's first date, which is always one of its rule's dates. */
    startDate: churchDate("start_date").notNull(),
    /** The part's last date, worked out from its rule when it is written. Null: it never ends. */
    lastDate: churchDate("last_date"),
    /** The part of iCalendar's RRULE that ADR 0002 lists. Null: the part is one date. */
    rule: text("rule"),
    allDay: boolean("all_day").notNull(),
    startTime: clockTime("start_time"),
    /** Clock time from start to end: under a day for a timed event, whole days for an all-day one. */
    minutes: integer("minutes").notNull(),
    name: text("name").notNull(),
    place: text("place").notNull(),
    visibility: text("visibility").notNull(),
    details: text("details").notNull(),
    cancelled: boolean("cancelled").notNull().default(false),
    /** Always null since ADR 0003, which says why the column is still here. */
    deletedIn: integer("deleted_in"),
  },
  (table) => [
    // With `deleted_in` null, no two parts of an event start on one date.
    unique("calendar_event_parts_key")
      .on(table.eventId, table.startDate, table.deletedIn)
      .nullsNotDistinct(),
    check("calendar_event_parts_dates_check", sql`${table.lastDate} >= ${table.startDate}`),
    check(
      "calendar_event_parts_rule_check",
      sql`${table.rule} is not null or (${table.lastDate} is not null and ${table.lastDate} = ${table.startDate})`,
    ),
    check(
      "calendar_event_parts_time_check",
      sql`case when ${table.allDay} then ${table.startTime} is null and ${table.minutes} > 0 and ${table.minutes} % 1440 = 0 else ${table.startTime} is not null and ${table.minutes} between 0 and 1439 end`,
    ),
    check("calendar_event_parts_name_check", sql`length(btrim(${table.name})) > 0`),
    check(
      "calendar_event_parts_visibility_check",
      sql`${table.visibility} in ('public', 'internal')`,
    ),
  ],
);

/** What differs on one date. A null column is "as the part says". */
export const eventDates = moduleTable(
  "event_dates",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** The date the schedule gave this occurrence. With the event id, it names the occurrence for
     * good, even after `date` moves it. */
    originalDate: churchDate("original_date").notNull(),
    date: churchDate("date"),
    allDay: boolean("all_day"),
    startTime: clockTime("start_time"),
    minutes: integer("minutes"),
    name: text("name"),
    place: text("place"),
    visibility: text("visibility"),
    details: text("details"),
    /** False restores one date of a cancelled part. */
    cancelled: boolean("cancelled"),
    /** Always null since ADR 0003, as in `event_parts`. */
    deletedIn: integer("deleted_in"),
  },
  (table) => [
    primaryKey({ name: "calendar_event_dates_pk", columns: [table.eventId, table.originalDate] }),
    check(
      "calendar_event_dates_time_check",
      sql`case when ${table.allDay} is null then ${table.startTime} is null and ${table.minutes} is null when ${table.allDay} then ${table.startTime} is null and ${table.minutes} is not null and ${table.minutes} > 0 and ${table.minutes} % 1440 = 0 else ${table.startTime} is not null and ${table.minutes} is not null and ${table.minutes} between 0 and 1439 end`,
    ),
    check("calendar_event_dates_name_check", sql`length(btrim(${table.name})) > 0`),
    check(
      "calendar_event_dates_visibility_check",
      sql`${table.visibility} in ('public', 'internal')`,
    ),
  ],
);

/** An event's one draft, shared by everyone who may write: a new event, or changes to a published one. */
export const eventDrafts = moduleTable(
  "event_drafts",
  {
    eventId: uuid("event_id")
      .primaryKey()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Replaced by every save. A save or a publish names the version it saw. */
    version: uuid("version").notNull(),
    /** For changes to a published event: the original date they were opened from, and the event's
     * revision then. Both are null for a new event. */
    fromDate: churchDate("from_date"),
    fromRevision: integer("from_revision"),
    /** The changed fields, or every field of a new event. */
    changes: jsonb("changes").notNull(),
    ready: boolean("ready").notNull().default(false),
    createdAt: moment("created_at").notNull().defaultNow(),
    updatedAt: moment("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check(
      "calendar_event_drafts_from_check",
      sql`(${table.fromDate} is null) = (${table.fromRevision} is null)`,
    ),
    check("calendar_event_drafts_changes_check", sql`jsonb_typeof(${table.changes}) = 'object'`),
  ],
);
