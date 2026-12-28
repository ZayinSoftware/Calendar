// @vitest-environment happy-dom
import "./support/node-url.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Changed,
  DraftAnswer,
  DraftsAnswer,
  EventAnswer,
  OccurrencesAnswer,
} from "../src/shared/api.js";
import type { EventFields } from "../src/shared/event.js";
import { newId } from "../src/ui/api.js";
import { type Ask, type Level, openCalendar } from "./support/calendar.js";
import { openTestDatabase, type TestDatabase } from "./support/database.js";
import {
  button,
  closeCalendar,
  hostNavigation,
  leaveCalendar,
  mountCalendar,
  press,
  settle,
  setWidth,
} from "./support/mounted.js";

/** Writing, publishing, and cancelling, from the page down to a real database. */

let database: TestDatabase;
let ask: Ask;
/** Set to keep requests from getting through. */
let isOffline: boolean;
/** What a publish waits for on its way to the server. */
let holdsPublish: Promise<void> | undefined;
/** Set to keep the answer to a publish from getting back. */
let losesAnswer: boolean;

beforeAll(async () => {
  database = await openTestDatabase();
  ({ ask } = await openCalendar(database.executor));
});

afterAll(() => database.close());

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-26T18:00:00Z"), toFake: ["Date"] });
  setWidth(1100);
  isOffline = false;
  holdsPublish = undefined;
  losesAnswer = false;
  await database.sql("delete from calendar_events");
});

afterEach(async () => {
  await closeCalendar();
  vi.useRealTimers();
});

const PERMISSIONS: Readonly<Record<Level, readonly string[]>> = {
  nobody: [],
  publish: ["calendar.events.read", "calendar.events.write", "calendar.events.publish"],
  read: ["calendar.events.read"],
  write: ["calendar.events.read", "calendar.events.write"],
};

/** Opens Calendar at an address, for someone at this level. */
async function open(path: string, level: Level = "publish") {
  const host = hostNavigation(path);
  const page = await mountCalendar({
    navigation: host.navigation,
    permissions: PERMISSIONS[level],
    request: async (to, init) => {
      if (to.endsWith("/publish")) {
        await holdsPublish;
      }
      if (isOffline) {
        throw new TypeError("Failed to fetch");
      }
      const { body, status } = await ask(
        level,
        (init?.method ?? "GET") as "GET",
        to,
        init?.body == null ? undefined : JSON.parse(init.body as string),
      );
      if (losesAnswer && to.endsWith("/publish")) {
        throw new TypeError("Failed to fetch");
      }
      return Response.json(body, { status });
    },
  });
  await shows(page, "main, h1");
  return { ...host, page };
}

/** Waits for something to be on the page: requests here take as long as the database does. */
const shows = (page: HTMLElement, selector: string): Promise<HTMLElement> =>
  vi.waitFor(() => {
    const found = page.querySelector<HTMLElement>(selector);
    if (found === null) {
      throw new Error(`Nothing matches ${selector}`);
    }
    return found;
  });
const says = (page: HTMLElement, text: string) =>
  vi.waitFor(() => expect(page.textContent).toContain(text), { timeout: 4_000 });
const saysNot = (page: HTMLElement, text: string) =>
  vi.waitFor(() => expect(page.textContent).not.toContain(text), { timeout: 4_000 });

/** The field with this label. */
function field(page: HTMLElement, label: string): HTMLInputElement {
  const found = [...page.querySelectorAll<HTMLInputElement>("input, textarea, button")].find(
    (control) =>
      control.getAttribute("aria-label") === label ||
      [...page.querySelectorAll("label")].some(
        (one) =>
          one.textContent === label &&
          (one.contains(control) || (control.id !== "" && one.htmlFor === control.id)),
      ),
  );
  if (found === undefined) {
    throw new Error(`No field ${label}`);
  }
  return found;
}

async function type(page: HTMLElement, label: string, text: string): Promise<void> {
  const control = field(page, label);
  const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype.prototype, "value")?.set?.call(control, text);
  control.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

async function choose(page: HTMLElement, label: string, option: string): Promise<void> {
  field(page, label).click();
  await settle();
  [...page.querySelectorAll<HTMLElement>("[role=option]")]
    .find((one) => one.textContent === option)
    ?.click();
  await settle();
}

const dialog = (page: HTMLElement) => shows(page, "[role=dialog]");

