// @vitest-environment happy-dom
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftSummary, EventAnswer, ShownOccurrence } from "../src/shared/api.js";
import type { EventFields } from "../src/shared/event.js";
import { moduleFile } from "./support/files.js";
import {
  artifactPath,
  button,
  closeCalendar,
  definition,
  hostNavigation,
  leaveCalendar,
  type MountOptions,
  manifest,
  mountCalendar,
  press,
  settle,
  setWidth,
} from "./support/mounted.js";

/** Calendar's pages in a host, with answers written out here: what each page shows and asks for. */

const READ = ["calendar.events.read"];
const WRITE = [...READ, "calendar.events.write"];

/** What the server would answer, by the path and query asked for: an answer, or how to get one. Anything
 * else is a 404. */
type Answers = Record<string, unknown>;
let answers: Answers;
let asked: string[];

const church = { timezoneKnown: true, today: "2026-12-26" };
const NOTHING = { church, events: [], next: null };

const youthNight: EventFields = {
  date: "2026-12-30",
  details: "Games, worship and small groups.",
  name: "Youth Night",
  place: "Fellowship Hall",
  rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU",
  time: { allDay: false, minutes: 90, start: "18:30" },
  visibility: "public",
};

const shown = (fields: Partial<EventFields> & { name: string }): ShownOccurrence => {
  const { details: _, ...occurrence } = { ...youthNight, ...fields };
  return {
    ...occurrence,
    cancelled: false,
    eventId: fields.name,
    originalDate: occurrence.date,
  };
};

const opened = (fields: Partial<EventFields> & { name: string }): EventAnswer => ({
  cancelled: false,
  fields: { ...youthNight, ...fields },
  id: fields.name,
  manyDates: true,
  originalDate: fields.date ?? youthNight.date,
  revision: 2,
});

const draft: DraftSummary = {
  fields: { ...youthNight, date: "2026-12-31", name: "New Year’s Prayer", rule: null },
  id: "draft",
  published: false,
  ready: true,
  version: "1",
};

/** The page with those answers, for someone with these permissions. */
const mount = (options: Omit<MountOptions, "request">) =>
  mountCalendar({
    ...options,
    request: async (to) => {
      asked.push(to);
      const found = answers[to];
      const answer: unknown = typeof found === "function" ? await found() : found;
      return Response.json(answer ?? { code: "CALENDAR_NOT_FOUND" }, {
        status: answer === undefined ? 404 : 200,
      });
    },
  });

beforeEach(() => {
  setWidth(1100);
  asked = [];
  answers = {
    drafts: { drafts: [draft] },
    "events/Youth Night?date=2026-12-30": opened({ name: "Youth Night" }),
    "events?list=past": NOTHING,
    "events?list=upcoming": { church, events: [shown({ name: "Youth Night" })], next: null },
    occurrences: { church, occurrences: [shown({ name: "Youth Night" })] },
  };
});

afterEach(closeCalendar);

/** No answer at all: the network is down. */
const offline = () => Promise.reject(new TypeError("Failed to fetch"));

/** An answer that arrives when the test says so. */
function later(): {
  readonly answer: () => Promise<unknown>;
  readonly arrive: (body: unknown) => Promise<void>;
} {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  return {
    answer: () => promise,
    arrive: async (body) => {
      resolve(body);
      await settle();
    },
  };
}

/** Someone looks at this tab again. */
async function comeBack(): Promise<void> {
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
}

