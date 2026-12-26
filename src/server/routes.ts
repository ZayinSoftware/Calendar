import { randomUUID } from "node:crypto";
import { moduleDrizzle } from "@ekklesia/module-database/drizzle";
import type { ModuleHttpRouteRegistrar, ModuleRouteHandlerContext } from "@ekklesia/module-sdk";
import type {
  ChangeDates,
  Changed,
  Church,
  DraftAnswer,
  DraftsAnswer,
  EventAnswer,
  EventsAnswer,
  OccurrencesAnswer,
  PublishDraft,
  SaveDraft,
  ShownOccurrence,
} from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import {
  compareOccurrences,
  daysBetween,
  type EventChanges,
  type EventFields,
  fieldsOn,
  hasManyDates,
  lastOccurrence,
  nearestDate,
  nextOccurrence,
  type Occurrence,
  occurrenceOn,
  occurrencesBetween,
  repeatFrom,
  type Schedule,
  sameTime,
  scheduleOf,
  withChanges,
} from "../shared/event.js";
import { monthOf, rangeOf } from "../shared/month.js";
import { applyChanges, deleteDates, restoreDates, setCancelled } from "./changes.js";
import { type ChurchClock, churchClock } from "./clock.js";
import { CalendarError } from "./errors.js";
import {
  lastDateFor,
  readAfter,
  readCancelDates,
  readChangeDates,
  readFields,
  readId,
  readNewDraft,
  readPublishDraft,
  readQuery,
  readQueryDate,
  readRestoreDates,
  readSaveDraft,
  readSearch,
} from "./requests.js";
import {
  type Database,
  deleteDraft,
  insertDraftEvent,
  loadBetween,
  loadDrafts,
  loadEnded,
  loadEvent,
  lockEvent,
  type StoredDraft,
  type StoredEvent,
  saveDraft,
  saveSchedule,
  setDraftDeleted,
} from "./store.js";

const READ = "calendar.events.read";
const WRITE = "calendar.events.write";
const PUBLISH = "calendar.events.publish";

const MAX_DAYS = 62;
const PAGE = 50;
/** Room for the longest description, with every character escaped. */
const BODY_BYTES = 64 * 1024;

type Context = ModuleRouteHandlerContext;
type Handler<T> = (request: Request, context: Context) => Promise<T>;

/** Answers with JSON, and turns Calendar's own refusals into theirs. */
const answer =
  <T>(handler: Handler<T>) =>
  async (request: Request, context: Context): Promise<Response> => {
    try {
      return Response.json(await handler(request, context));
    } catch (error) {
      if (error instanceof CalendarError) {
        return error.toResponse();
      }
      throw error;
    }
  };

const clockOf = (context: Context): ChurchClock =>
  churchClock(context.config.getString("timezone"));

const churchOf = ({ timezoneKnown, today }: ChurchClock): Church => ({ timezoneKnown, today });

const databaseOf = (context: Context) => moduleDrizzle(context.services.database);

const eventIdOf = (context: Context): string => {
  try {
    return readId(context.params.eventId, "eventId");
  } catch {
    // An address that names nothing is the same as one that names something that is gone.
    throw new CalendarError("CALENDAR_NOT_FOUND");
  }
};

/** Descriptions can be long, and only an open event shows one. */
function shown(event: StoredEvent, { details: _, ...occurrence }: Occurrence): ShownOccurrence {
  return {
    ...occurrence,
    eventId: event.id,
    rule: fieldsOn(event.schedule, occurrence.originalDate)?.rule ?? null,
  };
}

/** An event as it looks from `date`, or from the nearest date it still has. */
function viewEvent(event: StoredEvent, date: IsoDate): EventAnswer | null {
  const originalDate = nearestDate(event.schedule, date);
  if (originalDate === undefined) {
    return null;
  }
  const fields = fieldsOn(event.schedule, originalDate);
  const occurrence = occurrenceOn(event.schedule, originalDate);
  if (fields === undefined || occurrence === undefined) {
    return null;
  }
  return {
    cancelled: occurrence.cancelled,
    fields,
    id: event.id,
    manyDates: hasManyDates(event.schedule),
    originalDate,
    revision: event.revision,
  };
}

