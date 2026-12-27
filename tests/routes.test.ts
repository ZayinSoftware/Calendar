import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Changed,
  DraftAnswer,
  DraftsAnswer,
  EventAnswer,
  EventsAnswer,
  OccurrencesAnswer,
} from "../src/shared/api.js";
import type { EventFields } from "../src/shared/event.js";
import { type Ask, type Level, openCalendar } from "./support/calendar.js";
import { openTestDatabase, type TestDatabase } from "./support/database.js";

/** Calendar's routes on a real PostgreSQL, behind the permissions its manifest declares. */

let database: TestDatabase;
let ask: Ask;

beforeAll(async () => {
  database = await openTestDatabase();
  ({ ask } = await openCalendar(database.executor));
});

afterAll(() => database.close());

beforeEach(() => {
  // Saturday, 26 December 2026, 4 PM in Chicago.
  vi.useFakeTimers({ now: new Date("2026-12-26T22:00:00Z"), toFake: ["Date"] });
});

afterEach(async () => {
  vi.useRealTimers();
  await database.sql("delete from calendar_events");
});

const WEDNESDAYS = "FREQ=WEEKLY;BYDAY=WE;WKST=SU";
const youthNight: EventFields = {
  date: "2026-12-30",
  details: "Games and small groups.",
  name: "Youth Night",
  place: "Fellowship Hall",
  rule: WEDNESDAYS,
  time: { allDay: false, minutes: 90, start: "18:30" },
  visibility: "public",
};

async function draft(fields: Partial<EventFields> = {}): Promise<DraftAnswer> {
  const { body, status } = await ask<DraftAnswer>("write", "POST", "drafts", {
    fields: { ...youthNight, ...fields },
    id: randomUUID(),
  });
  expect(status).toBe(200);
  return body;
}

async function publish(
  { draft: saved, event, id }: DraftAnswer,
  options: Record<string, unknown> = {},
) {
  return ask<Changed & { code?: string }>("publish", "POST", `events/${id}/publish`, {
    date: saved?.fromDate ?? null,
    loseDates: false,
    revision: event?.revision ?? null,
    scope: "all",
    version: saved?.version,
    ...options,
  });
}

async function published(fields: Partial<EventFields> = {}): Promise<EventAnswer> {
  const { body, status } = await publish(await draft(fields));
  expect(status).toBe(200);
  if (body.event === null) {
    throw new Error("Nothing was published.");
  }
  return body.event;
}

/** Saves changes to a published event as a draft, opened on `date`. */
async function change(id: string, date: string, changes: Partial<EventFields>, more = {}) {
  const { body: now } = await ask<DraftAnswer>("write", "GET", `drafts/${id}?date=${date}`);
  return ask<DraftAnswer & { code?: string; current?: DraftAnswer }>(
    "write",
    "PUT",
    `drafts/${id}`,
    {
      changes,
      date,
      ready: false,
      revision: now.event?.revision,
      version: now.draft?.version ?? null,
      ...more,
    },
  );
}

const month = async (level: Level = "read") =>
  (await ask<OccurrencesAnswer>(level, "GET", "occurrences?from=2026-12-27&to=2027-02-06")).body
    .occurrences;