describe("the built artifact", () => {
  it("is where the manifest says, with everything it needs inside", async () => {
    const artifact = await readFile(artifactPath, "utf8");

    expect(artifactPath).toBe(moduleFile(manifest.entrypoints.ui ?? ""));
    // A top-level import by name would need a host that serves that package.
    expect(artifact).not.toMatch(/^import\s.*from\s*["'][^.]/mu);
    expect(artifact).not.toContain("process.env.NODE_ENV");
    // The host turns a relative path into an address. Calendar never writes one itself.
    expect(artifact).not.toContain("/api/v1/modules");
  });

  it("carries its stylesheet, and uses the shared theme without declaring any of it", () => {
    expect(definition.styles).toContain(".calendar-page");
    expect(definition.styles).toContain(".ek-page-header");
    expect(definition.styles).not.toMatch(/--ekklesia-[a-z0-9-]+\s*:/u);
  });
});

describe("Calendar in the Dashboard", () => {
  it("draws the page its host says is open", async () => {
    const { goTo, navigation } = hostNavigation("");
    const container = await mount({ navigation, permissions: READ });
    const heading = () => container.querySelector("h1")?.textContent;

    expect(heading()).toBe("December 2026");
    goTo("events");
    await settle();
    expect(heading()).toBe("Events");
    // Calendar never moves the browser itself.
    expect(window.location.pathname).toBe("/");
  });

  it("opens on the month in a host without pages, and leaves nothing behind", async () => {
    const container = await mount({ permissions: READ });
    expect(container.querySelector("h1")?.textContent).toBe("December 2026");

    await leaveCalendar();
    expect(container.textContent).toBe("");
  });

  it("says so when the person has no access, and asks for nothing", async () => {
    const container = await mount({ permissions: [] });
    expect(container.textContent).toContain("You don't have access to the calendar");
    expect(asked).toEqual([]);
  });

  it("asks for drafts only for someone who may write", async () => {
    const reader = await mount({ permissions: READ });
    expect(asked).not.toContain("drafts");
    expect(reader.textContent).not.toContain("New Year’s Prayer");
    await leaveCalendar();

    const writer = await mount({ permissions: WRITE });
    expect(button(writer, /New Year’s Prayer, draft/).className).toContain("calendar-chip--draft");
  });
});

describe("the month", () => {
  it("puts each event on its day, and says what its look says", async () => {
    answers.occurrences = {
      church,
      occurrences: [
        shown({ name: "Staff Meeting", visibility: "internal" }),
        { ...shown({ name: "Youth Night" }), cancelled: true },
      ],
    };
    const container = await mount({ permissions: READ });
    const day = [...container.querySelectorAll("td")].find((cell) =>
      cell.textContent?.includes("Wednesday, December 30, 2026"),
    );
    expect(day?.textContent).toContain("6:30pmStaff Meeting, internal");
    expect(day?.textContent).toContain("6:30pmYouth Night, cancelled");
  });

  it("opens an event beside itself, then returns there", async () => {
    const container = await mount({ permissions: READ });
    await press(container, /Youth Night/);
    const card = container.querySelector<HTMLElement>("[role=dialog]");
    expect(card?.textContent).toContain("Wed, Dec 30, 6:30 – 8 PM");
    expect(card?.textContent).toContain("Every week on Wednesday");
    expect(card?.textContent).toContain("Games, worship and small groups.");
    expect(document.activeElement).toBe(card);

    card?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    await settle();
    expect(container.querySelector("[role=dialog]")).toBeNull();
    expect(document.activeElement).toBe(button(container, /Youth Night/));
  });

  it("says when an event no longer has that date", async () => {
    // Without the date asked for, the server answers with the event's nearest one.
    answers["events/Youth Night?date=2026-12-30"] = opened({
      date: "2027-01-06",
      name: "Youth Night",
    });
    const container = await mount({ permissions: READ });
    await press(container, /Youth Night/);
    expect(container.querySelector("[role=dialog]")?.textContent).toContain(
      "This is no longer on the calendar.",
    );
  });

  it("remembers the month in this tab, but never the one it is now", async () => {
    answers["occurrences?from=2026-12-27&to=2027-02-06"] = { church, occurrences: [] };
    const first = await mount({ permissions: READ });
    await press(first, /Next month/);
    await leaveCalendar();

    const second = await mount({ permissions: READ });
    expect(second.querySelector("h1")?.textContent).toBe("January 2027");
    await press(second, /Previous month/);
    expect(second.querySelector("h1")?.textContent).toBe("December 2026");
    expect(sessionStorage).toHaveLength(0);
  });

  it("offers another try when a month does not load", async () => {
    const container = await mount({ permissions: READ });
    await press(container, /Next month/);
    expect(container.textContent).toContain("The calendar didn't load");

    answers["occurrences?from=2026-12-27&to=2027-02-06"] = {
      church,
      occurrences: [shown({ date: "2027-01-06", name: "Youth Night" })],
    };
    await press(container, /Try again/);
    expect(container.textContent).not.toContain("The calendar didn't load");
    expect(button(container, /Youth Night/)).toBeDefined();
  });

  it("asks again when someone comes back to the tab", async () => {
    const container = await mount({ permissions: READ });
    answers.occurrences = { church, occurrences: [shown({ name: "Carols" })] };
    await comeBack();
    expect(container.textContent).toContain("Carols");
    expect(container.textContent).not.toContain("Youth Night");
  });

  it("says when what it shows could not be loaded again, and tries again", async () => {
    const container = await mount({ permissions: READ });
    answers.occurrences = offline;
    await comeBack();
    expect(button(container, /Youth Night/)).toBeDefined();
    expect(container.textContent).toContain("This may be out of date.");
    await press(container, /Try again/);
    expect(container.textContent).toContain("This may be out of date.");

    answers.occurrences = {
      church,
      occurrences: [{ ...shown({ name: "Youth Night" }), cancelled: true }],
    };
    await press(container, /Try again/);
    expect(button(container, /Youth Night\s*, cancelled/)).toBeDefined();
    expect(container.textContent).not.toContain("This may be out of date.");
  });

  it("says so about an event that is open, too", async () => {
    const event = "events/Youth Night?date=2026-12-30";
    const details = answers[event];
    answers[event] = offline;
    const container = await mount({ permissions: READ });
    await press(container, /Youth Night/);
    const card = container.querySelector<HTMLElement>("[role=dialog]");
    expect(card?.textContent).toContain("Wed, Dec 30, 6:30 – 8 PM");
    expect(card?.textContent).toContain("The details didn't load.");
    answers[event] = details;
    await press(container, /Try again/);
    expect(card?.textContent).toContain("Games, worship and small groups.");
    expect(card?.textContent).not.toContain("didn't load");
    // The keyboard stays on the card, so Escape still closes it.
    expect(document.activeElement).toBe(card);

    answers[event] = offline;
    await comeBack();
    expect(card?.textContent).toContain("Games, worship and small groups.");
    expect(card?.textContent).toContain("This may be out of date.");
    answers[event] = opened({ name: "Youth Night", place: "Gym" });
    await press(container, /Try again/);
    expect(card?.textContent).toContain("Gym");
    expect(card?.textContent).not.toContain("This may be out of date.");
  });

  it("warns while its time zone setting names no zone", async () => {
    answers.occurrences = { church: { ...church, timezoneKnown: false }, occurrences: [] };
    const container = await mount({ permissions: READ });
    expect(container.textContent).toContain("Check the time zone in Calendar's settings");
  });

  it("lists the chosen day where there is no room for names", async () => {
    setWidth(380);
    const container = await mount({ permissions: READ });
    expect(container.textContent).toContain("Saturday, Dec 26No events");
    await press(container, /December 30, 2026, 1 event$/);
    expect(container.textContent).toContain("Wednesday, Dec 306:30 PMYouth NightFellowship Hall");

    // The arrow keys move the day, and its one Tab stop.
    button(container, /December 30/).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }),
    );
    await settle();
    expect(document.activeElement).toBe(button(container, /December 31/));
    expect([...container.querySelectorAll("td button[tabindex='0']")]).toEqual([
      document.activeElement,
    ]);
  });
});