/** What someone who may write sees: the published event, and the draft beside it. A draft opens on the
 * date its changes were made from. */
function viewDraft(event: StoredEvent, date: IsoDate): DraftAnswer {
  const { draft, id, state } = event;
  if (draft === null) {
    return { draft, event: state === "published" ? viewEvent(event, date) : null, id };
  }
  const { fromDate, ...shown } = draft;
  return {
    draft: shown,
    event: state === "published" ? viewEvent(event, fromDate ?? date) : null,
    id,
  };
}

/** Leaves out changes that change nothing, so a draft holds only what is different. */
function realChanges(event: EventAnswer, changes: EventChanges): EventChanges {
  const { fields, originalDate } = event;
  const { date, details, name, place, rule, time, visibility } = changes;
  const moved: EventChanges = date === undefined || date === fields.date ? {} : { date };
  return {
    ...moved,
    ...(details === undefined || details === fields.details ? {} : { details }),
    ...(name === undefined || name === fields.name ? {} : { name }),
    ...(place === undefined || place === fields.place ? {} : { place }),
    ...(rule === undefined || rule === withChanges(fields, originalDate, moved).rule
      ? {}
      : { rule }),
    ...(time === undefined || sameTime(time, fields.time) ? {} : { time }),
    ...(visibility === undefined || visibility === fields.visibility ? {} : { visibility }),
  };
}

/** Text as it is published, without the spaces left around it. */
function trimmed(changes: EventChanges): EventChanges {
  return Object.fromEntries(
    Object.entries(changes).map(([field, value]) => [
      field,
      typeof value === "string" ? value.trim() : value,
    ]),
  );
}

async function readOccurrences(request: Request, context: Context): Promise<OccurrencesAnswer> {
  const query = readQuery(request, ["from", "to"]);
  const clock = clockOf(context);
  const { from, to } =
    query.from === undefined && query.to === undefined
      ? rangeOf(monthOf(clock.today))
      : { from: readQueryDate(query.from, "from"), to: readQueryDate(query.to, "to") };
  if (to < from || daysBetween(from, to) >= MAX_DAYS) {
    throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "to" });
  }
  const events = await loadBetween(databaseOf(context), from, to);
  return {
    church: churchOf(clock),
    occurrences: events
      .flatMap((event) =>
        occurrencesBetween(event.schedule, from, to).map((occurrence) => shown(event, occurrence)),
      )
      .sort(compareOccurrences),
  };
}

async function readEvents(request: Request, context: Context): Promise<EventsAnswer> {
  const query = readQuery(request, ["after", "list", "search"]);
  const search = readSearch(query.search);
  const clock = clockOf(context);
  const church = churchOf(clock);
  const upcoming = ({ schedule }: StoredEvent) =>
    nextOccurrence(schedule, clock.today, (occurrence) => !clock.isOver(occurrence));

  if (query.list === "upcoming" && query.after === undefined) {
    const found = await loadBetween(databaseOf(context), clock.today, undefined, search);
    const events = found
      .flatMap((event) => {
        const occurrence = upcoming(event);
        return occurrence === undefined ? [] : [{ event, occurrence }];
      })
      .sort((a, b) => compareOccurrences(a.occurrence, b.occurrence));
    return {
      church,
      events: events.map(({ event, occurrence }) => shown(event, occurrence)),
      next: null,
    };
  }

  if (query.list !== "past") {
    throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "list" });
  }
  const found = await loadEnded(databaseOf(context), clock.today, {
    after: readAfter(query.after),
    limit: PAGE + 1,
    search,
  });
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  return {
    church,
    events: page.flatMap((event) => {
      // Something that ends later today is still coming up.
      const occurrence = upcoming(event) === undefined ? lastOccurrence(event.schedule) : undefined;
      return occurrence === undefined ? [] : [shown(event, occurrence)];
    }),
    next: found.length > PAGE && last !== undefined ? `${last.lastDay}_${last.id}` : null,
  };
}

/** The date a page asked to open, or today. */
function dateAsked(request: Request, context: Context): IsoDate {
  const { date } = readQuery(request, ["date"]);
  return date === undefined ? clockOf(context).today : readQueryDate(date, "date");
}