describe("a new event", () => {
  it("is made once, however often its page has to ask", async () => {
    const first = await draft();
    const again = await ask<{ code: string; current: DraftAnswer }>("write", "POST", "drafts", {
      fields: { ...youthNight, name: "Typed since" },
      id: first.id,
    });
    expect(again).toMatchObject({
      body: { code: "CALENDAR_DRAFT_CHANGED", current: first },
      status: 409,
    });
    expect((await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts).toHaveLength(1);
  });

  it("is a draft that only writers can see, until it is published", async () => {
    const saved = await draft();
    expect(saved).toMatchObject({ draft: { changes: youthNight, ready: false }, event: null });

    // Someone who may only read learns nothing: not in the month, the list, or at its own address.
    expect(await month()).toEqual([]);
    expect((await ask<EventsAnswer>("read", "GET", "events?list=upcoming")).body.events).toEqual(
      [],
    );
    const hidden = await ask("read", "GET", `events/${saved.id}`);
    const nothing = await ask("read", "GET", `events/${randomUUID()}`);
    expect(hidden).toEqual(nothing);
    expect(hidden.status).toBe(404);
    expect((await ask("read", "GET", `drafts/${saved.id}`)).status).toBe(403);
    expect((await ask("read", "GET", "drafts")).status).toBe(403);

    expect((await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts).toEqual([
      {
        fields: youthNight,
        id: saved.id,
        published: false,
        ready: false,
        version: saved.draft?.version,
      },
    ]);

    const { body, status } = await publish(saved);
    expect(status).toBe(200);
    expect(body.event).toEqual({
      cancelled: false,
      fields: youthNight,
      id: saved.id,
      manyDates: true,
      originalDate: "2026-12-30",
      revision: 2,
    });
    expect((await month()).map(({ date, eventId, name }) => [date, eventId, name])).toEqual(
      ["2026-12-30", "2027-01-06", "2027-01-13", "2027-01-20", "2027-01-27", "2027-02-03"].map(
        (date) => [date, saved.id, "Youth Night"],
      ),
    );
    expect((await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts).toEqual([]);
    expect(await ask("read", "GET", `events/${saved.id}?date=2027-01-13`)).toMatchObject({
      body: { fields: { ...youthNight, date: "2027-01-13" }, originalDate: "2027-01-13" },
      status: 200,
    });
  });

  it("can be saved without a name, but not published or marked ready", async () => {
    const saved = await draft({ name: "  " });
    expect(await publish(saved)).toMatchObject({
      body: { code: "CALENDAR_NAME_REQUIRED" },
      status: 422,
    });
    const save = { changes: youthNight, date: null, revision: null, version: saved.draft?.version };
    const unnamed = { ...save, changes: { ...youthNight, name: "" }, ready: true };
    expect((await ask("write", "PUT", `drafts/${saved.id}`, unnamed)).status).toBe(422);
    const ready = await ask<DraftAnswer>("write", "PUT", `drafts/${saved.id}`, {
      ...save,
      ready: true,
    });
    expect(ready.body.draft).toMatchObject({ changes: youthNight, ready: true });
  });

  it("is published without the spaces around its words", async () => {
    const event = await published({ details: "\nBring a friend.\n", name: " Youth Night " });
    expect(event.fields).toMatchObject({ details: "Bring a friend.", name: "Youth Night" });
  });

  it("can be deleted, and brought back", async () => {
    const saved = await draft();
    const address = `drafts/${saved.id}`;
    const version = saved.draft?.version;
    expect((await ask("write", "DELETE", `${address}?version=${version}`)).status).toBe(200);
    expect((await ask("write", "GET", address)).status).toBe(404);
    expect((await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts).toEqual([]);
    expect((await publish(saved)).status).toBe(404);

    expect(await ask("write", "POST", `${address}/restore`)).toEqual({ body: saved, status: 200 });
    expect((await ask("write", "GET", address)).body).toEqual(saved);
  });
});

describe("two people and one draft", () => {
  it("refuses a save from an older copy, and hands over the newest", async () => {
    const saved = await draft();
    const save = (name: string) =>
      ask<DraftAnswer & { current: DraftAnswer }>("write", "PUT", `drafts/${saved.id}`, {
        changes: { ...youthNight, name },
        date: null,
        ready: false,
        revision: null,
        version: saved.draft?.version,
      });
    const first = await save("Youth Group");
    const second = await save("Teen Night");
    expect(first.status).toBe(200);
    expect(second).toMatchObject({ body: { code: "CALENDAR_DRAFT_CHANGED" }, status: 409 });
    expect(second.body.current).toEqual(first.body);
    expect((await ask("write", "GET", `drafts/${saved.id}`)).body).toEqual(first.body);
  });

  it("never publishes or deletes a draft that is not the one on screen", async () => {
    const saved = await draft();
    const old = { ...saved, draft: { ...saved.draft, version: randomUUID() } } as DraftAnswer;
    expect(await publish(old)).toMatchObject({ body: { current: saved }, status: 409 });
    expect(
      (await ask("write", "DELETE", `drafts/${saved.id}?version=${old.draft?.version}`)).status,
    ).toBe(409);
  });

  it("never deletes the changes made since an event was published, for one from before", async () => {
    const before = await draft();
    const { status } = await publish(before);
    expect(status).toBe(200);
    await change(before.id, "2027-01-06", { place: "Gym" });
    const deleted = await ask(
      "write",
      "DELETE",
      `drafts/${before.id}?version=${before.draft?.version}`,
    );
    expect(deleted).toMatchObject({ body: { code: "CALENDAR_DRAFT_CHANGED" }, status: 409 });
    expect((await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts).toHaveLength(1);
  });

  it("gives the second person who starts changing a published event the first one's draft", async () => {
    const { id } = await published();
    const first = await change(id, "2027-01-06", { place: "Gym" });
    const second = await change(id, "2027-01-06", { name: "Teen Night" }, { version: null });
    expect(second).toMatchObject({ body: { code: "CALENDAR_DRAFT_CHANGED" }, status: 409 });
    expect(second.body.current).toEqual(first.body);
  });
});

describe("changing a published event", () => {
  it("shows readers nothing until it is published", async () => {
    const { id } = await published();
    const before = await month();
    const saved = await change(id, "2027-01-06", { place: "Gym" }, { ready: true });
    expect(saved.body).toMatchObject({
      draft: { changes: { place: "Gym" }, fromRevision: 2, ready: true },
      event: { fields: { place: "Fellowship Hall" }, originalDate: "2027-01-06", revision: 2 },
    });
    expect(await month()).toEqual(before);
    const seen = await ask("read", "GET", `events/${id}?date=2027-01-06`);
    expect(JSON.stringify(seen.body)).not.toContain("Gym");

    const { drafts } = (await ask<DraftsAnswer>("write", "GET", "drafts")).body;
    expect(drafts).toEqual([
      {
        fields: { ...youthNight, date: "2027-01-06", place: "Gym" },
        id,
        published: true,
        ready: true,
        version: expect.any(String),
      },
    ]);
  });

  it("opens a draft on the date it was made from", async () => {
    const { id } = await published();
    await change(id, "2027-01-20", { place: "Gym" });
    const { body } = await ask<DraftAnswer>("write", "GET", `drafts/${id}?date=2027-02-03`);
    expect(body.event?.originalDate).toBe("2027-01-20");
  });

  it("keeps only what is different, and no draft when nothing is", async () => {
    const { fields, id } = await published();
    const same = await change(id, "2026-12-30", { ...fields, place: "Gym" });
    expect(same.body.draft?.changes).toEqual({ place: "Gym" });
    // The rule that comes with moving to Thursday is not a change of its own.
    const moved = { date: "2026-12-31", rule: "FREQ=WEEKLY;BYDAY=TH;WKST=SU" };
    expect((await change(id, "2026-12-30", moved)).body.draft?.changes).toEqual({
      date: "2026-12-31",
    });
    expect((await change(id, "2026-12-30", fields)).body.draft).toBeNull();
    expect((await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts).toEqual([]);
  });

  it.each([
    ["this", ["Fellowship Hall", "Fellowship Hall", "Gym", "Fellowship Hall"]],
    ["following", ["Fellowship Hall", "Fellowship Hall", "Gym", "Gym"]],
    ["all", ["Gym", "Gym", "Gym", "Gym"]],
  ])("is published to %s", async (scope, places) => {
    const { id } = await published({ rule: `${WEDNESDAYS};COUNT=4` });
    const { body: saved } = await change(id, "2027-01-13", { place: "Gym" });
    const { body } = await publish(saved, { scope });
    expect(body).toMatchObject({ event: { fields: { place: "Gym" }, id }, revision: 3 });
    expect((await month()).map(({ eventId, place }) => [eventId, place])).toEqual(
      places.map((place) => [id, place]),
    );
  });

  it("names the single dates that lose their changes, and publishes once that is seen", async () => {
    const { id } = await published();
    const one = await change(id, "2027-01-20", { name: "Movie Night" });
    await publish(one.body, { scope: "this" });
    const { body: moved } = await change(id, "2027-01-06", { date: "2027-01-07" });
    expect(await publish(moved)).toMatchObject({
      body: { code: "CALENDAR_DATES_LOST", dates: ["2027-01-20"] },
      status: 409,
    });
    expect((await month()).map(({ name }) => name)).toContain("Movie Night");
    const done = await publish(moved, { loseDates: true });
    expect(done.body.event).toMatchObject({
      fields: { date: "2027-01-07", rule: "FREQ=WEEKLY;BYDAY=TH;WKST=SU" },
      originalDate: "2027-01-07",
    });
  });

  it("can change a date that was moved on its own, alone or with the others", async () => {
    const { id } = await published();
    await publish((await change(id, "2027-01-06", { date: "2027-01-07" })).body, { scope: "this" });

    // It is a Thursday now, and the event still repeats on Wednesday.
    const { body: elsewhere, status } = await change(id, "2027-01-06", { place: "Gym" });
    expect(status).toBe(200);
    expect(await publish(elsewhere, { scope: "all" })).toMatchObject({
      body: { event: { fields: { date: "2027-01-07", place: "Gym" }, originalDate: "2027-01-06" } },
      status: 200,
    });
  });

  it("says which date is in the way when later ones move too early", async () => {
    const { id } = await published();
    const { body } = await change(id, "2027-01-13", { date: "2027-01-05" });
    expect(await publish(body, { scope: "following" })).toMatchObject({
      body: { code: "CALENDAR_DATE_TOO_EARLY", date: "2027-01-06" },
      status: 409,
    });
  });

  it("is refused when the event changed underneath, and hands over the newer one", async () => {
    const { id } = await published();
    const { body: saved } = await change(id, "2027-01-13", { place: "Gym" });
    await ask("publish", "POST", `events/${id}/cancel`, {
      cancelled: true,
      date: "2027-01-06",
      revision: 2,
      scope: "this",
    });
    const refused = await publish(saved);
    expect(refused).toMatchObject({
      body: {
        code: "CALENDAR_EVENT_CHANGED",
        current: { draft: { changes: { place: "Gym" }, fromRevision: 2 }, event: { revision: 3 } },
      },
      status: 409,
    });
    const { current } = refused.body as unknown as { current: DraftAnswer };
    expect((await publish(current)).status).toBe(200);
  });

  it.each([
    "this",
    "following",
    "all",
  ])("is only published to the date it was made for, to %s", async (scope) => {
    const { id } = await published();
    const before = await month();
    const { body: saved } = await change(id, "2027-01-13", { place: "Gym" });
    expect(saved.draft?.fromDate).toBe("2027-01-13");
    for (const date of ["2027-01-20", "2027-01-14", null]) {
      expect(await publish(saved, { date, scope })).toMatchObject({
        body: { code: "CALENDAR_INVALID_REQUEST", field: "date" },
        status: 400,
      });
    }
    expect(await month()).toEqual(before);
    expect((await publish(saved, { scope })).status).toBe(200);
  });

  it("asks for another date when the one it was made for is gone", async () => {
    const { id } = await published();
    // Someone has 13 January open when someone else makes the event end on the 6th.
    const open = (await ask<DraftAnswer>("write", "GET", `drafts/${id}?date=2027-01-13`)).body;
    const ended = { rule: `${WEDNESDAYS};UNTIL=20270106` };
    await publish((await change(id, "2026-12-30", ended)).body);
    const before = await month();

    // What they typed is kept, for the date they typed it on, however often it is saved.
    const opened = { revision: open.event?.revision, version: null };
    const { body: first } = await change(id, "2027-01-13", { place: "Gym" }, opened);
    const { body: saved } = await change(id, "2027-01-13", { place: "Chapel" });
    for (const { draft, event } of [first, saved]) {
      expect(draft?.fromDate).toBe("2027-01-13");
      expect(event).toMatchObject({ originalDate: "2027-01-06", revision: 3 });
    }
    for (const scope of ["this", "following", "all"]) {
      expect(await publish(saved, { scope })).toEqual({
        body: expect.objectContaining({ code: "CALENDAR_DATE_GONE", current: saved }),
        status: 409,
      });
      // Not even to the nearest one, which nobody chose.
      const nearest = { date: "2027-01-06", scope };
      expect((await publish(saved, nearest)).body.code).toBe("CALENDAR_INVALID_REQUEST");
    }
    expect(await month()).toEqual(before);

    const { body: chosen } = await change(id, "2027-01-06", { place: "Chapel" });
    expect(chosen.draft).toMatchObject({ fromDate: "2027-01-06", fromRevision: 3 });
    expect((await publish(chosen, { scope: "this" })).status).toBe(200);
    expect((await month()).map(({ date, place }) => [date, place])).toEqual([
      ["2026-12-30", "Fellowship Hall"],
      ["2027-01-06", "Chapel"],
    ]);
  });

  it("keeps a repeat that was chosen for a date that is gone, and checks it against the next one", async () => {
    const { id } = await published();
    const open = (await ask<DraftAnswer>("write", "GET", `drafts/${id}?date=2027-01-13`)).body;
    const ended = { rule: `${WEDNESDAYS};UNTIL=20270106` };
    await publish((await change(id, "2026-12-30", ended)).body);

    const monthly = { rule: "FREQ=MONTHLY;BYMONTHDAY=13" };
    const opened = { revision: open.event?.revision, version: null };
    const { body } = await change(id, "2027-01-13", monthly, opened);
    expect(body.draft).toMatchObject({ changes: monthly, fromDate: "2027-01-13" });
    expect((await publish(body)).body.code).toBe("CALENDAR_DATE_GONE");
    expect(await change(id, "2027-01-06", monthly)).toMatchObject({
      body: { code: "CALENDAR_INVALID_REQUEST", field: "rule" },
      status: 400,
    });
  });

  it("keeps a change that the nearest date has already, until a date is chosen", async () => {
    const { id } = await published();
    const gym = await change(id, "2027-01-06", { place: "Gym" });
    await publish(gym.body, { scope: "this" });
    const open = (await ask<DraftAnswer>("write", "GET", `drafts/${id}?date=2027-01-13`)).body;
    const ended = { rule: `${WEDNESDAYS};UNTIL=20270106` };
    await publish((await change(id, "2026-12-30", ended)).body);

    // The date shown instead is the 6th, which is in the Gym too.
    const opened = { revision: open.event?.revision, version: null };
    const { body: first } = await change(id, "2027-01-13", { place: "Gym" }, opened);
    const { body: again } = await change(id, "2027-01-13", { place: "Gym" });
    for (const { draft, event } of [first, again]) {
      expect(event).toMatchObject({ fields: { place: "Gym" }, originalDate: "2027-01-06" });
      expect(draft).toMatchObject({ changes: { place: "Gym" }, fromDate: "2027-01-13" });
    }

    const { body: chosen } = await change(id, "2026-12-30", again.draft?.changes ?? {});
    expect(chosen.draft).toMatchObject({ changes: { place: "Gym" }, fromDate: "2026-12-30" });
    // On a date that is there, only what is different counts.
    const { body: same } = await change(id, "2027-01-06", chosen.draft?.changes ?? {});
    expect(same.draft).toBeNull();
  });

  it("cannot be made for a date the event never had", async () => {
    const { id } = await published();
    expect(await change(id, "2027-01-14", { place: "Gym" })).toMatchObject({
      body: { code: "CALENDAR_INVALID_REQUEST", field: "date" },
      status: 400,
    });
  });

  it("drops a draft of changes, and keeps the event", async () => {
    const { id } = await published();
    const { body } = await change(id, "2027-01-13", { place: "Gym" });
    const version = body.draft?.version;
    expect((await ask("write", "DELETE", `drafts/${id}?version=${version}`)).status).toBe(200);
    expect((await ask<DraftAnswer>("write", "GET", `drafts/${id}`)).body).toMatchObject({
      draft: null,
      event: { id },
    });
  });

  it("is done once, however often its page has to ask", async () => {
    const { id } = await published();
    const { body: saved } = await change(id, "2027-01-06", { place: "Gym" });
    const first = await publish(saved, { scope: "following" });
    expect(first).toMatchObject({ body: { revision: 3 }, status: 200 });
    expect(await publish(saved, { scope: "following" })).toEqual(first);
    // For other dates it is another request, and there is no such draft any more.
    expect(await publish(saved, { scope: "all" })).toMatchObject({
      body: { code: "CALENDAR_DRAFT_CHANGED" },
      status: 409,
    });
    const places = (await month()).map(({ place }) => place);
    expect(places).toEqual(["Fellowship Hall", "Gym", "Gym", "Gym", "Gym", "Gym"]);
  });

  it("needs no scope for an event with one date", async () => {
    const { id } = await published({ rule: null });
    const { body } = await change(id, "2026-12-30", { date: "2027-01-02", rule: null });
    expect((await publish(body, { scope: "this" })).body.event).toMatchObject({
      fields: { date: "2027-01-02" },
      manyDates: false,
      originalDate: "2027-01-02",
    });
  });
});

describe("cancelling", () => {
  const dates = (revision: number, more = {}) => ({
    date: "2027-01-13",
    revision,
    scope: "this",
    ...more,
  });

  it("keeps a cancelled date on the calendar, crossed out", async () => {
    const { id } = await published();
    const cancel = (revision: number, cancelled: boolean) =>
      ask("publish", "POST", `events/${id}/cancel`, dates(revision, { cancelled }));
    expect((await cancel(2, true)).body).toMatchObject({ event: { cancelled: true }, revision: 3 });
    const crossed = async () =>
      (await month()).filter(({ cancelled }) => cancelled).map(({ date }) => date);
    expect(await crossed()).toEqual(["2027-01-13"]);
    expect((await cancel(3, false)).body).toMatchObject({ event: { cancelled: false } });
    expect(await crossed()).toEqual([]);
  });

  it("keeps every date of an event that is cancelled whole", async () => {
    const { id } = await published();
    const before = await month();
    await ask(
      "publish",
      "POST",
      `events/${id}/cancel`,
      dates(2, { cancelled: true, scope: "all" }),
    );
    expect(await month()).toEqual(before.map((date) => ({ ...date, cancelled: true })));
    expect((await ask("read", "GET", `events/${id}`)).status).toBe(200);
  });
});

describe("a published event", () => {
  it("cannot be deleted, and only its draft can", async () => {
    const { id } = await published();
    const before = await month();
    const { body } = await change(id, "2027-01-13", { place: "Gym" });
    const discard = (version: string | undefined) =>
      ask("publish", "DELETE", `drafts/${id}?version=${version}`);
    expect((await discard(body.draft?.version)).status).toBe(200);
    expect((await discard(body.draft?.version)).status).toBe(409);
    expect(await month()).toEqual(before);
    expect(await database.sql("select state, revision from calendar_events")).toEqual([
      { revision: 2, state: "published" },
    ]);
  });

  it("leaves later dates off the calendar when its repeat is made to end", async () => {
    const { id } = await published();
    const rule = `${WEDNESDAYS};UNTIL=20270113`;
    const { body } = await change(id, "2026-12-30", { rule });
    expect((await publish(body, { scope: "all" })).status).toBe(200);
    expect((await month()).map(({ date }) => date).at(-1)).toBe("2027-01-13");
  });
});

describe("who may do what", () => {
  it("refuses publishing and cancelling to someone with only Write", async () => {
    const { id } = await published();
    for (const action of ["publish", "cancel"]) {
      for (const level of ["nobody", "read", "write"] as const) {
        expect((await ask(level, "POST", `events/${id}/${action}`, {})).status).toBe(403);
      }
    }
    expect((await ask<EventAnswer>("read", "GET", `events/${id}`)).body.revision).toBe(2);
  });

  it("asks for a permission on every route", async () => {
    const { routes } = await openCalendar(database.executor);
    expect(
      routes.map(({ method, path, permission }) => `${method} ${path} ${permission}`).sort(),
    ).toEqual([
      "DELETE /drafts/:eventId calendar.events.write",
      "GET /church calendar.events.read",
      "GET /drafts calendar.events.write",
      "GET /drafts/:eventId calendar.events.write",
      "GET /events calendar.events.read",
      "GET /events/:eventId calendar.events.read",
      "GET /occurrences calendar.events.read",
      "POST /drafts calendar.events.write",
      "POST /drafts/:eventId/restore calendar.events.write",
      "POST /events/:eventId/cancel calendar.events.publish",
      "POST /events/:eventId/publish calendar.events.publish",
      "PUT /drafts/:eventId calendar.events.write",
    ]);
  });
});

describe("the month", () => {
  it("is the one it is now at the church, unless asked for other days", async () => {
    await published();
    const { body } = await ask<OccurrencesAnswer>("read", "GET", "occurrences");
    const weeks = await ask<OccurrencesAnswer>(
      "read",
      "GET",
      "occurrences?from=2026-11-29&to=2027-01-02",
    );
    expect(body.church.today).toBe("2026-12-26");
    expect(body).toEqual(weeks.body);
  });

  it("says how an event repeats", async () => {
    await published();
    expect((await month()).map(({ rule }) => rule)).toContain(youthNight.rule);
  });
});

describe("the Events list", () => {
  const list = async (query: string) =>
    (await ask<EventsAnswer>("read", "GET", `events?${query}`)).body;
  const names = ({ events }: EventsAnswer) => events.map(({ name }) => name);

  it("puts each event at its next date, and what has ended under past", async () => {
    await published();
    await published({ date: "2026-12-26", name: "Carols", rule: null });
    await published({
      date: "2026-12-26",
      name: "Food Pantry",
      rule: null,
      time: { allDay: false, minutes: 180, start: "09:00" },
    });
    await published({ date: "2026-12-05", name: "Breakfast", rule: null });
    await published({ date: "2026-12-06", name: "Worship", rule: "FREQ=WEEKLY;BYDAY=SU;WKST=SU" });

    // It is 4 PM on the 26th: this morning's is over, and tonight's is not.
    const upcoming = await list("list=upcoming");
    expect(names(upcoming)).toEqual(["Carols", "Worship", "Youth Night"]);
    expect(upcoming.events[1]).toMatchObject({
      date: "2026-12-27",
      rule: "FREQ=WEEKLY;BYDAY=SU;WKST=SU",
    });
    expect(upcoming.church).toEqual({ timezoneKnown: true, today: "2026-12-26" });
    expect(names(await list("list=past"))).toEqual(["Food Pantry", "Breakfast"]);
  });

  it.each([
    null,
    "FREQ=DAILY;COUNT=2",
  ])("keeps what runs over because its start was skipped until it really ends, repeating %s", async (rule) => {
    // 2:30 AM does not exist that night in Chicago, so its 21 hours end at 12:30 AM and not at 11:30 PM.
    vi.setSystemTime(new Date("2027-03-01T18:00:00Z"));
    const time = { allDay: false, minutes: 21 * 60, start: "02:30" };
    const date = rule === null ? "2027-03-14" : "2027-03-13";
    await published({ date, name: "Prayer Vigil", rule, time });

    vi.setSystemTime(new Date("2027-03-15T05:10:00Z"));
    const during = await list("list=upcoming");
    expect(during.church.today).toBe("2027-03-15");
    expect(during.events.map(({ date }) => date)).toEqual(["2027-03-14"]);
    expect(names(await list("list=past"))).toEqual([]);

    vi.setSystemTime(new Date("2027-03-15T05:30:00Z"));
    expect(names(await list("list=upcoming"))).toEqual([]);
    expect(names(await list("list=past"))).toEqual(["Prayer Vigil"]);

    // The month goes by the clock times alone.
    const days = "occurrences?from=2027-03-15&to=2027-03-15";
    expect((await ask<OccurrencesAnswer>("read", "GET", days)).body.occurrences).toEqual([]);
  });

  it("shows the next date that is on, and a cancelled one only when no other is left", async () => {
    const { id } = await published();
    const cancel = (scope: string, revision: number) =>
      ask("publish", "POST", `events/${id}/cancel`, {
        cancelled: true,
        date: "2026-12-30",
        revision,
        scope,
      });
    await cancel("this", 2);
    expect((await list("list=upcoming")).events[0]).toMatchObject({
      cancelled: false,
      date: "2027-01-06",
    });
    await cancel("all", 3);
    expect((await list("list=upcoming")).events[0]).toMatchObject({
      cancelled: true,
      date: "2026-12-30",
    });
  });

  it("searches names and places, on single dates too, and takes % and _ as they are", async () => {
    const { id } = await published();
    await published({ name: "100% Prayer", place: "Chapel" });
    await publish((await change(id, "2027-01-20", { name: "Movie Night" })).body, {
      scope: "this",
    });
    expect(names(await list("list=upcoming&search=youth"))).toEqual(["Youth Night"]);
    expect(names(await list("list=upcoming&search=movie"))).toEqual(["Youth Night"]);
    expect(names(await list("list=upcoming&search=CHAP"))).toEqual(["100% Prayer"]);
    expect(names(await list("list=upcoming&search=%25"))).toEqual(["100% Prayer"]);
    expect(names(await list("list=upcoming&search=_"))).toEqual([]);
  });

  it("pages through past events without missing or repeating one", async () => {
    for (let index = 0; index < 53; index += 1) {
      const day = String(1 + (index % 20)).padStart(2, "0");
      await published({ date: `2026-11-${day}`, name: `Event ${index}`, rule: null });
    }
    // Events still to come take up no room on a page of past ones.
    await published();
    await published({ rule: null });
    const first = await list("list=past");
    const second = await list(`list=past&after=${first.next}`);
    expect([first.events.length, second.events.length, second.next]).toEqual([50, 3, null]);
    expect(new Set([...names(first), ...names(second)]).size).toBe(53);
  });
});

describe("a time zone nobody knows", () => {
  it("is said, and stops nothing", async () => {
    const calendar = await openCalendar(database.executor, "America/Nowhere");
    await published();
    const { body } = await calendar.ask<EventsAnswer>("read", "GET", "events?list=upcoming");
    expect(body.church).toEqual({ timezoneKnown: false, today: "2026-12-26" });
    expect(body.events[0]?.time.start).toBe("18:30");
  });
});

describe("what is refused", () => {
  it.each([
    ["days without an end", "occurrences?from=2026-12-01"],
    ["days that do not exist", "occurrences?from=2027-02-01&to=2027-02-30"],
    ["days backward", "occurrences?from=2027-02-02&to=2027-02-01"],
    ["more than 62 days", "occurrences?from=2027-01-01&to=2027-03-04"],
    ["the same day twice", "occurrences?from=2027-01-01&from=2027-01-01&to=2027-01-02"],
    ["an unknown list", "events?list=drafts"],
    ["a list and nothing else it knows", "events?list=past&drafts=true"],
    ["a page that is not one", "events?list=past&after=2027-01-01"],
    ["a search with a line break", "events?list=past&search=a%0Ab"],
  ])("%s", async (_, path) => {
    expect(await ask("read", "GET", path)).toMatchObject({
      body: { code: "CALENDAR_INVALID_REQUEST" },
      status: 400,
    });
  });

  it("answers the longest allowed stretch of days", async () => {
    const { status } = await ask("read", "GET", "occurrences?from=2027-01-01&to=2027-03-03");
    expect(status).toBe(200);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a field nobody knows", { color: "red" }],
    ["a missing field", { place: undefined }],
    ["a date that does not exist", { date: "2026-02-30" }],
    ["a rule that misses the date", { rule: "FREQ=WEEKLY;BYDAY=TH;WKST=SU" }],
    ["a rule that ends first", { rule: `${WEDNESDAYS};UNTIL=20261229` }],
    ["another spelling of a rule", { rule: "RRULE:FREQ=DAILY" }],
    ["a time that does not exist", { time: { allDay: false, minutes: 60, start: "24:00" } }],
    ["a timed event of a day", { time: { allDay: false, minutes: 1440, start: "09:00" } }],
    ["an all-day event with a start", { time: { allDay: true, minutes: 1440, start: "09:00" } }],
    ["half a day", { time: { allDay: true, minutes: 720, start: null } }],
    ["a year and more", { time: { allDay: true, minutes: 367 * 1440, start: null } }],
    ["a name with a line break", { name: "Youth\nNight" }],
    ["a name that is too long", { name: "a".repeat(201) }],
    ["a character PostgreSQL cannot keep", { details: "a\u0000b" }],
    ["half a character", { details: "a\ud800b" }],
    ["an unknown audience", { visibility: "members" }],
  ])("a draft with %s", async (_, change) => {
    const answer = await ask("write", "POST", "drafts", {
      fields: { ...youthNight, ...change },
      id: randomUUID(),
    });
    expect(answer).toMatchObject({ body: { code: "CALENDAR_INVALID_REQUEST" }, status: 400 });
    expect(await database.sql("select id from calendar_events")).toEqual([]);
  });

  it("nothing in the longest description, in any language", async () => {
    const details = "\u{1F54A}\n".repeat(1666);
    expect((await published({ details: `a${details}b` })).fields.details).toBe(`a${details}b`);
  });
});
