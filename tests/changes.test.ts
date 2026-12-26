import { describe, expect, it } from "vitest";
import {
  applyChanges,
  deleteDates,
  restoreDates as restore,
  setCancelled,
} from "../src/server/changes.js";
import type { Scope } from "../src/shared/api.js";
import { addDays, FIRST_DATE, type IsoDate } from "../src/shared/dates.js";
import {
  daysOf,
  type EventChanges,
  type EventFields,
  fieldsOn,
  hasManyDates,
  liveDatesFrom,
  nearestDate,
  type Occurrence,
  occurrenceOn,
  occurrencesBetween,
  repeatFrom,
  type Schedule,
  scheduleOf,
  withChanges,
} from "../src/shared/event.js";
import { lastDateOf, readRule } from "../src/shared/rule.js";
import { randomNumbers } from "./support/random.js";

const EVENING = { allDay: false, minutes: 90, start: "18:30" };
const LATER = { allDay: false, minutes: 90, start: "19:00" };
const WEDNESDAYS = "FREQ=WEEKLY;BYDAY=WE;WKST=SU";

/** Youth Night, every Wednesday from 30 December 2026, unless told otherwise. */
function event(fields: Partial<EventFields> = {}): Schedule {
  const all: EventFields = {
    date: "2026-12-30",
    details: "",
    name: "Youth Night",
    place: "Fellowship Hall",
    rule: WEDNESDAYS,
    time: EVENING,
    visibility: "public",
    ...fields,
  };
  const last = all.rule === null ? all.date : lastDateOf(readRule(all.rule), all.date);
  if (last === undefined) {
    throw new Error("The rule does not have the event's date.");
  }
  return scheduleOf(all, last);
}

function change(schedule: Schedule, date: IsoDate, changes: EventChanges, scope: Scope) {
  const result = applyChanges(schedule, date, changes, scope);
  if (!("schedule" in result)) {
    throw new Error(`Refused: ${JSON.stringify(result)}`);
  }
  expectSound(result.schedule);
  return result;
}

const changed = (...args: Parameters<typeof change>): Schedule => change(...args).schedule;

/** What must be true of any event, whatever was done to it. */
function expectSound(schedule: Schedule): void {
  const live = schedule.parts.filter((part) => part.deletedIn === null);
  live.forEach((part, index) => {
    const rule = part.rule === null ? null : readRule(part.rule);
    expect(part.lastDate).toBe(rule === null ? part.startDate : lastDateOf(rule, part.startDate));
    const next = live[index + 1];
    if (next !== undefined) {
      expect(part.lastDate !== null && part.lastDate < next.startDate).toBe(true);
    }
  });
  // These name rows in the database.
  const starts = schedule.parts.map((part) => `${part.startDate} ${part.deletedIn}`);
  const originals = schedule.dates.map((date) => date.originalDate);
  expect(new Set(starts).size).toBe(starts.length);
  expect(new Set(originals).size).toBe(originals.length);
}

function restoreDates(schedule: Schedule, revision: number): Schedule {
  const restored = restore(schedule, revision);
  if (restored === undefined) {
    throw new Error(`Revision ${revision} deleted nothing.`);
  }
  return restored;
}

const january = (schedule: Schedule) => occurrencesBetween(schedule, "2026-12-27", "2027-02-06");
const dates = (occurrences: readonly Occurrence[]) => occurrences.map(({ date }) => date);
const cancelledDates = (schedule: Schedule) =>
  dates(january(schedule).filter((occurrence) => occurrence.cancelled));
const nameAt = (schedule: Schedule, date: IsoDate) => occurrenceOn(schedule, date)?.name;

describe("one date of many", () => {
  it("changes that date and leaves the rest", () => {
    const moved = changed(event(), "2027-01-06", { date: "2027-01-07", time: LATER }, "this");
    expect(dates(january(moved))).toEqual([
      "2026-12-30",
      "2027-01-07",
      "2027-01-13",
      "2027-01-20",
      "2027-01-27",
      "2027-02-03",
    ]);
    expect(occurrenceOn(moved, "2027-01-06")).toMatchObject({ date: "2027-01-07", time: LATER });
    expect(occurrenceOn(moved, "2027-01-13")).toMatchObject({ time: EVENING });
  });

  it("forgets a change that is taken back", () => {
    const there = changed(event(), "2027-01-06", { date: "2027-01-07", name: "Movie" }, "this");
    const back = changed(there, "2027-01-06", { date: "2027-01-06", name: "Youth Night" }, "this");
    expect(back).toEqual(event());
  });

  it("does not take a new repeat rule", () => {
    expect(applyChanges(event(), "2027-01-06", { rule: "FREQ=DAILY" }, "this")).toEqual({
      refused: true,
    });
  });

  it("is refused for a date the event does not have", () => {
    expect(applyChanges(event(), "2027-01-07", { name: "Movie" }, "this")).toEqual({
      refused: true,
    });
  });
});