async function readEvent(request: Request, context: Context): Promise<EventAnswer> {
  const date = dateAsked(request, context);
  const event = await loadEvent(databaseOf(context), eventIdOf(context));
  // Someone who may only read learns nothing about a draft, not even that there is one.
  const view = event?.state === "published" ? viewEvent(event, date) : null;
  if (view === null) {
    throw new CalendarError("CALENDAR_NOT_FOUND");
  }
  return view;
}

async function readDrafts(_request: Request, context: Context): Promise<DraftsAnswer> {
  const { today } = clockOf(context);
  const drafts = (await loadDrafts(databaseOf(context))).flatMap((event) => {
    const { draft, event: published } = viewDraft(event, today);
    if (draft === null) {
      return [];
    }
    const fields =
      published === null
        ? (draft.changes as EventFields)
        : withChanges(published.fields, published.originalDate, draft.changes);
    return [{ fields, id: event.id, published: published !== null, ready: draft.ready }];
  });
  const key = ({ fields }: (typeof drafts)[number]) => `${fields.date} ${fields.time.start ?? ""}`;
  return { drafts: drafts.sort((a, b) => (key(a) < key(b) ? -1 : 1)) };
}

async function readDraft(request: Request, context: Context): Promise<DraftAnswer> {
  const date = dateAsked(request, context);
  const event = await loadEvent(databaseOf(context), eventIdOf(context));
  if (event === undefined || event.state === "deleted") {
    throw new CalendarError("CALENDAR_NOT_FOUND");
  }
  return viewDraft(event, date);
}

async function createDraft(request: Request, context: Context): Promise<DraftAnswer> {
  const { fields } = await readNewDraft(request);
  lastDateFor(fields);
  const id = randomUUID();
  const draft = { changes: fields, fromRevision: null, ready: false, version: randomUUID() };
  await databaseOf(context).transaction(async (transaction) => {
    await insertDraftEvent(transaction, id);
    await saveDraft(transaction, id, { ...draft, fromDate: null });
  });
  return { draft, event: null, id };
}

/** Runs a change on one event that nobody else can change meanwhile. */
function changeEvent<T>(
  context: Context,
  change: (event: StoredEvent, transaction: Database) => Promise<T>,
): Promise<T> {
  const id = eventIdOf(context);
  return databaseOf(context).transaction(async (transaction) => {
    const event = await lockEvent(transaction, id);
    if (event === undefined) {
      throw new CalendarError("CALENDAR_NOT_FOUND");
    }
    return change(event, transaction);
  });
}

/** Refuses a save or a publish from an older copy of the draft, and hands over the newest. */
function requireVersion(event: StoredEvent, version: string | null, date: IsoDate): void {
  if ((event.draft?.version ?? null) !== version) {
    throw new CalendarError("CALENDAR_DRAFT_CHANGED", { current: viewDraft(event, date) });
  }
}

function requireRevision(event: StoredEvent, revision: number | null, date: IsoDate): void {
  if (event.revision !== revision) {
    throw new CalendarError("CALENDAR_EVENT_CHANGED", { current: viewDraft(event, date) });
  }
}

function requireName(name: string): void {
  if (name.trim() === "") {
    throw new CalendarError("CALENDAR_NAME_REQUIRED");
  }
}

async function putDraft(request: Request, context: Context): Promise<DraftAnswer> {
  const save = await readSaveDraft(request);
  const { today } = clockOf(context);
  return changeEvent(context, async (event, transaction) => {
    if (event.state === "deleted") {
      throw new CalendarError("CALENDAR_NOT_FOUND");
    }
    requireVersion(event, save.version, save.date ?? today);
    const draft = event.state === "draft" ? newDraft(save) : changedDraft(event, save);
    if (draft === null) {
      await deleteDraft(transaction, event.id);
    } else {
      await saveDraft(transaction, event.id, draft);
    }
    return viewDraft({ ...event, draft }, save.date ?? today);
  });
}