/** Comes back to the tab, which looks for what is new. */
async function comeBack(page: HTMLElement): Promise<void> {
  page.ownerDocument.dispatchEvent(new Event("visibilitychange"));
  await settle();
}

/** Goes to another tab, before which everything is saved. */
async function leaveTab(page: HTMLElement): Promise<void> {
  const visibility = vi.spyOn(page.ownerDocument, "visibilityState", "get");
  visibility.mockReturnValue("hidden");
  await comeBack(page);
  visibility.mockRestore();
}

const CHANGED = "Someone else has just changed this. Look it over first.";

const weekly: EventFields = {
  date: "2026-12-30",
  details: "",
  name: "Youth Night",
  place: "Fellowship Hall",
  rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU",
  time: { allDay: false, minutes: 90, start: "18:30" },
  visibility: "public",
};

async function drafted(fields: Partial<EventFields> = {}): Promise<DraftAnswer> {
  const { body } = await ask<DraftAnswer>("write", "POST", "drafts", {
    fields: { ...weekly, ...fields },
    id: newId(),
  });
  return body;
}

async function published(fields: Partial<EventFields> = {}): Promise<string> {
  const { draft, id } = await drafted(fields);
  const publish = { date: null, loseDates: false, revision: null, scope: "all" };
  await ask<Changed>("publish", "POST", `events/${id}/publish`, {
    ...publish,
    version: draft?.version,
  });
  return id;
}

const eventOn = async (id: string, date: string) =>
  (await ask<EventAnswer>("read", "GET", `events/${id}?date=${date}`)).body;
/** Someone else cancels one date, or brings it back. The revision that makes. */
async function cancel(id: string, date: string, cancelled = true): Promise<number> {
  const { revision } = await eventOn(id, date);
  const dates = { cancelled, date, revision, scope: "this" };
  return (await ask<Changed>("publish", "POST", `events/${id}/cancel`, dates)).body.revision;
}

const draftsNow = async () => (await ask<DraftsAnswer>("write", "GET", "drafts")).body.drafts;

/** Someone else saves the changes to an event last, with a place of their own. */
async function writeElsewhere(id: string): Promise<void> {
  const [draft] = await draftsNow();
  const { status } = await ask("write", "PUT", `drafts/${id}`, {
    changes: { place: "Chapel" },
    date: "2026-12-30",
    ready: false,
    revision: 2,
    version: draft?.version,
  });
  expect(status).toBe(200);
}
/** Every date in the weeks of a month, with whether it is on. */
const datesIn = async (from: string, to: string) =>
  (
    await ask<OccurrencesAnswer>("read", "GET", `occurrences?from=${from}&to=${to}`)
  ).body.occurrences.map(({ cancelled, date }) => (cancelled ? `${date} cancelled` : date));