describe("this and following", () => {
  it("changes from that date on, keeps the ones before, and keeps one event", () => {
    const schedule = changed(event(), "2027-01-13", { name: "Youth Group" }, "following");
    expect(january(schedule).map(({ date, name }) => [date, name])).toEqual([
      ["2026-12-30", "Youth Night"],
      ["2027-01-06", "Youth Night"],
      ["2027-01-13", "Youth Group"],
      ["2027-01-20", "Youth Group"],
      ["2027-01-27", "Youth Group"],
      ["2027-02-03", "Youth Group"],
    ]);
    expect(schedule.parts).toHaveLength(2);
  });

  it("used twice, then all events: every date changes, and each keeps the rest of its own", () => {
    let schedule = changed(event(), "2027-01-13", { place: "Gym" }, "following");
    schedule = changed(schedule, "2027-01-27", { time: LATER }, "following");
    schedule = changed(schedule, "2027-01-20", { name: "Youth Group" }, "all");
    expect(
      january(schedule).map(({ date, name, place, time }) => [date, name, place, time.start]),
    ).toEqual([
      ["2026-12-30", "Youth Group", "Fellowship Hall", "18:30"],
      ["2027-01-06", "Youth Group", "Fellowship Hall", "18:30"],
      ["2027-01-13", "Youth Group", "Gym", "18:30"],
      ["2027-01-20", "Youth Group", "Gym", "18:30"],
      ["2027-01-27", "Youth Group", "Gym", "19:00"],
      ["2027-02-03", "Youth Group", "Gym", "19:00"],
    ]);
  });

  it("used twice, then all events moved to Thursday", () => {
    let schedule = changed(event(), "2027-01-13", { place: "Gym" }, "following");
    schedule = changed(schedule, "2027-01-27", { time: LATER }, "following");
    schedule = changed(schedule, "2027-01-20", { date: "2027-01-21" }, "all");
    expect(january(schedule).map(({ date, place, time }) => [date, place, time.start])).toEqual([
      ["2026-12-31", "Fellowship Hall", "18:30"],
      ["2027-01-07", "Fellowship Hall", "18:30"],
      ["2027-01-14", "Gym", "18:30"],
      ["2027-01-21", "Gym", "18:30"],
      ["2027-01-28", "Gym", "19:00"],
      ["2027-02-04", "Gym", "19:00"],
    ]);
  });

  it("moves to another weekday from that date on", () => {
    const schedule = changed(event(), "2027-01-13", { date: "2027-01-14" }, "following");
    expect(dates(january(schedule))).toEqual([
      "2026-12-30",
      "2027-01-06",
      "2027-01-14",
      "2027-01-21",
      "2027-01-28",
      "2027-02-04",
    ]);
  });

  it("cannot move onto or before a date that stays", () => {
    expect(applyChanges(event(), "2027-01-13", { date: "2027-01-06" }, "following")).toEqual({
      tooEarly: "2027-01-06",
    });
  });

  it("leaves a gap a gap when all events move later", () => {
    let schedule = changed(event(), "2027-01-13", { date: "2027-01-27" }, "following");
    expect(dates(january(schedule))).toEqual([
      "2026-12-30",
      "2027-01-06",
      "2027-01-27",
      "2027-02-03",
    ]);
    schedule = changed(schedule, "2027-01-27", { date: "2027-01-28" }, "all");
    expect(dates(january(schedule))).toEqual([
      "2026-12-31",
      "2027-01-07",
      "2027-01-28",
      "2027-02-04",
    ]);
  });

  it("takes a typed end past where the next stretch would have been", () => {
    let schedule = changed(event(), "2027-01-13", { date: "2027-02-10" }, "following");
    schedule = changed(
      schedule,
      "2027-01-06",
      { rule: "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270203" },
      "all",
    );
    expect(dates(january(schedule))).toHaveLength(6);
  });

  it("can stop the event with one last date", () => {
    const schedule = changed(event(), "2027-01-13", { rule: null }, "following");
    expect(dates(january(schedule))).toEqual(["2026-12-30", "2027-01-06", "2027-01-13"]);
    expect(daysOf(schedule)).toEqual({ first: "2026-12-30", last: "2027-01-13" });
  });

  it("carries on counting where the earlier dates stopped", () => {
    const five = event({ rule: `${WEDNESDAYS};COUNT=5` });
    const schedule = changed(five, "2027-01-13", { place: "Gym" }, "following");
    expect(january(schedule).map(({ date, place }) => [date, place])).toEqual([
      ["2026-12-30", "Fellowship Hall"],
      ["2027-01-06", "Fellowship Hall"],
      ["2027-01-13", "Gym"],
      ["2027-01-20", "Gym"],
      ["2027-01-27", "Gym"],
    ]);
  });

  it("keeps every other week in step", () => {
    const fortnightly = event({ rule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE;WKST=SU" });
    const before = dates(january(fortnightly));
    const schedule = changed(fortnightly, "2027-01-10", { name: "Youth Group" }, "following");
    expect(dates(january(schedule))).toEqual(before);
    expect(before).toEqual(["2026-12-30", "2027-01-10", "2027-01-13", "2027-01-24", "2027-01-27"]);
  });
});

describe("all events", () => {
  it("keeps a change made to a single date", () => {
    let schedule = changed(event(), "2027-01-20", { time: LATER }, "this");
    schedule = changed(schedule, "2027-01-06", { name: "Youth Group", place: "Gym" }, "all");
    expect(occurrenceOn(schedule, "2027-01-20")).toMatchObject({
      name: "Youth Group",
      place: "Gym",
      time: LATER,
    });
  });

  it("keeps a single date's own version of the very field that changes", () => {
    let schedule = changed(event(), "2027-01-20", { name: "Movie Night" }, "this");
    schedule = changed(schedule, "2027-01-06", { name: "Youth Group" }, "all");
    expect(nameAt(schedule, "2027-01-20")).toBe("Movie Night");
    expect(nameAt(schedule, "2027-01-27")).toBe("Youth Group");
  });

  it("shows what was typed on the date that was open, whatever that date had", () => {
    let schedule = changed(event(), "2027-01-20", { name: "Movie Night", place: "Gym" }, "this");
    schedule = changed(schedule, "2027-01-20", { name: "Youth Group" }, "all");
    expect(occurrenceOn(schedule, "2027-01-20")).toMatchObject({
      name: "Youth Group",
      place: "Gym",
    });
  });

  it("keeps a cancelled date cancelled", () => {
    let schedule = setCancelled(event(), "2027-01-20", "this", true);
    schedule = changed(schedule, "2027-01-06", { time: LATER }, "all");
    expect(cancelledDates(schedule)).toEqual(["2027-01-20"]);
  });

  it("names the single dates a new schedule no longer has", () => {
    let schedule = setCancelled(event(), "2027-01-20", "this", true);
    schedule = changed(schedule, "2027-01-27", { name: "Movie Night" }, "this");
    schedule = deleteDates(schedule, "2027-02-03", "this", 4);
    const result = change(schedule, "2027-01-06", { date: "2027-01-07" }, "all");
    expect(result.lost).toEqual(["2027-01-20", "2027-01-27", "2027-02-03"]);
    expect(result.schedule.dates).toEqual([]);
  });

  it("loses nothing when the new schedule still has the date", () => {
    const schedule = setCancelled(event(), "2027-01-20", "this", true);
    const result = change(
      schedule,
      "2027-01-06",
      { rule: "FREQ=WEEKLY;BYDAY=WE,FR;WKST=SU" },
      "all",
    );
    expect(result.lost).toEqual([]);
    expect(cancelledDates(result.schedule)).toEqual(["2027-01-20"]);
  });

  it("takes an end from the date it was typed on", () => {
    const schedule = changed(event(), "2027-01-13", { rule: `${WEDNESDAYS};COUNT=2` }, "all");
    expect(dates(january(schedule))).toEqual([
      "2026-12-30",
      "2027-01-06",
      "2027-01-13",
      "2027-01-20",
    ]);
  });

  it("makes one date of them all", () => {
    const schedule = changed(event(), "2027-01-13", { rule: null }, "all");
    expect(dates(january(schedule))).toEqual(["2027-01-13"]);
    expect(hasManyDates(schedule)).toBe(false);
  });

  it("turns a one-time event into a repeating one", () => {
    const schedule = changed(event({ rule: null }), "2026-12-30", { rule: WEDNESDAYS }, "all");
    expect(schedule).toEqual(event());
  });

  it("brings back a deleted date when the open one moves onto it", () => {
    const schedule = deleteDates(event(), "2027-01-13", "this", 2);
    const result = change(schedule, "2027-01-06", { date: "2027-01-13" }, "all");
    expect(result.lost).toEqual([]);
    expect(occurrenceOn(result.schedule, "2027-01-13")).toBeDefined();
  });

  it("moves the last day of the month with a month that has no 31st", () => {
    const monthly = event({ date: "2027-01-31", rule: "FREQ=MONTHLY;BYMONTHDAY=-1" });
    const schedule = changed(monthly, "2027-01-31", { date: "2027-01-30" }, "all");
    expect(dates(occurrencesBetween(schedule, "2027-01-01", "2027-04-30"))).toEqual([
      "2027-01-30",
      "2027-03-30",
      "2027-04-30",
    ]);
  });
});

describe("a date that was moved on its own", () => {
  const onThursday = () => changed(event(), "2027-01-06", { date: "2027-01-07" }, "this");

  it("stays there when the event gets an end, and nothing else moves", () => {
    const rule = `${WEDNESDAYS};UNTIL=20270120`;
    const result = change(onThursday(), "2027-01-06", { rule }, "all");
    expect(dates(occurrencesBetween(result.schedule, FIRST_DATE, "2028-01-01"))).toEqual([
      "2026-12-30",
      "2027-01-07",
      "2027-01-13",
      "2027-01-20",
    ]);
    expect(result).toMatchObject({ date: "2027-01-06", lost: [] });
  });

  it("starts the new repeat that was picked for it there", () => {
    const rule = "FREQ=WEEKLY;BYDAY=TH;WKST=SU;COUNT=2";
    const result = change(onThursday(), "2027-01-06", { rule }, "following");
    expect(dates(occurrencesBetween(result.schedule, FIRST_DATE, "2028-01-01"))).toEqual([
      "2026-12-30",
      "2027-01-07",
      "2027-01-14",
    ]);
    expect(result.date).toBe("2027-01-07");
  });

  it("can take a repeat that only fits where it was moved from", () => {
    const rule = "FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;WKST=SU;COUNT=3";
    const { schedule } = change(onThursday(), "2027-01-06", { rule }, "following");
    expect(dates(occurrencesBetween(schedule, FIRST_DATE, "2028-01-01"))).toEqual([
      "2026-12-30",
      "2027-01-07",
      "2027-01-20",
      "2027-02-03",
    ]);
  });

  it("refuses an end before it", () => {
    const rule = `${WEDNESDAYS};UNTIL=20270105`;
    expect(applyChanges(onThursday(), "2027-01-06", { rule }, "all")).toEqual({ refused: true });
  });
});

describe("what the editor shows", () => {
  it("shows the end of the whole event, not of the stretch the date is in", () => {
    const until = event({ rule: `${WEDNESDAYS};UNTIL=20270604` });
    const split = changed(until, "2027-01-13", { place: "Gym" }, "following");
    expect(fieldsOn(split, "2026-12-30")?.rule).toBe(`${WEDNESDAYS};UNTIL=20270604`);
    const endless = changed(event(), "2027-01-13", { place: "Gym" }, "following");
    expect(fieldsOn(endless, "2026-12-30")?.rule).toBe(WEDNESDAYS);
  });

  it("shows a number of times on the first date, and the last date on the others", () => {
    const five = event({ rule: `${WEDNESDAYS};COUNT=5` });
    expect(fieldsOn(five, "2026-12-30")?.rule).toBe(`${WEDNESDAYS};COUNT=5`);
    expect(fieldsOn(five, "2027-01-06")?.rule).toBe(`${WEDNESDAYS};UNTIL=20270127`);
  });

  it("opens the next date when the one asked for is gone, and the last when none is left", () => {
    const five = deleteDates(event({ rule: `${WEDNESDAYS};COUNT=5` }), "2027-01-06", "this", 2);
    expect(nearestDate(five, "2027-01-06")).toBe("2027-01-13");
    expect(nearestDate(five, "2027-06-01")).toBe("2027-01-27");
    expect(nearestDate(five, "2020-01-01")).toBe("2026-12-30");
  });
});

describe("cancelling", () => {
  it("crosses out one date, some, or all, and puts them back", () => {
    const one = setCancelled(event(), "2027-01-06", "this", true);
    expect(cancelledDates(one)).toEqual(["2027-01-06"]);
    expect(setCancelled(one, "2027-01-06", "this", false)).toEqual(event());

    const some = setCancelled(event(), "2027-01-20", "following", true);
    expect(cancelledDates(some)).toEqual(["2027-01-20", "2027-01-27", "2027-02-03"]);
    expect(setCancelled(some, "2027-01-20", "following", false)).toEqual(event());

    const all = setCancelled(event(), "2027-01-20", "all", true);
    expect(cancelledDates(all)).toHaveLength(6);
    expect(setCancelled(all, "2027-01-06", "all", false)).toEqual(event());
  });

  it("can put back one date of a cancelled event", () => {
    const all = setCancelled(event(), "2027-01-20", "all", true);
    const back = setCancelled(all, "2027-01-20", "this", false);
    expect(cancelledDates(back)).not.toContain("2027-01-20");
    expect(cancelledDates(back)).toHaveLength(5);
  });

  it("keeps a date that was cancelled on its own when the rest come back", () => {
    let schedule = setCancelled(event(), "2027-01-06", "this", true);
    schedule = setCancelled(schedule, "2027-01-20", "all", true);
    schedule = setCancelled(schedule, "2027-01-20", "all", false);
    expect(cancelledDates(schedule)).toEqual(["2027-01-06"]);
  });
});

describe("deleting", () => {
  it.each([
    "this",
    "following",
    "all",
  ] as const)("removes %s, and Undo leaves no trace", (scope) => {
    let schedule = changed(event(), "2027-01-20", { name: "Movie Night" }, "this");
    schedule = setCancelled(schedule, "2027-01-27", "this", true);
    const deleted = deleteDates(schedule, "2027-01-13", scope, 5);
    expectSound(deleted);
    expect(dates(january(deleted))).toEqual(
      {
        all: [],
        following: ["2026-12-30", "2027-01-06"],
        this: ["2026-12-30", "2027-01-06", "2027-01-20", "2027-01-27", "2027-02-03"],
      }[scope],
    );
    expect(restoreDates(deleted, 5)).toEqual(schedule);
  });

  it("puts back only what that deletion removed", () => {
    let schedule = deleteDates(event(), "2027-01-06", "this", 2);
    schedule = deleteDates(schedule, "2027-01-20", "following", 3);
    expect(dates(january(restoreDates(schedule, 3)))).toEqual([
      "2026-12-30",
      "2027-01-13",
      "2027-01-20",
      "2027-01-27",
      "2027-02-03",
    ]);
  });

  it("can delete from the same date again after the event was made longer", () => {
    let schedule = deleteDates(event(), "2027-01-13", "following", 2);
    schedule = changed(schedule, "2026-12-30", { rule: WEDNESDAYS }, "all");
    schedule = deleteDates(schedule, "2027-01-13", "following", 4);
    expectSound(schedule);
    expect(dates(january(schedule))).toEqual(["2026-12-30", "2027-01-06"]);
    expect(dates(january(restoreDates(schedule, 4)))).toHaveLength(6);
  });
});

describe("the days an event touches", () => {
  it("reaches the end of the last day, and a date moved past it", () => {
    const retreat = event({
      date: "2027-02-12",
      rule: null,
      time: { allDay: true, minutes: 3 * 1440, start: null },
    });
    expect(daysOf(retreat)).toEqual({ first: "2027-02-12", last: "2027-02-14" });
    const five = event({ rule: `${WEDNESDAYS};COUNT=5` });
    const moved = changed(five, "2027-01-06", { date: "2027-03-01" }, "this");
    expect(daysOf(moved)).toEqual({ first: "2026-12-30", last: "2027-03-01" });
    expect(daysOf(event())).toEqual({ first: "2026-12-30", last: null });
  });

  it("does not touch the day that begins as it ends", () => {
    const late = (minutes: number) =>
      event({ rule: null, time: { allDay: false, minutes, start: "22:00" } });
    expect(daysOf(late(120))?.last).toBe("2026-12-30");
    expect(daysOf(late(121))?.last).toBe("2026-12-31");
  });

  it("finds an event that began before the days asked for", () => {
    const retreat = event({
      date: "2027-01-30",
      rule: null,
      time: { allDay: true, minutes: 3 * 1440, start: null },
    });
    expect(occurrencesBetween(retreat, "2027-02-01", "2027-02-28")).toHaveLength(1);
    expect(occurrencesBetween(retreat, "2027-02-02", "2027-02-28")).toHaveLength(0);
  });
});

type Own = { cancelled?: boolean; [field: string]: unknown };

/**
 * The same changes on a plain list of dates, with no parts at all: every date has what the event says
 * and what it says itself. Slow, endless events are cut short, and plainly right.
 */
class PlainList {
  private readonly rows: {
    readonly date: IsoDate;
    readonly base: Own;
    readonly own: Own;
    deletedIn: number | null;
  }[];

  constructor(schedule: Schedule, last: IsoDate) {
    this.rows = occurrencesBetween(schedule, FIRST_DATE, last).map(
      ({ date, originalDate: _, ...base }) => ({ base, date, deletedIn: null, own: {} }),
    );
  }

  private in(date: IsoDate, scope: Scope) {
    return this.rows.filter(
      (row) =>
        row.deletedIn === null &&
        (scope === "all" || (scope === "following" ? row.date >= date : row.date === date)),
    );
  }

  change(date: IsoDate, changes: Record<string, unknown>, scope: Scope): void {
    for (const row of this.in(date, scope)) {
      if (scope === "this") {
        Object.assign(row.own, changes);
      } else {
        Object.assign(row.base, changes);
        if (row.date === date) {
          for (const field of Object.keys(changes)) {
            delete row.own[field];
          }
        }
      }
      for (const [field, value] of Object.entries(changes)) {
        if (scope === "this" && JSON.stringify(row.base[field]) === JSON.stringify(value)) {
          delete row.own[field];
        }
      }
    }
  }

  cancel(date: IsoDate, scope: Scope, cancelled: boolean): void {
    if (scope === "this") {
      this.change(date, { cancelled }, scope);
      return;
    }
    for (const row of this.in(date, scope)) {
      row.base.cancelled = cancelled;
      if (row.date === date || row.own.cancelled === false) {
        delete row.own.cancelled;
      }
    }
  }

  delete(date: IsoDate, scope: Scope, revision: number): void {
    for (const row of this.in(date, scope)) {
      row.deletedIn = revision;
    }
  }

  restore(revision: number): void {
    for (const row of this.rows) {
      row.deletedIn = row.deletedIn === revision ? null : row.deletedIn;
    }
  }

  occurrences() {
    return this.rows
      .filter((row) => row.deletedIn === null)
      .map(({ base, date, own }) => ({ date, originalDate: date, ...base, ...own }))
      .sort((a, b) => (a.originalDate < b.originalDate ? -1 : 1));
  }
}

const RULES = [
  WEDNESDAYS,
  `${WEDNESDAYS};COUNT=9`,
  `${WEDNESDAYS};UNTIL=20270310`,
  "FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE,FR;WKST=SU",
  "FREQ=DAILY;INTERVAL=3;COUNT=20",
  "FREQ=MONTHLY;BYDAY=-1WE",
  "FREQ=MONTHLY;BYMONTHDAY=30",
];

describe("random changes", () => {
  it("to names, times, cancellations, and deletions match a plain list of dates", () => {
    const LAST = "2027-09-01";
    for (let seed = 1; seed <= 150; seed += 1) {
      const { chance, pick } = randomNumbers(seed);
      let schedule = event({ rule: pick(RULES) });
      const plain = new PlainList(schedule, LAST);
      for (let revision = 2; revision < 14; revision += 1) {
        const live = [...occurrencesBetween(schedule, FIRST_DATE, LAST)].map(
          (occurrence) => occurrence.originalDate,
        );
        if (live.length === 0) {
          break;
        }
        const date = pick(live);
        const scope = pick(["this", "this", "following", "all"] as const);
        const action = pick(["change", "change", "change", "cancel", "restore", "delete"] as const);
        if (action === "change") {
          const changes = {
            ...(chance(0.5) ? { name: pick(["A", "B", "Youth Night"]) } : {}),
            ...(chance(0.4) ? { time: pick([EVENING, LATER]) } : {}),
            ...(chance(0.3) ? { place: pick(["Gym", ""]) } : {}),
          };
          schedule = changed(schedule, date, changes, scope);
          plain.change(date, changes, scope);
        } else if (action === "delete") {
          const before = schedule;
          schedule = deleteDates(schedule, date, scope, revision);
          expect(restoreDates(schedule, revision)).toEqual(before);
          if (chance(0.5)) {
            schedule = before;
          } else {
            plain.delete(date, scope, revision);
          }
        } else {
          schedule = setCancelled(schedule, date, scope, action === "cancel");
          plain.cancel(date, scope, action === "cancel");
        }
        expectSound(schedule);
        const found = occurrencesBetween(schedule, FIRST_DATE, LAST);
        expect({ found, seed }).toEqual({ found: plain.occurrences(), seed });
      }
    }
  });

  it("of the schedule show what was typed, and leave earlier dates alone", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const { chance, pick, whole } = randomNumbers(seed * 7919);
      let schedule = event({ rule: pick(RULES) });
      for (let step = 0; step < 6; step += 1) {
        const live: IsoDate[] = [];
        for (const date of liveDatesFrom(schedule, FIRST_DATE)) {
          live.push(date);
          if (live.length === 12) {
            break;
          }
        }
        const date = pick(live);
        const scope = pick(["following", "all"] as const);
        const shown = fieldsOn(schedule, date);
        if (shown === undefined) {
          throw new Error("A live date shows nothing.");
        }
        const newDate = addDays(date, whole(-6, 10));
        if (chance(0.3)) {
          schedule = changed(schedule, date, { date: newDate }, "this");
          continue;
        }
        // Whatever was done to it before, a date can be changed in every other way.
        expect({ repeat: repeatFrom(shown, date, shown), seed }).not.toEqual({ seed });
        const rules = [...RULES.slice(0, 3), "FREQ=DAILY;COUNT=4", null];
        const changes: EventChanges = chance(0.5)
          ? { date: newDate }
          : chance(0.5)
            ? { date: "2027-01-13", rule: pick(rules) }
            : { rule: shown.rule && `${shown.rule.replace(/;UNTIL=.*/u, "")};UNTIL=20270820` };
        const next = withChanges(shown, date, changes);
        const repeat = repeatFrom(shown, date, next);
        if (repeat === undefined) {
          continue;
        }
        const result = applyChanges(schedule, date, changes, scope);
        if (!("schedule" in result)) {
          continue;
        }
        expectSound(result.schedule);
        expect(result.date).toBe(repeat.from);
        const after = fieldsOn(result.schedule, result.date);
        expect({ ...after, rule: null, seed }).toEqual({ ...next, rule: null, seed });
        expect(
          result.schedule.parts.filter((part) => part.deletedIn === null).at(-1)?.lastDate,
        ).toBe(repeat.last);
        if (scope === "following") {
          const until = result.date < date ? result.date : date;
          const earlier = (from: Schedule) =>
            occurrencesBetween(from, FIRST_DATE, "2028-01-01").filter(
              (occurrence) => occurrence.originalDate < until,
            );
          expect(earlier(result.schedule)).toEqual(earlier(schedule));
        }
        schedule = result.schedule;
      }
    }
  });

  it("that move every date by a day move each by exactly that", () => {
    const { pick } = randomNumbers(99);
    for (let round = 0; round < 60; round += 1) {
      let schedule = event({ rule: pick(RULES.slice(0, 3)) });
      const some = () => pick(dates(january(schedule)));
      schedule = changed(schedule, some(), { place: "Gym" }, "following");
      schedule = changed(schedule, some(), { name: "Youth Group" }, "following");
      const date = some();
      const moved = changed(schedule, date, { date: addDays(date, 1) }, "all");
      expect(occurrencesBetween(moved, FIRST_DATE, "2027-06-02")).toEqual(
        occurrencesBetween(schedule, FIRST_DATE, "2027-06-01").map((occurrence) => ({
          ...occurrence,
          date: addDays(occurrence.date, 1),
          originalDate: addDays(occurrence.originalDate, 1),
        })),
      );
    }
  });
});