/** A draft of an event that was never published has every field. */
function newDraft({ changes, ready }: SaveDraft): StoredDraft {
  const fields = readFields(changes, "changes");
  lastDateFor(fields);
  requireNameWhenReady(fields, ready);
  return { changes: fields, fromDate: null, fromRevision: null, ready, version: randomUUID() };
}

/** A draft of changes to a published event, or null when nothing is left to change. */
function changedDraft(event: StoredEvent, save: SaveDraft): StoredDraft | null {
  const { date, ready, revision } = save;
  const shown = date === null ? null : viewEvent(event, date);
  if (shown === null || revision === null || revision > event.revision) {
    throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "date" });
  }
  const changes = realChanges(shown, save.changes);
  const next = withChanges(shown.fields, shown.originalDate, changes);
  requireRepeat(shown.fields, shown.originalDate, next);
  requireNameWhenReady(next, ready);
  return Object.keys(changes).length === 0
    ? null
    : {
        changes,
        fromDate: shown.originalDate,
        fromRevision: revision,
        ready,
        version: randomUUID(),
      };
}

/** A draft may still lack a name, until it is marked ready. */
function requireNameWhenReady({ name }: EventFields, ready: boolean): void {
  if (ready) {
    requireName(name);
  }
}

/** Even a draft has a schedule that works. */
function requireRepeat(shown: EventFields, originalDate: IsoDate, next: EventFields): void {
  if (repeatFrom(shown, originalDate, next) === undefined) {
    throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "rule" });
  }
}

/** Deletes a draft. An event that was never published goes with it, and can come back; the changes to a
 * published event are simply dropped. */
function discardDraft(request: Request, context: Context): Promise<{ readonly deleted: true }> {
  const version = readId(readQuery(request, ["version"]).version, "version");
  return changeEvent(context, async (event, transaction) => {
    if (event.state === "deleted") {
      throw new CalendarError("CALENDAR_NOT_FOUND");
    }
    requireVersion(event, version, clockOf(context).today);
    if (event.state === "draft") {
      await setDraftDeleted(transaction, event.id, true);
    } else {
      await deleteDraft(transaction, event.id);
    }
    return { deleted: true };
  });
}

function restoreDraft(_request: Request, context: Context): Promise<DraftAnswer> {
  return changeEvent(context, async (event, transaction) => {
    if (event.state !== "deleted" || event.schedule.parts.length > 0) {
      throw new CalendarError("CALENDAR_NOT_FOUND");
    }
    await setDraftDeleted(transaction, event.id, false);
    return viewDraft({ ...event, state: "draft" }, clockOf(context).today);
  });
}

/** Writes a new revision, and answers with the event as it now looks from `date`. */
async function saveRevision(
  event: StoredEvent,
  schedule: Schedule,
  date: IsoDate,
  transaction: Database,
): Promise<Changed> {
  const revision = event.revision + 1;
  await saveSchedule(transaction, event.id, revision, schedule);
  return { event: viewEvent({ ...event, revision, schedule }, date), revision };
}

async function publishDraft(request: Request, context: Context): Promise<Changed> {
  const publish = await readPublishDraft(request);
  return changeEvent(context, async (event, transaction) => {
    if (event.state === "deleted") {
      throw new CalendarError("CALENDAR_NOT_FOUND");
    }
    requireVersion(event, publish.version, publish.date ?? clockOf(context).today);
    const changes = trimmed(event.draft?.changes ?? {});
    if (changes.name !== undefined) {
      requireName(changes.name);
    }
    const { date, schedule } =
      event.state === "draft"
        ? publishNew(changes as EventFields)
        : publishChanges(event, changes, publish);
    await deleteDraft(transaction, event.id);
    return saveRevision(event, schedule, date, transaction);
  });
}

interface Published {
  readonly date: IsoDate;
  readonly schedule: Schedule;
}

function publishNew(fields: EventFields): Published {
  return { date: fields.date, schedule: scheduleOf(fields, lastDateFor(fields)) };
}