describe("a new event", () => {
  it("starts on the empty day that was clicked, and leaves nothing untouched", async () => {
    const { goTo, navigation, page } = await open("");
    const day = [...page.querySelectorAll("td")].find((cell) =>
      cell.textContent?.includes("January 1, 2027"),
    );
    day?.querySelector<HTMLElement>(".calendar-day__empty")?.click();
    await shows(page, "input");
    expect(field(page, "Date").value).toBe("2027-01-01");
    expect(field(page, "Internal").checked).toBe(true);
    expect(document.activeElement).toBe(field(page, "Event name"));
    expect(navigation.location().path).toMatch(/^events\/new\/[\da-f-]{36}\/2027-01-01$/u);

    goTo("events");
    await says(page, "No events yet");
    expect(await draftsNow()).toEqual([]);
  });

  it("is saved while it is written, at the address it began with, and then published", async () => {
    const { navigation, page } = await open("");
    await press(page, /New event/);
    const { path } = navigation.location();
    await type(page, "Event name", "First Friday Prayer");
    await type(page, "Date", "2027-01-01");
    await choose(page, "Repeats", "Every month on the first Friday");
    expect(page.textContent).toContain(
      "Next datesFri, Jan 1Fri, Feb 5Fri, Mar 5Fri, Apr 2Fri, May 7",
    );
    await says(page, "Saved");
    expect(navigation.location().path).toBe(path);
    expect(await draftsNow()).toMatchObject([
      { fields: { name: "First Friday Prayer", rule: "FREQ=MONTHLY;BYDAY=1FR" } },
    ]);

    await press(page, /^Publish$/);
    await says(page, "Published");
    // Back on the month it came from, turned to where the event is.
    expect(page.querySelector("h1")?.textContent).toBe("January 2027");
    await vi.waitFor(() => button(page, /First Friday Prayer, internal/));
    expect(await draftsNow()).toEqual([]);
  });

  it("asks for a name before it is published", async () => {
    const { page } = await open("events");
    await press(page, /New event/);
    await type(page, "Where", "Sanctuary");
    await press(page, /^Publish$/);
    expect(page.textContent).toContain("Give the event a name first.");
    expect(document.activeElement).toBe(field(page, "Event name"));
    await type(page, "Event name", "Baptism");
    expect(page.textContent).not.toContain("Give the event a name first.");
  });

  it("stays here when it cannot be saved, and is offered after leaving", async () => {
    const { goTo, page } = await open("events");
    await press(page, /New event/);
    isOffline = true;
    await type(page, "Event name", "Quilting");
    await says(page, "Not saved");
    goTo("events");
    await says(page, "“Quilting” isn't saved yet.");

    isOffline = false;
    await press(page, /^Open$/);
    expect(field(page, "Event name").value).toBe("Quilting");
    document.dispatchEvent(new Event("visibilitychange"));
    await press(page, /^Publish$/);
    await says(page, "Published");
    await saysNot(page, "isn't saved yet");
  });

  it("can be deleted, and brought back with Undo", async () => {
    const { id } = await drafted({ name: "Bake Sale" });
    const { page } = await open(`events/${id}`);
    await press(page, /^More$/);
    await press(page, /^Delete draft$/);
    await says(page, "Draft deleted");
    expect(await draftsNow()).toEqual([]);
    await press(page, /^Undo$/);
    await vi.waitFor(() => button(page, /Bake Sale/));
    expect(await draftsNow()).toMatchObject([{ id }]);
  });

  it("keeps a place for the keyboard when what it was on is gone", async () => {
    await drafted({ name: "Carols", rule: null });
    const { page } = await open("");
    const chip = await vi.waitFor(() => button(page, /Carols/));
    chip.focus();
    chip.click();
    await vi.waitFor(() => button(page, /^More$/));
    await press(page, /^More$/);
    await press(page, /^Delete draft$/);
    await says(page, "Draft deleted");
    const focused = () => (page.getRootNode() as ShadowRoot).activeElement;
    await vi.waitFor(() => expect(focused()?.tagName).toBe("H1"));

    const undo = button(page, /^Undo$/);
    undo.focus();
    undo.click();
    await vi.waitFor(() => button(page, /Carols/));
    expect(focused()?.tagName).toBe("H1");
  });

  it("is said to be gone when someone deleted it before it could be published", async () => {
    const { draft, id } = await drafted({ name: "Bake Sale", rule: null });
    const { page } = await open(`events/${id}`);
    await ask("write", "DELETE", `drafts/${id}?version=${draft?.version}`);
    await press(page, /^Publish$/);
    await says(page, "Someone else has deleted this draft");
  });
});

