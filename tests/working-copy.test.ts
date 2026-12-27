import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftAnswer, DraftsAnswer, Scope } from "../src/shared/api.js";
import type { EventFields } from "../src/shared/event.js";
import { type CalendarApi, createApi, newId } from "../src/ui/api.js";
import { isDateGone, newFields, type Reviewed, WorkingCopy } from "../src/ui/working-copy.js";
import { type Ask, openCalendar } from "./support/calendar.js";
import { openTestDatabase, type TestDatabase } from "./support/database.js";

/** The editor's saving, against the real routes and a real database, with a network that can fail. */

let database: TestDatabase;
let ask: Ask;
let api: CalendarApi;
/** Set to break the network: before the server hears a request, or before the page hears the answer. */
let breaks: "answer" | "request" | undefined;
let requests: string[];

beforeAll(async () => {
  database = await openTestDatabase();
  ({ ask } = await openCalendar(database.executor));
  api = createApi({
    request: async (path, init) => {
      const method = (init?.method ?? "GET") as "GET";
      requests.push(`${method} ${path.split("/")[0]}`);
      if (breaks === "request") {
        throw new TypeError("Failed to fetch");
      }
      const text = init?.body as string | undefined;
      const { body, status } = await ask(
        "publish",
        method,
        path,
        text === undefined ? undefined : JSON.parse(text),
      );
      if (breaks === "answer") {
        throw new TypeError("Failed to fetch");
      }
      return Response.json(body, { status });
    },
  });
});

afterAll(() => database.close());

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-26T22:00:00Z"), toFake: ["Date"] });
  breaks = undefined;
  requests = [];
  await database.sql("delete from calendar_events");
});

afterEach(() => vi.useRealTimers());