function publishChanges(
  event: StoredEvent,
  changes: EventChanges,
  { date, loseDates, revision, scope }: PublishDraft,
): Published {
  if (date === null) {
    throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "date" });
  }
  requireRevision(event, revision, date);
  const shown = fieldsOn(event.schedule, date);
  if (shown === undefined) {
    throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "date" });
  }
  requireRepeat(shown, date, withChanges(shown, date, changes));
  const all = hasManyDates(event.schedule) ? scope : "all";
  const applied = applyChanges(event.schedule, date, changes, all);
  if ("tooEarly" in applied) {
    throw new CalendarError("CALENDAR_DATE_TOO_EARLY", { date: applied.tooEarly });
  }
  if ("refused" in applied) {
    throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "scope" });
  }
  if (applied.lost.length > 0 && !loseDates) {
    throw new CalendarError("CALENDAR_DATES_LOST", { dates: applied.lost });
  }
  return applied;
}

/** Changes some of a published event's dates without a draft. */
function changeDates(
  context: Context,
  { date, revision, scope }: ChangeDates,
  change: (schedule: Schedule, scope: ChangeDates["scope"], revision: number) => Schedule,
): Promise<Changed> {
  return changeEvent(context, async (event, transaction) => {
    if (event.state !== "published") {
      throw new CalendarError("CALENDAR_NOT_FOUND");
    }
    requireRevision(event, revision, date);
    if (occurrenceOn(event.schedule, date) === undefined) {
      throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "date" });
    }
    const all = hasManyDates(event.schedule) ? scope : "all";
    const schedule = change(event.schedule, all, event.revision + 1);
    return saveRevision(event, schedule, date, transaction);
  });
}

async function cancelEvent(request: Request, context: Context): Promise<Changed> {
  const { cancelled, ...dates } = await readCancelDates(request);
  return changeDates(context, dates, (schedule, scope) =>
    setCancelled(schedule, dates.date, scope, cancelled),
  );
}

async function deleteEvent(request: Request, context: Context): Promise<Changed> {
  const dates = await readChangeDates(request);
  return changeDates(context, dates, (schedule, scope, revision) =>
    deleteDates(schedule, dates.date, scope, revision),
  );
}

async function restoreEvent(request: Request, context: Context): Promise<Changed> {
  const { revision } = await readRestoreDates(request);
  const { today } = clockOf(context);
  return changeEvent(context, async (event, transaction) => {
    if (event.schedule.parts.length === 0) {
      throw new CalendarError("CALENDAR_NOT_FOUND");
    }
    // Undo is for the last thing that happened. After another change there is no telling what it means.
    requireRevision(event, revision, today);
    const schedule = restoreDates(event.schedule, revision);
    if (schedule === undefined) {
      throw new CalendarError("CALENDAR_INVALID_REQUEST", { field: "revision" });
    }
    return saveRevision(event, schedule, today, transaction);
  });
}

export function registerRoutes(http: ModuleHttpRouteRegistrar): void {
  const read = <T>(path: string, permission: string, handler: Handler<T>) =>
    http.route({ handler: answer(handler), maxBodyBytes: 0, method: "GET", path, permission });
  const write = <T>(
    method: "POST" | "PUT",
    path: string,
    permission: string,
    handler: Handler<T>,
  ) => http.route({ handler: answer(handler), maxBodyBytes: BODY_BYTES, method, path, permission });

  read("/occurrences", READ, readOccurrences);
  read("/events", READ, readEvents);
  read("/events/:eventId", READ, readEvent);

  read("/drafts", WRITE, readDrafts);
  read("/drafts/:eventId", WRITE, readDraft);
  write("POST", "/drafts", WRITE, createDraft);
  write("PUT", "/drafts/:eventId", WRITE, putDraft);
  http.route({
    handler: answer(discardDraft),
    maxBodyBytes: 0,
    method: "DELETE",
    path: "/drafts/:eventId",
    permission: WRITE,
  });
  write("POST", "/drafts/:eventId/restore", WRITE, restoreDraft);

  write("POST", "/events/:eventId/publish", PUBLISH, publishDraft);
  write("POST", "/events/:eventId/cancel", PUBLISH, cancelEvent);
  write("POST", "/events/:eventId/delete", PUBLISH, deleteEvent);
  write("POST", "/events/:eventId/restore", PUBLISH, restoreEvent);
}