describe("a publish whose answer never arrives", () => {
  const LOST = "That didn't work. Try again.";

  it("is known for what it was when someone tries again", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2027-01-06`);
    await type(page, "Where", "Gym");
    const publishToAll = async () => {
      await press(page, /^Publish$/);
      const question = await dialog(page);
      question.querySelector<HTMLElement>("input[value=all]")?.click();
      await press(question, /^Publish$/);
    };
    losesAnswer = true;
    await publishToAll();
    await says(page, LOST);
    losesAnswer = false;
    await press(await dialog(page), /^Publish$/);
    await says(page, "Published");
    expect(await eventOn(id, "2027-01-13")).toMatchObject({
      fields: { place: "Gym" },
      revision: 3,
    });
  });

  it("is no problem any more once the page has seen the event", async () => {
    const { id } = await drafted({ name: "Bake Sale", rule: null });
    const { page } = await open(`events/${id}`);
    losesAnswer = true;
    await press(page, /^Publish$/);
    await says(page, LOST);
    document.dispatchEvent(new Event("visibilitychange"));
    await saysNot(page, LOST);
    expect(() => button(page, /^Publish$/)).toThrow();
    expect(await draftsNow()).toEqual([]);
  });
});

describe("while an event is being published", () => {
  /** Presses Publish on an event with one date, and holds the request back. */
  async function publishing() {
    const { id } = await drafted({ name: "Bake Sale", rule: null });
    const opened = await open(`events/${id}`);
    let release = () => {};
    holdsPublish = new Promise((resolve) => {
      release = resolve;
    });
    await press(opened.page, /^Publish$/);
    await says(opened.page, "Publishing…");
    return { ...opened, id, release };
  }

  it("its form takes nothing that would be lost", async () => {
    const { id, page, release } = await publishing();
    expect(field(page, "Details").closest("[inert]")).not.toBeNull();
    await type(page, "Details", "Typed too late");
    expect(field(page, "Details").value).toBe("");
    release();
    await says(page, "Published");
    expect((await eventOn(id, "2026-12-30")).fields).toMatchObject({
      details: "",
      name: "Bake Sale",
    });
    expect(await draftsNow()).toEqual([]);
  });

  it("its form comes back when it could not be", async () => {
    const { page, release } = await publishing();
    isOffline = true;
    release();
    await says(page, "That didn't work. Try again.");
    isOffline = false;
    expect(field(page, "Details").closest("[inert]")).toBeNull();
    await type(page, "Details", "Bring a friend.");
    await vi.waitFor(async () =>
      expect(await draftsNow()).toMatchObject([{ fields: { details: "Bring a friend." } }]),
    );
  });

  it("someone who goes elsewhere stays there", async () => {
    const other = await drafted({ name: "Choir Practice" });
    const { goTo, navigation, page, release } = await publishing();
    goTo(`events/${other.id}`);
    await vi.waitFor(() => expect(field(page, "Event name").value).toBe("Choir Practice"));
    release();
    await says(page, "Published");
    expect(navigation.location().path).toBe(`events/${other.id}`);
  });
});

describe("a draft on the month", () => {
  /** Opens its card, and then someone else does something to it. */
  async function cardOf(meanwhile: (opened: DraftAnswer) => Promise<unknown>) {
    const opened = await drafted({ name: "Bake Sale", rule: null });
    const { page } = await open("");
    await press(page, /Bake Sale/);
    await dialog(page);
    await meanwhile(opened);
    await press(page, /^More$/);
    await press(page, /^Delete draft$/);
    return { id: opened.id, page };
  }

  it("can be deleted from its card", async () => {
    const { page } = await cardOf(async () => undefined);
    await says(page, "Draft deleted");
    expect(await draftsNow()).toEqual([]);
  });

  it("is not deleted when someone has written more in it since", async () => {
    const { id, page } = await cardOf(({ draft, id }) =>
      ask("write", "PUT", `drafts/${id}`, {
        changes: { ...draft?.changes, name: "Cake Sale" },
        date: null,
        ready: false,
        revision: null,
        version: draft?.version,
      }),
    );
    await says(page, "This event has just changed. Look at it again first.");
    await vi.waitFor(() => button(page, /Cake Sale/));
    expect(await draftsNow()).toMatchObject([{ fields: { name: "Cake Sale" }, id }]);
  });

  it("is not deleted when someone has published it and begun changes since", async () => {
    const { id, page } = await cardOf(async ({ draft, id }) => {
      await ask("publish", "POST", `events/${id}/publish`, {
        date: null,
        loseDates: false,
        revision: null,
        scope: "all",
        version: draft?.version,
      });
      const { status } = await ask("write", "PUT", `drafts/${id}`, {
        changes: { place: "Gym" },
        date: "2026-12-30",
        ready: false,
        revision: 2,
        version: null,
      });
      expect(status).toBe(200);
    });
    await says(page, "This event has just changed. Look at it again first.");
    expect(page.textContent).not.toContain("Undo");
    expect(await draftsNow()).toMatchObject([{ fields: { place: "Gym" }, id, published: true }]);
  });
});

describe("changes to a published event", () => {
  it("are published to the dates someone chooses", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2027-01-06`);
    expect(page.textContent).not.toContain("Publish");
    await type(page, "Starts", "19:00");
    // The event keeps its length.
    expect(field(page, "Ends").value).toBe("20:30");
    expect(page.textContent).toContain("Unpublished");
    await press(page, /^Publish$/);

    const question = await dialog(page);
    expect(question.textContent).toContain("Publish this change to");
    expect(question.textContent).toContain("This eventWed, Jan 6");
    expect(document.activeElement).toBe(question.querySelector("input[value=this]"));
    // Nothing has changed for anyone else until then.
    expect((await eventOn(id, "2027-01-06")).fields.time.start).toBe("18:30");
    question.querySelector<HTMLElement>("input[value=following]")?.click();
    await press(question, /^Publish$/);
    await says(page, "Published");
    const starts = async (date: string) => (await eventOn(id, date)).fields.time.start;
    expect(await starts("2026-12-30")).toBe("18:30");
    expect(await starts("2027-01-06")).toBe("19:00");
    expect(await starts("2027-02-03")).toBe("19:00");
  });

  it("are for more than one date when they change how it repeats", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2027-01-06`);
    await choose(page, "Repeats", "Every other week on Wednesday");
    await press(page, /^Publish$/);
    const question = await dialog(page);
    expect([...question.querySelectorAll("input")].map((one) => one.value)).toEqual([
      "following",
      "all",
    ]);
  });

  it("leave a date that was moved on its own where it is", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2027-01-06`);
    await type(page, "Date", "2027-01-07");
    await press(page, /^Publish$/);
    await press(await dialog(page), /^Publish$/);
    await says(page, "Published");

    const { page: again } = await open(`events/${id}/2027-01-06`);
    expect(again.textContent).toContain("Every week on Wednesday");
    expect(again.textContent).toContain("Thu, Jan 7Wed, Jan 13");
    await choose(again, "Repeats", "Custom");
    await press(again, /^Monday$/);
    expect(field(again, "Date").value).toBe("2027-01-07");
    await press(again, /^Publish$/);
    const question = await dialog(again);
    question.querySelector<HTMLElement>("input[value=following]")?.click();
    await press(question, /^Publish$/);
    await says(again, "Published");
    expect(await datesIn("2026-12-27", "2027-01-16")).toEqual([
      "2026-12-30",
      "2027-01-07",
      "2027-01-11",
      "2027-01-13",
    ]);
  });

  it("name the single dates that would lose theirs first", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2027-01-06`);
    await type(page, "Where", "Gym");
    await press(page, /^Publish$/);
    await press(await dialog(page), /^Publish$/);
    await says(page, "Published");
    await closeCalendar();

    const again = await open(`events/${id}/2026-12-30`);
    await choose(again.page, "Repeats", "Every month on the 30th");
    await press(again.page, /^Publish$/);
    const question = await dialog(again.page);
    question.querySelector<HTMLElement>("input[value=all]")?.click();
    await press(question, /^Publish$/);
    await says(again.page, "Some dates will lose their changes");
    expect((await dialog(again.page)).textContent).toContain("Wed, Jan 6");
    expect((await eventOn(id, "2027-01-06")).fields.place).toBe("Gym");

    await press(await dialog(again.page), /^Publish anyway$/);
    await says(again.page, "Published");
    expect(await datesIn("2026-12-28", "2027-02-27")).toEqual(["2026-12-30", "2027-01-30"]);
  });

  it("show what someone else wrote before either is stored over the other", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2026-12-30`);
    const opened = (await ask<DraftAnswer>("write", "GET", `drafts/${id}?date=2026-12-30`)).body;
    await ask("write", "PUT", `drafts/${id}`, {
      changes: { place: "Gym" },
      date: "2026-12-30",
      ready: false,
      revision: opened.event?.revision,
      version: null,
    });
    await type(page, "Where", "Chapel");
    await says(page, "Someone else has changed this too");
    expect(page.querySelector(".calendar-theirs")?.textContent).toContain("Gym");
    expect((button(page, /^Publish$/) as HTMLButtonElement).disabled).toBe(true);

    await press(page, /^Keep mine$/);
    await vi.waitFor(async () =>
      expect(await draftsNow()).toMatchObject([{ fields: { place: "Chapel" } }]),
    );
  });

  it("say when the event itself has changed since", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2026-12-30`);
    await type(page, "Where", "Gym");
    await says(page, "Saved");
    const { revision } = await eventOn(id, "2026-12-30");
    const dates = { cancelled: true, date: "2027-01-06", revision, scope: "this" };
    await ask("publish", "POST", `events/${id}/cancel`, dates);

    await press(page, /^Publish$/);
    await press(await dialog(page), /^Publish$/);
    await says(page, CHANGED);
    // Said once, not twice in other words.
    expect(page.textContent).not.toContain("The event has changed since");
    await press(page, /^Publish$/);
    await press(await dialog(page), /^Publish$/);
    await says(page, "Published");
    expect((await eventOn(id, "2026-12-30")).fields.place).toBe("Gym");
  });

  it("say when the event has changed while they were being saved", async () => {
    const id = await published({ rule: null });
    const { page } = await open(`events/${id}`);
    await cancel(id, "2026-12-30");
    await type(page, "Where", "Gym");
    await press(page, /^Publish$/);
    await says(page, CHANGED);
    await shows(page, ".calendar-editor__state");
    expect(page.querySelector(".calendar-editor__state")?.textContent).toContain("Cancelled");
    expect(await eventOn(id, "2026-12-30")).toMatchObject({
      fields: { place: "Fellowship Hall" },
      revision: 3,
    });
    await press(page, /^Publish$/);
    await says(page, "Published");
    expect((await eventOn(id, "2026-12-30")).fields.place).toBe("Gym");
  });

  it("ask for another date when someone else has removed theirs", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2027-01-13`);
    const { body: theirs } = await ask<DraftAnswer>("write", "PUT", `drafts/${id}`, {
      changes: { rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270106" },
      date: "2026-12-30",
      ready: false,
      revision: 2,
      version: null,
    });
    await ask("publish", "POST", `events/${id}/publish`, {
      date: "2026-12-30",
      loseDates: false,
      revision: 2,
      scope: "all",
      version: theirs.draft?.version,
    });

    await type(page, "Where", "Gym");
    await says(page, "These changes were for Wed, Jan 13, which isn't on the calendar any more.");
    expect((button(page, /^Publish$/) as HTMLButtonElement).disabled).toBe(true);
    expect(await draftsNow()).toMatchObject([{ fields: { place: "Gym" } }]);

    await press(page, /^Use them for Wed, Jan 6$/);
    await saysNot(page, "These changes were for");
    expect(page.textContent).not.toContain("a draft someone began");
    await press(page, /^Publish$/);
    await press(await dialog(page), /^Publish$/);
    await says(page, "Published");
    expect((await eventOn(id, "2027-01-06")).fields.place).toBe("Gym");
    expect((await eventOn(id, "2026-12-30")).fields.place).toBe("Fellowship Hall");
  });

  it("can be thrown away, but not what someone else has written meanwhile", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2026-12-30`);
    await type(page, "Where", "Gym");
    await says(page, "Saved");
    await press(page, /^More$/);
    await press(page, /^Discard changes$/);
    const question = await dialog(page);
    await writeElsewhere(id);
    await comeBack(page);
    await vi.waitFor(() => expect(field(page, "Where").value).toBe("Chapel"));

    await press(question, /Discard changes/);
    await says(page, "This event has just changed. Look at it again first.");
    expect(await draftsNow()).toMatchObject([{ fields: { place: "Chapel" } }]);
  });

  it.each([
    { before: "an earlier version", hasDraft: true },
    { before: "nothing", hasDraft: false },
  ])("can't be thrown away by a question from when $before was stored", async ({ hasDraft }) => {
    const id = await published();
    const { page } = await open(`events/${id}/2026-12-30`);
    if (hasDraft) {
      await type(page, "Where", "Gym");
      await says(page, "Saved");
    }
    isOffline = true;
    await type(page, "Details", "Bring a friend.");
    await press(page, /^More$/);
    await press(page, /^Discard changes$/);
    const question = await dialog(page);
    await says(page, "Not saved");

    // Back online, it is saved while the question is still open, and then someone else writes in it.
    isOffline = false;
    await leaveTab(page);
    await vi.waitFor(async () =>
      expect(await draftsNow()).toMatchObject([{ fields: { details: "Bring a friend." } }]),
    );
    await says(page, "Saved");
    await writeElsewhere(id);
    await comeBack(page);
    await vi.waitFor(() => expect(field(page, "Where").value).toBe("Chapel"));

    await press(question, /Discard changes/);
    await says(page, "This event has just changed. Look at it again first.");
    expect(await draftsNow()).toMatchObject([{ fields: { place: "Chapel" } }]);
  });

  it("can be thrown away", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2026-12-30`);
    await type(page, "Event name", "Youth Evening");
    await press(page, /^More$/);
    await press(page, /^Discard changes$/);
    await press(await dialog(page), /Discard changes/);
    await says(page, "Changes discarded");
    expect(await draftsNow()).toEqual([]);
    expect((await eventOn(id, "2026-12-30")).fields.name).toBe("Youth Night");
  });

  it("are lost by nobody who leaves at once", async () => {
    const id = await published();
    const { page } = await open(`events/${id}/2026-12-30`);
    await type(page, "Details", "Bring a friend.");
    await leaveCalendar();
    await vi.waitFor(async () =>
      expect(await draftsNow()).toMatchObject([{ fields: { details: "Bring a friend." } }]),
    );
  });
});

