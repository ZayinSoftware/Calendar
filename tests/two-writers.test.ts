import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Changed, DraftAnswer } from "../src/shared/api.js";
import type { EventFields } from "../src/shared/event.js";
import { type Answer, type Ask, openCalendar } from "./support/calendar.js";
import { openServerDatabase, type TestDatabase } from "./support/database.js";
import { randomNumbers } from "./support/random.js";

/**
 * Two people changing one event at the same moment (ADR 0001), on a PostgreSQL server that really runs
 * their transactions side by side. CI names one (tests/identity.test.ts). A release run has none, and needs
 * none: it starts only from a commit that passed CI. Anywhere else, name one to run these:
 * `CALENDAR_TEST_POSTGRES=postgres://postgres@127.0.0.1:5432/postgres pnpm test`.
 */
const server = process.env.CALENDAR_TEST_POSTGRES;

const youthNight: EventFields = {
  date: "2026-12-30",
  details: "",
  name: "Youth Night",
  place: "Fellowship Hall",
  rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU",
  time: { allDay: false, minutes: 90, start: "18:30" },
  visibility: "public",
};

describe.runIf(server)("two people at once", () => {
  let database: TestDatabase;
  let ask: Ask;

  beforeAll(async () => {
    database = await openServerDatabase(server ?? "");
    ({ ask } = await openCalendar(database.executor));
  });

  afterAll(() => database?.close());

  /** Holds an event's lock until both requests are waiting for it, so neither simply runs first. */
  async function atOnce<A, B>(
    id: string,
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[A, B]> {
    const { answers } = await database.executor.transaction(async (transaction) => {
      await transaction.query({
        text: "select id from calendar_events where id = $1 for update",
        values: [id],
      });
      // Wrapped, because a transaction that answered with the promises would wait for them itself.
      const waiting = { answers: Promise.all([first(), second()]) };
      for (let looks = 0; looks < 2000; looks += 1) {
        const [row] = await database.sql(
          "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        if (row?.waiting === 2) {
          return waiting;
        }
      }
      throw new Error("The two requests never waited for each other.");
    });
    return answers;
  }

  async function publishedEvent(): Promise<string> {
    const { body } = await ask<DraftAnswer>("write", "POST", "drafts", {
      fields: youthNight,
      id: randomUUID(),
    });
    await publish(body, { scope: "all" });
    return body.id;
  }

  const publish = ({ draft, event, id }: DraftAnswer, options: Record<string, unknown>) =>
    ask<Changed>("publish", "POST", `events/${id}/publish`, {
      date: event?.originalDate ?? null,
      loseDates: true,
      revision: event?.revision ?? null,
      version: draft?.version,
      ...options,
    });

  const save = (id: string, date: string, changes: Partial<EventFields>, version: string | null) =>
    ask<DraftAnswer>("write", "PUT", `drafts/${id}`, {
      changes,
      date,
      ready: false,
      revision: 2,
      version,
    });

  const change = (id: string, action: string, body: Record<string, unknown>) =>
    ask<Changed & { code?: string }>("publish", "POST", `events/${id}/${action}`, body);

  const statuses = (answers: readonly Answer<unknown>[]) =>
    answers.map(({ status }) => status).sort();

  /** Parts that share a date, straight from the table. */
  const overlaps = () =>
    database.sql(`
      select a.event_id from calendar_event_parts a join calendar_event_parts b
        on a.event_id = b.event_id and a.start_date < b.start_date
        and coalesce(a.last_date, 'infinity') >= b.start_date`);

  it("publish one draft once", async () => {
    const id = await publishedEvent();
    const { body: draft } = await save(id, "2027-01-13", { place: "Gym" }, null);
    const answers = await atOnce(
      id,
      () => publish(draft, { scope: "following" }),
      () => publish(draft, { scope: "all" }),
    );
    expect(statuses(answers)).toEqual([200, 409]);
    expect(await overlaps()).toEqual([]);
  });

  it("publish one draft to the same dates, which happens once and is true for both", async () => {
    const id = await publishedEvent();
    const { body: draft } = await save(id, "2027-01-13", { place: "Gym" }, null);
    const again = () => publish(draft, { scope: "following" });
    const answers = await atOnce(id, again, again);
    expect(statuses(answers)).toEqual([200, 200]);
    expect(answers.map(({ body }) => body.revision)).toEqual([3, 3]);
    expect(await overlaps()).toEqual([]);
  });

  it("split one event in two places, and only one of them does", async () => {
    const id = await publishedEvent();
    const from = (date: string) => () =>
      change(id, "cancel", { cancelled: true, date, revision: 2, scope: "following" });
    const answers = await atOnce(id, from("2027-01-13"), from("2027-01-27"));
    expect(statuses(answers)).toEqual([200, 409]);
    expect(answers.find(({ status }) => status === 409)?.body.code).toBe("CALENDAR_EVENT_CHANGED");
    expect(await overlaps()).toEqual([]);
    expect(
      await database.sql(
        "select e.revision, count(*)::int as parts from calendar_events e join calendar_event_parts p on p.event_id = e.id where e.id = $1 group by e.revision",
        [id],
      ),
    ).toEqual([{ parts: 2, revision: 3 }]);
  });

  it("bring dates back while someone publishes a longer event", async () => {
    const id = await publishedEvent();
    const dates = { date: "2027-01-13", scope: "following" };
    await change(id, "cancel", { ...dates, cancelled: true, revision: 2 });
    const now = (await ask<DraftAnswer>("write", "GET", `drafts/${id}?date=2026-12-30`)).body;
    const { body: draft } = await ask<DraftAnswer>("write", "PUT", `drafts/${id}`, {
      changes: { rule: "FREQ=DAILY" },
      date: "2026-12-30",
      ready: false,
      revision: now.event?.revision,
      version: null,
    });
    const answers = await atOnce(
      id,
      () => change(id, "cancel", { ...dates, cancelled: false, revision: 3 }),
      () => publish(draft, { scope: "all" }),
    );
    expect(statuses(answers)).toEqual([200, 409]);
    expect(await overlaps()).toEqual([]);
  });

  it("save one draft, and the later one is told", async () => {
    const id = await publishedEvent();
    const answers = await atOnce(
      id,
      () => save(id, "2027-01-13", { place: "Gym" }, null),
      () => save(id, "2027-01-13", { place: "Chapel" }, null),
    );
    expect(statuses(answers)).toEqual([200, 409]);
    const stored = (await ask<DraftAnswer>("write", "GET", `drafts/${id}`)).body;
    expect(stored).toEqual(answers.find(({ status }) => status === 200)?.body);
  });

  it("never see half of someone else's change", async () => {
    const id = await publishedEvent();
    const read = async () =>
      (
        await ask<{ occurrences: { cancelled: boolean; date: string }[] }>(
          "read",
          "GET",
          "occurrences?from=2027-01-01&to=2027-02-28",
        )
      ).body.occurrences;
    const count = (await read()).length;
    let revision = 2;
    const writer = (async () => {
      for (const date of ["2027-01-13", "2027-01-20", "2027-01-27", "2027-02-03", "2027-02-10"]) {
        for (const cancelled of [true, false]) {
          const { status } = await change(id, "cancel", {
            cancelled,
            date,
            revision,
            scope: "following",
          });
          expect(status).toBe(200);
          revision += 1;
        }
      }
    })();
    let done = false;
    writer.finally(() => {
      done = true;
    });
    while (!done) {
      expect(await read()).toHaveLength(count);
    }
    await writer;
  });

  it("do a hundred things at once, and every one either counts or is refused", async () => {
    const { pick } = randomNumbers(42);
    const id = await publishedEvent();
    const days = ["2026-12-30", "2027-01-06", "2027-01-13", "2027-01-20", "2027-01-27"];
    let revision = 2;
    for (let round = 0; round < 25; round += 1) {
      const answers = await Promise.all(
        [1, 2, 3, 4].map(() => {
          const body = { date: pick(days), revision, scope: pick(["this", "following"]) };
          return pick([
            () => change(id, "cancel", { ...body, cancelled: true }),
            () => change(id, "cancel", { ...body, cancelled: false }),
          ])();
        }),
      );
      expect(statuses(answers)).toEqual([200, 409, 409, 409]);
      revision += 1;
      expect(await overlaps()).toEqual([]);
    }
  });
});
