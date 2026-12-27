import { describe, expect, it } from "vitest";
import type { DraftSummary, ShownOccurrence } from "../src/shared/api.js";
import { dayOf, weekdayOf } from "../src/shared/dates.js";
import { addMonths, isMonth, monthOf, rangeOf, weeksOf } from "../src/shared/month.js";
import {
  draftEvents,
  eventsOn,
  placeWeek,
  publishedEvent,
  type ShownEvent,
} from "../src/ui/month-layout.js";
import { type Box, placeCard } from "../src/ui/place-card.js";
import { randomNumbers } from "./support/random.js";

const event = (
  name: string,
  date: string,
  start: string | null,
  days = 1,
  more: Partial<ShownOccurrence> = {},
): ShownEvent =>
  publishedEvent({
    cancelled: false,
    date,
    eventId: name,
    name,
    originalDate: date,
    place: "",
    rule: null,
    time: { allDay: start === null, minutes: start === null ? days * 1440 : 60, start },
    visibility: "public",
    ...more,
  });

describe("a month's weeks", () => {
  it("run from Sunday to Saturday and hold every day of the month", () => {
    for (let month = "1999-12"; month < "2032-01"; month = addMonths(month, 1)) {
      const weeks = weeksOf(month);
      const days = weeks.flat();
      expect(days).toHaveLength(weeks.length * 7);
      expect(weekdayOf(days[0] ?? "")).toBe(0);
      expect(days.every((day, index) => dayOf(day) === dayOf(days[0] ?? "") + index)).toBe(true);
      // No week without a day of the month, and none of its days missing.
      expect(weeks.every((week) => week.some((day) => monthOf(day) === month))).toBe(true);
      expect(days.filter((day) => monthOf(day) === month).at(-1)).toBe(
        [31, 30, 29, 28].map((day) => `${month}-${day}`).find((day) => days.includes(day)),
      );
    }
    expect(weeksOf("2026-02")).toHaveLength(4);
    expect(weeksOf("2026-12")).toHaveLength(5);
    expect(weeksOf("2026-08")).toHaveLength(6);
    expect(rangeOf("2026-12")).toEqual({ from: "2026-11-29", to: "2027-01-02" });
  });

  it("step over a year's end", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-01", -13)).toBe("2024-12");
  });

  it("stay among the dates Calendar keeps", () => {
    expect(["2026-12", "1900-02", "2199-11"].every(isMonth)).toBe(true);
    expect(["1899-12", "2200-01", "2026-13", "2026-1", "", null].some(isMonth)).toBe(false);
  });
});

describe("a week of the month", () => {
  const [week = []] = weeksOf("2026-12").slice(3);

  it("draws an event of several days as one bar, above the others", () => {
    const closed = event("Office closed", "2026-12-24", null, 3);
    const service = event("Christmas Eve Service", "2026-12-24", "17:00");
    expect(placeWeek([service, closed], week)).toEqual([
      expect.objectContaining({ date: "2026-12-24", days: 3, event: closed, line: 0 }),
      expect.objectContaining({ date: "2026-12-24", days: 1, event: service, line: 1 }),
    ]);
  });

  it("cuts a bar at the week's ends, and says so", () => {
    const [placed] = placeWeek([event("Mission trip", "2026-12-18", null, 14)], week);
    expect(placed).toMatchObject({
      continues: true,
      date: "2026-12-20",
      days: 7,
      isContinued: true,
    });
  });

  it("shows an event that runs past midnight on both days", () => {
    const lockIn = event("Lock-in", "2026-12-25", "20:00", 1, {
      time: { allDay: false, minutes: 720, start: "20:00" },
    });
    expect(placeWeek([lockIn], week)).toMatchObject([{ date: "2026-12-25", days: 2 }]);
    expect(eventsOn([lockIn], "2026-12-26")).toEqual([lockIn]);
    // One that ends at midnight is over by then.
    const watch = event("Watch night", "2026-12-25", "23:00");
    expect(placeWeek([watch], week)).toMatchObject([{ days: 1 }]);
  });

  it("never draws two events in one place, and keeps each day in order", () => {
    const { pick, whole } = randomNumbers(7);
    for (let round = 0; round < 200; round += 1) {
      const events = Array.from({ length: whole(1, 14) }, (_, index) =>
        event(`${index}`, pick(week), pick([null, "09:00", "10:30", "18:00"]), whole(1, 5)),
      );
      const placed = placeWeek(events, week);
      expect(placed).toHaveLength(events.length);
      const cells = placed.flatMap(({ date, days, line }) =>
        Array.from({ length: days }, (_, day) => `${dayOf(date) + day}/${line}`),
      );
      expect(new Set(cells).size).toBe(cells.length);
      for (const day of week) {
        const singles = placed.filter(({ date, days }) => date === day && days === 1);
        const starts = singles
          .toSorted((a, b) => a.line - b.line)
          .map(({ event: { time } }) => time.start ?? "");
        expect(starts).toEqual(starts.toSorted());
      }
    }
  });

  it("lists a day's events with what goes on from the day before first", () => {
    const events = [
      event("Breakfast", "2026-12-25", "08:00"),
      event("Closed", "2026-12-24", null, 3),
      event("Holiday", "2026-12-25", null),
    ];
    expect(eventsOn(events, "2026-12-25").map(({ name }) => name)).toEqual([
      "Closed",
      "Holiday",
      "Breakfast",
    ]);
  });
});

describe("drafts in the month", () => {
  const draft = (more: Partial<DraftSummary> = {}): DraftSummary => ({
    fields: {
      date: "2027-01-01",
      details: "Bring a friend",
      name: "First Friday Prayer",
      place: "",
      rule: "FREQ=MONTHLY;BYDAY=1FR;COUNT=2",
      time: { allDay: false, minutes: 90, start: "19:00" },
      visibility: "internal",
    },
    id: "a",
    published: false,
    ready: false,
    version: "1",
    ...more,
  });

  it("show every date a new event would have", () => {
    const events = draftEvents([draft()], "2026-12-27", "2027-06-30");
    expect(events.map(({ date }) => date)).toEqual(["2027-01-01", "2027-02-05"]);
    expect(events[0]).toMatchObject({
      details: "Bring a friend",
      draft: true,
      eventId: "a",
      version: "1",
    });
  });

  it("leave changes to a published event to its editor", () => {
    expect(draftEvents([draft({ published: true })], "2026-12-27", "2027-06-30")).toEqual([]);
  });
});

describe("where an event's card opens", () => {
  const box = (left: number, top: number, width: number, height: number): Box => ({
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
  });
  const frame = box(280, 85, 1120, 785);
  const card = { height: 230, width: 320 };

  it("is beside the event, on the side with room", () => {
    expect(placeCard(box(288, 161, 147, 26), card, frame, 900)).toEqual({ left: 163, top: 68 });
    expect(placeCard(box(1247, 161, 147, 26), card, frame, 900).left).toBe(1247 - 8 - 320 - 280);
  });

  it("is below an event that leaves no room beside it", () => {
    expect(placeCard(box(288, 161, 1106, 26), card, frame, 900)).toEqual({ left: 8, top: 110 });
  });

  it("stays in the month, and on screen", () => {
    expect(placeCard(box(767, 756, 147, 26), card, frame, 900).top).toBe(870 - 230 - 85);
    expect(placeCard(box(767, 450, 147, 26), card, frame, 600).top).toBe(592 - 230 - 85);
    // Scrolled down, with the event just above the window.
    const scrolled = box(280, -400, 1120, 1200);
    expect(placeCard(box(288, -20, 147, 26), card, scrolled, 900).top).toBe(8 + 400);
  });
});