describe("a question that was left open while someone else changed the event", () => {
  const badges = (page: HTMLElement) => page.querySelector(".calendar-editor__state")?.textContent;

  it.each([
    { cancelled: true, what: "cancelled" },
    { cancelled: false, what: "brought back" },
  ])("publishes nothing once a date was $what", async ({ cancelled }) => {
    const id = await published();
    if (!cancelled) {
      await cancel(id, "2027-01-06");
    }
    const { page } = await open(`events/${id}/2027-01-06`);
    await type(page, "Where", "Gym");
    await press(page, /^Publish$/);
    const question = await dialog(page);
    question.querySelector<HTMLElement>("input[value=all]")?.click();
    const before = await cancel(id, "2027-01-06", cancelled);
    await comeBack(page);
    await vi.waitFor(() => expect(badges(page)?.includes("Cancelled")).toBe(cancelled));

    await press(question, /^Publish$/);
    await says(page, CHANGED);
    expect(page.querySelector("[role=dialog]")).toBeNull();
    expect(await eventOn(id, "2027-01-06")).toMatchObject({
      cancelled,
      fields: { place: "Fellowship Hall" },
      revision: before,
    });
    expect(await draftsNow()).toMatchObject([{ fields: { place: "Gym" } }]);

    await press(page, /^Publish$/);
    await press(await dialog(page), /^Publish$/);
    await says(page, "Published");
    expect((await eventOn(id, "2027-01-06")).fields.place).toBe("Gym");
  });

  it("loses no date that it did not name", async () => {
    const id = await published();
    await cancel(id, "2027-01-06");
    const { page } = await open(`events/${id}/2026-12-30`);
    await choose(page, "Repeats", "Every month on the 30th");
    const publishToAll = async () => {
      await press(page, /^Publish$/);
      const question = await dialog(page);
      question.querySelector<HTMLElement>("input[value=all]")?.click();
      await press(question, /^Publish$/);
      await says(page, "Some dates will lose their changes");
      return dialog(page);
    };
    const question = await publishToAll();
    expect(question.textContent).toContain("Wed, Jan 6");
    expect(question.textContent).not.toContain("Wed, Jan 13");
    await cancel(id, "2027-01-13");
    // Its own date too, which is what shows that the page has seen both.
    const before = await cancel(id, "2026-12-30");
    await comeBack(page);
    await vi.waitFor(() => expect(badges(page)).toContain("Cancelled"));

    await press(question, /^Publish anyway$/);
    await says(page, CHANGED);
    expect(page.querySelector("[role=dialog]")).toBeNull();
    expect((await eventOn(id, "2027-01-13")).revision).toBe(before);
    expect(await draftsNow()).toHaveLength(1);

    const again = await publishToAll();
    expect(again.textContent).toContain("Wed, Jan 6");
    expect(again.textContent).toContain("Wed, Jan 13");
  });
});