describe("the Events page", () => {
  const openEvents = (permissions: readonly string[]) =>
    mount({ navigation: hostNavigation("events").navigation, permissions });

  it("lists drafts, then what is coming up, then the past a page at a time", async () => {
    answers["events?list=past"] = { church, events: [shown({ name: "Carols" })], next: "x_1" };
    answers["events?after=x_1&list=past"] = {
      church,
      events: [shown({ name: "Harvest Supper" })],
      next: null,
    };
    const container = await openEvents(WRITE);
    const sections = () =>
      [...container.querySelectorAll(".calendar-section")].map((section) => [
        section.querySelector("h2")?.textContent,
        ...[...section.querySelectorAll("strong")].map((name) => name.textContent),
      ]);
    expect(sections()).toEqual([
      ["Drafts", "New Year’s Prayer"],
      ["Coming up", "Youth Night"],
      ["Past", "Carols"],
    ]);
    expect(container.textContent).toContain("Ready to publish");

    await press(container, /Show more/);
    expect(sections().at(-1)).toEqual(["Past", "Carols", "Harvest Supper"]);
    expect(container.textContent).not.toContain("Show more");
  });

  const type = (container: HTMLElement, words: string) => {
    const search = container.querySelector("input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, words);
    search?.dispatchEvent(new Event("input", { bubbles: true }));
  };
  /** The names listed under Past. */
  const past = (container: HTMLElement) =>
    [...container.querySelectorAll("section")]
      .filter((section) => section.querySelector("h2")?.textContent === "Past")
      .flatMap((section) => [...section.querySelectorAll("strong")].map((one) => one.textContent));
  const page = (name: string, next: string | null = null) => ({
    church,
    events: [shown({ name })],
    next,
  });

  it("keeps a page and the next one to the same search", async () => {
    answers["events?list=past"] = page("Carols", "x_1");
    answers["events?after=x_1&list=past"] = page("Harvest Supper");
    const found = later();
    answers["events?list=past&search=picnic"] = found.answer;
    answers["events?list=upcoming&search=picnic"] = NOTHING;
    const container = await openEvents(READ);
    type(container, "picnic");
    await vi.waitFor(() => expect(asked).toContain("events?list=past&search=picnic"));

    // The first list is still there while the new one is on its way, and so is its next page.
    await press(container, /Show more/);
    expect(past(container)).toEqual(["Carols", "Harvest Supper"]);
    await found.arrive(page("Picnic"));
    expect(past(container)).toEqual(["Picnic"]);
    expect(asked.filter((to) => to.includes("after="))).toEqual(["events?after=x_1&list=past"]);
  });

  it("leaves out a page that arrives after the list it was for is gone", async () => {
    answers["events?list=past"] = page("Carols", "x_1");
    const late = later();
    answers["events?after=x_1&list=past"] = late.answer;
    answers["events?list=past&search=picnic"] = page("Picnic", "y_1");
    answers["events?after=y_1&list=past&search=picnic"] = page("Picnic by the lake");
    answers["events?list=upcoming&search=picnic"] = NOTHING;
    const container = await openEvents(READ);
    await press(container, /Show more/);
    expect((button(container, /Show more/) as HTMLButtonElement).disabled).toBe(true);

    type(container, "picnic");
    await vi.waitFor(() => expect(past(container)).toEqual(["Picnic"]));
    // Waiting for the other list's page does not hold this one up.
    await press(container, /Show more/);
    expect(past(container)).toEqual(["Picnic", "Picnic by the lake"]);
    await late.arrive(page("Harvest Supper"));
    expect(past(container)).toEqual(["Picnic", "Picnic by the lake"]);
  });

  it("says when its list could not be loaded again, and tries again", async () => {
    const container = await openEvents(READ);
    answers["events?list=upcoming"] = offline;
    await comeBack();
    expect(container.textContent).toContain("Youth Night");
    expect(container.textContent).toContain("This may be out of date.");
    answers["events?list=upcoming"] = page("Carols");
    await press(container, /Try again/);
    expect(container.textContent).toContain("Carols");
    expect(container.textContent).not.toContain("Youth Night");
    expect(container.textContent).not.toContain("This may be out of date.");
  });

  it("searches all of them", async () => {
    answers["events?list=upcoming&search=carol"] = {
      church,
      events: [shown({ name: "Carols" })],
      next: null,
    };
    answers["events?list=past&search=carol"] = NOTHING;
    const container = await openEvents(WRITE);
    type(container, " carol ");
    await vi.waitFor(() => expect(container.textContent).toContain("Carols"));
    expect(container.textContent).not.toContain("Youth Night");
    expect(container.textContent).not.toContain("New Year’s Prayer");
  });

  it("says when there is nothing yet", async () => {
    answers["events?list=upcoming"] = NOTHING;
    const container = await openEvents(READ);
    expect(container.textContent).toContain("No events yet");
  });
});