const newCopy = () => new WorkingCopy(api, newId(), newFields("2027-01-01"));
const stored = (id: string) => api.draft(id, undefined);
const drafts = async () => (await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts;

/** A published event every Wednesday from 30 December, opened on `date`. */
async function openPublished(date = "2027-01-06"): Promise<WorkingCopy> {
  const id = randomUUID();
  const fields = {
    ...newFields("2026-12-30"),
    name: "Youth Night",
    rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU",
  };
  const { draft } = await api.createDraft({ fields, id });
  await api.publish(id, {
    date: null,
    loseDates: false,
    revision: null,
    scope: "all",
    version: draft?.version ?? "",
  });
  return new WorkingCopy(api, id, await api.draft(id, date));
}

/** Somebody else at the same draft, with a page of their own. */
const someoneElse = async (id: string) => new WorkingCopy(api, id, await stored(id));

/** Somebody else changes the published event, from its first date on. */
async function publishElsewhere(id: string, change: Partial<EventFields>): Promise<void> {
  const theirs = new WorkingCopy(api, id, await api.draft(id, "2026-12-30"));
  theirs.edit(change);
  await theirs.flush();
  await publishTo(theirs, "all");
}

/** The draft and the event that are on screen. */
function reviewedIn(copy: WorkingCopy): Reviewed {
  const { reviewed } = copy;
  if (reviewed === undefined) {
    throw new Error("There is no draft to publish");
  }
  return reviewed;
}

const publishTo = async (copy: WorkingCopy, scope: Scope) =>
  copy.publish(reviewedIn(copy), { loseDates: false, scope });

describe("a new event", () => {
  it("leaves nothing behind when nothing was entered", async () => {
    const copy = newCopy();
    expect(await copy.flush()).toBe(true);
    copy.edit({ name: "x" });
    copy.edit({ name: "" });
    expect(await copy.flush()).toBe(true);
    expect(requests).toEqual([]);
  });

  it("starts as internal", () => {
    expect(newCopy().state().fields.visibility).toBe("internal");
  });

  it("is stored once something is, and each save follows the last", async () => {
    const copy = newCopy();
    copy.edit({ name: "First Friday" });
    expect(copy.state().saving).toBe("saving");
    expect(await copy.flush()).toBe(true);
    copy.edit({ name: "First Friday Prayer" });
    copy.edit({ rule: "FREQ=MONTHLY;BYDAY=1FR" });
    expect(await copy.flush()).toBe(true);
    expect(requests).toEqual(["POST drafts", "PUT drafts"]);
    expect((await stored(copy.id)).draft?.changes).toEqual(copy.state().fields);
  });

  it("saves by itself a moment after the last change", async () => {
    const copy = newCopy();
    copy.edit({ name: "First" });
    copy.edit({ name: "First Friday" });
    await vi.waitFor(() => expect(copy.state().saving).toBe("saved"), { timeout: 5000 });
    expect(requests).toEqual(["POST drafts"]);
    expect(copy.isSettled).toBe(true);
  });

  it("is made once when the answer to its first save never arrives", async () => {
    const copy = newCopy();
    copy.edit({ name: "First Friday Prayer" });
    breaks = "answer";
    expect(await copy.flush()).toBe(false);
    expect(copy.state().saving).toBe("failed");
    breaks = undefined;
    copy.edit({ place: "Sanctuary" });
    expect(await copy.flush()).toBe(true);
    expect(await drafts()).toMatchObject([{ fields: copy.state().fields, id: copy.id }]);
  });

  it("keeps what was typed while the server is away", async () => {
    const copy = newCopy();
    breaks = "request";
    copy.edit({ name: "First Friday Prayer" });
    expect(await copy.flush()).toBe(false);
    expect(copy.state()).toMatchObject({
      fields: { name: "First Friday Prayer" },
      saving: "failed",
    });
    breaks = undefined;
    expect(await copy.flush()).toBe(true);
  });

  it("is not saved while its repeat ends before it starts", async () => {
    const copy = newCopy();
    copy.edit({ name: "Prayer", rule: "FREQ=DAILY;UNTIL=20261231" });
    expect(await copy.flush()).toBe(false);
    expect(copy.state().saving).toBe("blocked");
    copy.edit({ rule: "FREQ=DAILY;UNTIL=20270110" });
    expect(await copy.flush()).toBe(true);
  });

  it("can be marked ready, until its name is taken away", async () => {
    const copy = newCopy();
    copy.edit({ name: "Prayer" });
    await copy.flush();
    copy.setReady(true);
    expect(await copy.flush()).toBe(true);
    copy.edit({ place: "Gym" });
    expect(await copy.flush()).toBe(true);
    expect((await stored(copy.id)).draft?.ready).toBe(true);
    copy.edit({ name: " " });
    expect(await copy.flush()).toBe(true);
    expect((await stored(copy.id)).draft?.ready).toBe(false);
  });
});

describe("two people at one draft", () => {
  async function conflict() {
    const mine = newCopy();
    mine.edit({ name: "Prayer" });
    await mine.flush();
    const theirs = await someoneElse(mine.id);
    theirs.edit({ place: "Chapel" });
    await theirs.flush();
    mine.edit({ place: "Gym" });
    expect(await mine.flush()).toBe(false);
    return { mine, theirs };
  }

  it("never lose the newer work: the later one is asked", async () => {
    const { mine } = await conflict();
    expect(mine.state()).toMatchObject({
      fields: { place: "Gym" },
      newer: { draft: { changes: { place: "Chapel" } } },
    });
    // Typing on does not save over it either.
    mine.edit({ place: "Gymnasium" });
    expect(await mine.flush()).toBe(false);
    expect((await stored(mine.id)).draft?.changes.place).toBe("Chapel");
  });

  it("can keep the other's", async () => {
    const { mine } = await conflict();
    mine.resolve("theirs");
    expect(mine.state()).toMatchObject({ fields: { place: "Chapel" }, newer: null });
    expect(await mine.flush()).toBe(true);
  });

  it("can keep their own", async () => {
    const { mine } = await conflict();
    mine.resolve("mine");
    expect(await mine.flush()).toBe(true);
    expect((await stored(mine.id)).draft?.changes.place).toBe("Gym");
  });

  it("are not asked when only the ready mark changed", async () => {
    const mine = newCopy();
    mine.edit({ name: "Prayer" });
    await mine.flush();
    const theirs = await someoneElse(mine.id);
    theirs.setReady(true);
    await theirs.flush();
    mine.edit({ place: "Gym" });
    expect(await mine.flush()).toBe(true);
    expect(mine.state().newer).toBeNull();
  });

  it("see each other's saves when they come back to the tab", async () => {
    const mine = newCopy();
    mine.edit({ name: "Prayer" });
    await mine.flush();
    const theirs = await someoneElse(mine.id);
    theirs.edit({ name: "Evening Prayer" });
    await theirs.flush();
    await mine.refresh();
    expect(mine.state().fields.name).toBe("Evening Prayer");
  });

  it("bring a draft back that one of them deleted while the other was writing", async () => {
    const mine = newCopy();
    mine.edit({ name: "Prayer" });
    await mine.flush();
    await api.discardDraft(mine.id, mine.state().latest?.draft?.version ?? "");
    mine.edit({ name: "Evening Prayer" });
    expect(await mine.flush()).toBe(true);
    expect(await drafts()).toMatchObject([{ fields: { name: "Evening Prayer" } }]);
  });

  it("find it gone when one of them deleted it while the other was away", async () => {
    const mine = newCopy();
    mine.edit({ name: "Prayer" });
    await mine.flush();
    await api.discardDraft(mine.id, mine.state().latest?.draft?.version ?? "");
    await mine.refresh();
    expect(mine.state().gone).toBe(true);
  });
});

describe("changes to a published event", () => {
  it("are kept as only what is different", async () => {
    const copy = await openPublished();
    expect(copy.state()).toMatchObject({ fields: { date: "2027-01-06" }, saving: "saved" });
    copy.edit({ place: "Gym" });
    await copy.flush();
    expect((await stored(copy.id)).draft?.changes).toEqual({ place: "Gym" });
    copy.edit({ place: "" });
    await copy.flush();
    expect((await stored(copy.id)).draft).toBeNull();
    expect(copy.isSettled).toBe(true);
  });

  it("go on from the published event when someone publishes them meanwhile", async () => {
    const copy = await openPublished();
    copy.edit({ place: "Gym" });
    await copy.flush();
    const { draft, event } = copy.state().latest as DraftAnswer;
    await api.publish(copy.id, {
      date: "2027-01-06",
      loseDates: false,
      revision: event?.revision ?? null,
      scope: "this",
      version: draft?.version ?? "",
    });
    copy.edit({ details: "Bring a friend" });
    expect(await copy.flush()).toBe(true);
    expect(await stored(copy.id)).toMatchObject({
      draft: { changes: { details: "Bring a friend" } },
      event: { fields: { place: "Gym" }, revision: 3 },
    });
  });
});

describe("a date the event loses meanwhile", () => {
  const ENDS_ON_THE_6TH = { rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270106" };

  it("keeps its changes until someone picks another", async () => {
    const copy = await openPublished("2027-01-13");
    await publishElsewhere(copy.id, ENDS_ON_THE_6TH);
    for (const place of ["Gym", "Gymnasium"]) {
      copy.edit({ place });
      expect(await copy.flush()).toBe(true);
      expect(copy.state()).toMatchObject({
        fields: { date: "2027-01-06", place },
        latest: { draft: { changes: { place }, fromDate: "2027-01-13" } },
      });
      expect(isDateGone(copy.state())).toBe(true);
    }

    copy.takeShownDate();
    expect(await copy.flush()).toBe(true);
    expect(copy.state().latest?.draft).toMatchObject({
      changes: { place: "Gymnasium" },
      fromDate: "2027-01-06",
    });
    expect(isDateGone(copy.state())).toBe(false);
  });

  it("keeps a change that the date shown instead has already", async () => {
    const copy = await openPublished("2027-01-13");
    await publishElsewhere(copy.id, { ...ENDS_ON_THE_6TH, place: "Gym" });
    copy.edit({ place: "Gym" });
    await copy.flush();
    copy.edit({ details: "Bring a friend." });
    expect(await copy.flush()).toBe(true);
    expect((await stored(copy.id)).draft).toMatchObject({
      changes: { details: "Bring a friend.", place: "Gym" },
      fromDate: "2027-01-13",
    });

    // For the date on screen, only what is different is a change.
    copy.takeShownDate();
    expect(isDateGone(copy.state())).toBe(false);
    expect(await copy.flush()).toBe(true);
    expect((await stored(copy.id)).draft?.changes).toEqual({ details: "Bring a friend." });
  });

  it("takes a repeat that was chosen for it along to the next", async () => {
    const copy = await openPublished("2027-01-13");
    await publishElsewhere(copy.id, ENDS_ON_THE_6TH);
    copy.edit({ rule: "FREQ=MONTHLY;BYMONTHDAY=13" });
    expect(await copy.flush()).toBe(true);
    copy.takeShownDate();
    expect(await copy.flush()).toBe(true);
    expect((await stored(copy.id)).draft).toMatchObject({
      changes: { rule: "FREQ=MONTHLY;BYMONTHDAY=6" },
      fromDate: "2027-01-06",
    });
  });
});

describe("a published event that changes under someone's work", () => {
  it("keeps what they typed while a save was under way to what they typed", async () => {
    const copy = await openPublished("2027-01-13");
    await publishElsewhere(copy.id, {
      place: "Chapel",
      rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270106",
    });
    copy.edit({ name: "Teen Night" });
    const saved = copy.flush();
    copy.edit({ details: "Bring a friend." });
    expect(await saved).toBe(true);
    expect((await stored(copy.id)).draft?.changes).toEqual({
      details: "Bring a friend.",
      name: "Teen Night",
    });
    expect(copy.state().fields).toMatchObject({ date: "2027-01-06", place: "Chapel" });
  });

  it("offers a newer draft to someone who was typing when it came", async () => {
    const copy = await openPublished();
    copy.edit({ place: "Gym" });
    await copy.flush();
    const theirs = await someoneElse(copy.id);
    theirs.edit({ place: "Chapel" });
    await theirs.flush();
    copy.edit({ place: "Gymnasium" });
    copy.adopt(await stored(copy.id));
    expect(await copy.flush()).toBe(false);
    expect(copy.state()).toMatchObject({
      fields: { place: "Gymnasium" },
      newer: { draft: { changes: { place: "Chapel" } } },
    });
  });

  it("keeps someone's own work for its own date, over a draft for another", async () => {
    const mine = await openPublished("2027-01-13");
    const theirs = new WorkingCopy(api, mine.id, await api.draft(mine.id, "2027-01-20"));
    theirs.edit({ place: "Chapel" });
    await theirs.flush();
    mine.edit({ details: "Bring a friend." });
    expect(await mine.flush()).toBe(false);
    mine.resolve("mine");
    // Nothing to ask in the meantime: this date is still there.
    expect(isDateGone(mine.state())).toBe(false);
    expect(await mine.flush()).toBe(true);
    expect(await stored(mine.id)).toMatchObject({
      draft: { changes: { details: "Bring a friend." }, fromDate: "2027-01-13" },
      event: { originalDate: "2027-01-13" },
    });
    expect((await stored(mine.id)).draft?.changes).toEqual({ details: "Bring a friend." });
  });
});

describe("a date that is moved", () => {
  it("takes its repeat along, from where the repeat was chosen", () => {
    const copy = newCopy();
    copy.edit({ date: "2027-01-31", rule: "FREQ=MONTHLY;BYMONTHDAY=-1" });
    // The browser reports each day on the way to the 28th.
    copy.moveTo("2027-02-02");
    copy.moveTo("2027-02-28");
    expect(copy.state().fields.rule).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
    copy.moveTo("2027-01-15");
    expect(copy.state().fields).toMatchObject({
      date: "2027-01-15",
      rule: "FREQ=MONTHLY;BYMONTHDAY=15",
    });
  });

  it("is no change to the repeat of a published event, there or back", async () => {
    const copy = await openPublished();
    copy.moveTo("2027-01-07");
    expect(await copy.flush()).toBe(true);
    expect(copy.state().latest?.draft?.changes).toEqual({ date: "2027-01-07" });
    await publishTo(copy, "this");

    const again = new WorkingCopy(api, copy.id, await api.draft(copy.id, "2027-01-06"));
    expect(again.state().fields.date).toBe("2027-01-07");
    again.moveTo("2027-01-08");
    again.moveTo("2027-01-07");
    expect(again.isSettled).toBe(true);

    // It is still a Wednesday that was moved, so the Wednesdays move by as much as it does.
    const ends = "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270331";
    again.edit({ rule: ends });
    again.moveTo("2027-01-08");
    expect(again.state().fields.rule).toBe("FREQ=WEEKLY;BYDAY=FR;WKST=SU;UNTIL=20270402");
    again.moveTo("2027-01-07");
    expect(again.state().fields.rule).toBe(ends);
    expect(await again.flush()).toBe(true);
    expect(again.state().latest?.draft?.changes).toEqual({ rule: ends });
  });
});

describe("publishing", () => {
  it("knows it was done when only the answer was lost", async () => {
    const copy = newCopy();
    copy.edit({ name: " First Friday Prayer " });
    await copy.flush();
    breaks = "answer";
    await expect(publishTo(copy, "all")).rejects.toThrow("Failed to fetch");
    expect(copy.state()).toMatchObject({ isDone: false, isPublishing: false });
    breaks = undefined;
    expect(await publishTo(copy, "all")).toBe(true);
    expect(copy.state().isDone).toBe(true);
    expect(await drafts()).toEqual([]);
    expect((await stored(copy.id)).event).toMatchObject({
      fields: { name: "First Friday Prayer" },
      revision: 2,
    });
  });

  it("never takes someone else's for its own, though the date on screen looks the same", async () => {
    const mine = await openPublished();
    mine.edit({ place: "Gym" });
    await mine.flush();
    const theirs = await someoneElse(mine.id);
    expect(await publishTo(theirs, "this")).toBe(true);

    await expect(publishTo(mine, "all")).rejects.toMatchObject({
      failure: { code: "CALENDAR_DRAFT_CHANGED" },
    });
    expect(mine.state().isDone).toBe(false);
    const placeOn = async (date: string) => (await api.draft(mine.id, date)).event?.fields.place;
    expect([await placeOn("2027-01-06"), await placeOn("2027-01-13")]).toEqual(["Gym", ""]);
  });

  it("takes nothing more into the form until the answer is here", async () => {
    const copy = newCopy();
    copy.edit({ name: "First Friday Prayer" });
    await copy.flush();
    breaks = "request";
    const refused = publishTo(copy, "all");
    copy.edit({ details: "Typed too late" });
    copy.moveTo("2027-01-08");
    expect(copy.state().fields).toMatchObject({ date: "2027-01-01", details: "" });
    await expect(refused).rejects.toThrow("Failed to fetch");

    breaks = undefined;
    copy.edit({ details: "Bring a friend" });
    expect(await copy.flush()).toBe(true);
    expect(await publishTo(copy, "all")).toBe(true);
    expect((await stored(copy.id)).event?.fields.details).toBe("Bring a friend");
  });

  it("is only ever for the draft that was looked over", async () => {
    const copy = await openPublished();
    copy.edit({ place: "Gym" });
    await copy.flush();
    const lookedOver = reviewedIn(copy);
    const theirs = await someoneElse(copy.id);
    theirs.edit({ place: "Chapel" });
    await theirs.flush();
    await copy.refresh();
    await expect(
      copy.publish(lookedOver, { loseDates: false, scope: "all" }),
    ).rejects.toMatchObject({ failure: { code: "CALENDAR_DRAFT_CHANGED" } });
    expect(copy.state()).toMatchObject({ fields: { place: "Chapel" }, isDone: false });
    expect((await stored(copy.id)).event).toMatchObject({ fields: { place: "" }, revision: 2 });
  });

  it("is only ever for the event that was looked over", async () => {
    const copy = await openPublished();
    copy.edit({ place: "Gym" });
    await copy.flush();
    const lookedOver = reviewedIn(copy);
    const dates = { cancelled: true, date: "2027-01-13", revision: 2, scope: "this" };
    await ask("publish", "POST", `events/${copy.id}/cancel`, dates);
    await copy.refresh();
    expect(reviewedIn(copy)).toEqual({ ...lookedOver, revision: 3 });
    await expect(copy.publish(lookedOver, { loseDates: true, scope: "all" })).rejects.toMatchObject(
      { failure: { code: "CALENDAR_EVENT_CHANGED" } },
    );
    expect(copy.state().isDone).toBe(false);
    expect(await stored(copy.id)).toMatchObject({
      draft: { changes: { place: "Gym" } },
      event: { fields: { place: "" }, revision: 3 },
    });
  });

  it("knows it was done though the event has changed again since", async () => {
    const copy = await openPublished();
    copy.edit({ place: "Gym" });
    await copy.flush();
    const lookedOver = reviewedIn(copy);
    breaks = "answer";
    await expect(publishTo(copy, "all")).rejects.toThrow("Failed to fetch");
    breaks = undefined;
    const dates = { cancelled: true, date: "2027-01-13", revision: 3, scope: "this" };
    await ask("publish", "POST", `events/${copy.id}/cancel`, dates);
    await copy.refresh();
    expect(await copy.publish(lookedOver, { loseDates: false, scope: "all" })).toBe(true);
    expect((await stored(copy.id)).event).toMatchObject({ revision: 4 });
  });

  it("waits for what could not be stored", async () => {
    const copy = newCopy();
    copy.edit({ name: "Bake Sale" });
    await copy.flush();
    breaks = "request";
    copy.edit({ place: "Gym" });
    expect(await publishTo(copy, "all")).toBe(false);
    breaks = undefined;
    expect((await stored(copy.id)).event).toBeNull();
  });
});

describe("throwing a draft away", () => {
  it("says what went with it", async () => {
    const unpublished = newCopy();
    unpublished.edit({ name: "Bake Sale" });
    await unpublished.flush();
    expect(await unpublished.discard()).toBe("event");

    const changed = await openPublished();
    changed.edit({ place: "Gym" });
    expect(await changed.discard()).toBe("changes");
    expect(await stored(changed.id)).toMatchObject({ draft: null, event: { revision: 2 } });
  });

  it("leaves an event alone that someone published first", async () => {
    const copy = newCopy();
    copy.edit({ name: "Bake Sale" });
    await copy.flush();
    expect(await publishTo(await someoneElse(copy.id), "all")).toBe(true);
    copy.edit({ place: "Gym" });
    expect(await copy.discard()).toBeUndefined();
    // What was typed since is a change to the published event now.
    expect(await stored(copy.id)).toMatchObject({
      draft: { changes: { place: "Gym" } },
      event: { fields: { name: "Bake Sale", place: "" } },
    });
  });

  it("throws away only the one that someone was asked about", async () => {
    const copy = await openPublished();
    copy.edit({ place: "Gym" });
    await copy.flush();
    const { version } = reviewedIn(copy);
    const theirs = await someoneElse(copy.id);
    theirs.edit({ place: "Chapel" });
    await theirs.flush();
    await copy.refresh();
    expect(await copy.discard(version)).toBeUndefined();
    expect(copy.state().isDone).toBe(false);
    expect(await drafts()).toMatchObject([{ fields: { place: "Chapel" } }]);
    expect(await copy.discard(reviewedIn(copy).version)).toBe("changes");
    expect(await drafts()).toEqual([]);
  });

  it("throws away what never got stored, but no draft that came after", async () => {
    const copy = await openPublished();
    breaks = "request";
    copy.edit({ place: "Gym" });
    await copy.flush();
    breaks = undefined;
    // What was typed is stored after all, so there is more to throw away than was asked about.
    expect(await copy.discard(null)).toBeUndefined();
    expect(await drafts()).toMatchObject([{ fields: { place: "Gym" } }]);

    const blocked = await openPublished();
    blocked.edit({ rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20261201" });
    expect(await blocked.flush()).toBe(false);
    expect(await blocked.discard(null)).toBe("changes");
    expect(blocked.state().isDone).toBe(true);
  });

  it("shows the newer one first, when someone else has changed it", async () => {
    const copy = newCopy();
    copy.edit({ name: "Bake Sale" });
    await copy.flush();
    const theirs = await someoneElse(copy.id);
    theirs.edit({ name: "Cake Sale" });
    await theirs.flush();
    await expect(copy.discard()).rejects.toMatchObject({ status: 409 });
    expect(copy.state()).toMatchObject({ fields: { name: "Cake Sale" }, isDone: false });
    expect(await drafts()).toHaveLength(1);
  });
});

it("makes ids the server takes", () => {
  const ids = Array.from({ length: 200 }, newId);
  expect(new Set(ids).size).toBe(200);
  expect(
    ids.every((id) => /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u.test(id)),
  ).toBe(true);
});