describe("someone who may write but not publish", () => {
  it("marks a draft ready, and takes that back", async () => {
    const { id } = await drafted({ name: "Bake Sale" });
    const { goTo, page } = await open(`events/${id}`, "write");
    expect(() => button(page, /^Publish$/)).toThrow();
    await press(page, /^Ready to publish$/);
    await vi.waitFor(async () => expect(await draftsNow()).toMatchObject([{ ready: true }]));
    goTo("events");
    await vi.waitFor(() => button(page, /Bake Sale.*Ready to publish/));

    await press(page, /Bake Sale/);
    await vi.waitFor(() => button(page, /^Not ready yet$/));
    await press(page, /^Not ready yet$/);
    await vi.waitFor(async () => expect(await draftsNow()).toMatchObject([{ ready: false }]));
  });

  it("is offered no way to cancel or delete a published event", async () => {
    const id = await published();
    const { goTo, page } = await open("", "write");
    await press(page, /Youth Night/);
    await vi.waitFor(() => button(page, /^Edit$/));
    expect(() => button(page, /^More$/)).toThrow();
    goTo(`events/${id}/2026-12-30`);
    await shows(page, "input");
    expect(() => button(page, /^More$/)).toThrow();
  });
});

describe("someone who may only read", () => {
  it("sees an event at its address, and no draft", async () => {
    const id = await published({ details: "Games and worship." });
    const { goTo, page } = await open(`events/${id}/2026-12-30`, "read");
    await says(page, "Games and worship.");
    expect(page.querySelector("input")).toBeNull();
    expect(() => button(page, /^Edit$|^More$/)).toThrow();

    goTo(`events/${(await drafted({ name: "Secret" })).id}`);
    await says(page, "This event isn't here any more");
    goTo("");
    await vi.waitFor(() => button(page, /Youth Night/));
    expect(page.querySelector(".calendar-day__empty")).toBeNull();
    expect(() => button(page, /New event/)).toThrow();
  });

  it("is told when the event could not be loaded again", async () => {
    const id = await published({ details: "Games and worship." });
    const { page } = await open(`events/${id}/2026-12-30`, "read");
    await says(page, "Games and worship.");
    isOffline = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await says(page, "This may be out of date.");
    expect(page.textContent).toContain("Games and worship.");
    isOffline = false;
    await press(page, /^Try again$/);
    await saysNot(page, "This may be out of date.");
  });
});

