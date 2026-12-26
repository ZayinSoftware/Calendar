import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTestDatabase, type TestDatabase } from "./support/database.js";

/**
 * The tables as PostgreSQL keeps them: what the migration's own constraints refuse, whatever the
 * module's code does.
 */

let database: TestDatabase;

beforeAll(async () => {
  database = await openTestDatabase();
});

afterAll(() => database.close());

const CHECK_VIOLATION = { code: "23514" };
const UNIQUE_VIOLATION = { code: "23505" };

function insert(table: string, row: Readonly<Record<string, unknown>>): Promise<unknown> {
  const columns = Object.keys(row);
  const places = columns.map((_, index) => `$${index + 1}`);
  return database.sql(
    `insert into ${table} (${columns.join(", ")}) values (${places.join(", ")})`,
    Object.values(row),
  );
}

async function publishedEvent(): Promise<string> {
  const id = randomUUID();
  await insert("calendar_events", {
    first_day: "2026-12-30",
    id,
    published_at: "2026-12-26T00:00:00Z",
    state: "published",
  });
  return id;
}

const youthNight = (eventId: string) => ({
  all_day: false,
  details: "",
  event_id: eventId,
  last_date: null,
  minutes: 90,
  name: "Youth Night",
  place: "Fellowship Hall",
  rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU",
  start_date: "2026-12-30",
  start_time: "18:30",
  visibility: "public",
});

it("runs on the PostgreSQL that Ekklesia runs", async () => {
  expect(await database.sql("show server_version_num")).toEqual([
    { server_version_num: expect.stringMatching(/^18/u) },
  ]);
});

describe("events", () => {
  it("keeps an event with its parts, single dates, and draft", async () => {
    const id = await publishedEvent();
    await insert("calendar_event_parts", youthNight(id));
    await insert("calendar_event_dates", {
      cancelled: true,
      event_id: id,
      original_date: "2027-01-06",
    });
    await insert("calendar_event_drafts", {
      changes: JSON.stringify({ place: "Gym" }),
      event_id: id,
      from_date: "2027-01-13",
      from_revision: 1,
      version: randomUUID(),
    });
    expect(
      await database.sql(
        "select revision, first_day::text, last_day from calendar_events where id = $1",
        [id],
      ),
    ).toEqual([{ first_day: "2026-12-30", last_day: null, revision: 1 }]);
  });

  it.each([
    ["an unknown state", { state: "hidden" }],
    ["a published event with no first day", { published_at: "2026-12-26", state: "published" }],
    ["a draft that was published", { published_at: "2026-12-26", state: "draft" }],
    ["a deleted event with no deletion time", { state: "deleted" }],
    [
      "a last day before the first",
      { first_day: "2026-12-30", last_day: "2026-12-29", state: "draft" },
    ],
  ])("refuses %s", async (_, row) => {
    await expect(insert("calendar_events", { id: randomUUID(), ...row })).rejects.toMatchObject(
      CHECK_VIOLATION,
    );
  });
});

describe("parts", () => {
  it.each([
    ["a one-time part that lasts more than one date", { last_date: "2027-01-06", rule: null }],
    ["a one-time part that never ends", { last_date: null, rule: null }],
    ["a last date before the first", { last_date: "2026-12-29" }],
    ["a timed part with no start", { start_time: null }],
    ["a timed part of a whole day", { minutes: 1440 }],
    ["an all-day part with a start", { all_day: true, minutes: 1440 }],
    ["an all-day part that is not whole days", { all_day: true, minutes: 90, start_time: null }],
    ["an all-day part of no days", { all_day: true, minutes: 0, start_time: null }],
    ["a blank name", { name: "  " }],
    ["an unknown visibility", { visibility: "members" }],
  ])("refuses %s", async (_, change) => {
    const id = await publishedEvent();
    await expect(
      insert("calendar_event_parts", { ...youthNight(id), ...change }),
    ).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("refuses two live parts of one event that start on one date", async () => {
    const id = await publishedEvent();
    await insert("calendar_event_parts", youthNight(id));
    await expect(insert("calendar_event_parts", youthNight(id))).rejects.toMatchObject(
      UNIQUE_VIOLATION,
    );
  });

  it("keeps deleted parts beside a later one that starts on the same date", async () => {
    const id = await publishedEvent();
    for (const deletedIn of [3, 5, null]) {
      await insert("calendar_event_parts", { ...youthNight(id), deleted_in: deletedIn });
    }
    expect(
      await database.sql(
        "select deleted_in from calendar_event_parts where event_id = $1 order by deleted_in",
        [id],
      ),
    ).toEqual([{ deleted_in: 3 }, { deleted_in: 5 }, { deleted_in: null }]);
  });
});

describe("single dates", () => {
  it.each([
    ["a start without saying whether it is all day", { start_time: "19:00" }],
    ["a length without saying whether it is all day", { minutes: 90 }],
    ["a timed date with no length", { all_day: false, start_time: "19:00" }],
    ["a timed date with no start", { all_day: false, minutes: 90 }],
    ["an all-day date with no length", { all_day: true }],
    ["a blank name", { name: "" }],
  ])("refuses %s", async (_, change) => {
    await expect(
      insert("calendar_event_dates", {
        event_id: await publishedEvent(),
        original_date: "2027-01-06",
        ...change,
      }),
    ).rejects.toMatchObject(CHECK_VIOLATION);
  });
});

describe("drafts", () => {
  it("allows one draft for each event", async () => {
    const id = await publishedEvent();
    const draft = () => ({ changes: "{}", event_id: id, version: randomUUID() });
    await insert("calendar_event_drafts", draft());
    await expect(insert("calendar_event_drafts", draft())).rejects.toMatchObject(UNIQUE_VIOLATION);
  });

  it.each([
    ["a date with no revision", { from_date: "2027-01-06" }],
    ["changes that are not fields", { changes: "[]" }],
  ])("refuses %s", async (_, change) => {
    await expect(
      insert("calendar_event_drafts", {
        changes: "{}",
        event_id: await publishedEvent(),
        version: randomUUID(),
        ...change,
      }),
    ).rejects.toMatchObject(CHECK_VIOLATION);
  });
});