describe("cancelling", () => {
  const choice = async (page: HTMLElement, name: RegExp, action: RegExp, scope: string) => {
    await press(page, name);
    await vi.waitFor(() =>
      expect((button(page, /^More$/) as HTMLButtonElement).disabled).toBe(false),
    );
    await press(page, /^More$/);
    await press(page, action);
    const question = await dialog(page);
    question.querySelector<HTMLElement>(`input[value=${scope}]`)?.click();
    await press(question, action);
  };

  it("crosses out one date, and brings it back", async () => {
    await published({ date: "2026-12-16" });
    const { page } = await open("");
    await choice(page, /Youth Night/, /^Cancel event$/, "this");
    await vi.waitFor(() => button(page, /Youth Night, cancelled/));
    const december = ["2026-12-13", "2026-12-31"] as const;
    expect(await datesIn(...december)).toEqual([
      "2026-12-16 cancelled",
      "2026-12-23",
      "2026-12-30",
    ]);

    await choice(page, /Youth Night, cancelled/, /^Bring back$/, "this");
    await vi.waitFor(async () =>
      expect(await datesIn(...december)).toEqual(["2026-12-16", "2026-12-23", "2026-12-30"]),
    );
  });

  it("crosses out this and the following dates from the editor, which stays open", async () => {
    const id = await published({ date: "2026-12-16" });
    const { page } = await open(`events/${id}/2026-12-23`);
    await press(page, /^More$/);
    await press(page, /^Cancel event$/);
    const question = await dialog(page);
    question.querySelector<HTMLElement>("input[value=following]")?.click();
    await press(question, /^Cancel event$/);
    await says(page, "Event cancelled");
    expect(await datesIn("2026-12-13", "2026-12-31")).toEqual([
      "2026-12-16",
      "2026-12-23 cancelled",
      "2026-12-30 cancelled",
    ]);
    expect(field(page, "Event name").value).toBe("Youth Night");
  });

  it("asks before it cancels an event with one date, and never offers to delete it", async () => {
    await published({ name: "Carols", rule: null });
    const { page } = await open("");
    await press(page, /Carols/);
    await vi.waitFor(() =>
      expect((button(page, /^More$/) as HTMLButtonElement).disabled).toBe(false),
    );
    await press(page, /^More$/);
    expect([...page.querySelectorAll("[role=menuitem]")].map((item) => item.textContent)).toEqual([
      "Cancel event",
    ]);
    await press(page, /^Cancel event$/);
    const question = await dialog(page);
    expect(question.textContent).toContain("It stays on the calendar, crossed out.");
    await press(question, /^Cancel event$/);
    await vi.waitFor(() => button(page, /Carols, cancelled/));
  });

  it("does nothing to an event that is no longer what it was", async () => {
    const id = await published({ date: "2026-12-16" });
    const { page } = await open("");
    await press(page, /Youth Night/);
    await vi.waitFor(() =>
      expect((button(page, /^More$/) as HTMLButtonElement).disabled).toBe(false),
    );
    const { revision } = await eventOn(id, "2026-12-16");
    const dates = { cancelled: true, date: "2026-12-30", revision, scope: "this" };
    await ask("publish", "POST", `events/${id}/cancel`, dates);
    await press(page, /^More$/);
    await press(page, /^Cancel event$/);
    await press(await dialog(page), /^Cancel event$/);
    await says(page, "This event has just changed. Look at it again first.");
    expect(await datesIn("2026-12-13", "2026-12-31")).toHaveLength(3);
  });
});
