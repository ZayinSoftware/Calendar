import { describe, expect, it } from "vitest";
import { churchClock, intervalOf, momentOf, wallClockIn } from "../src/server/clock.js";
import type { Occurrence } from "../src/shared/event.js";

const CHICAGO = "America/Chicago";

function moment(date: string, minutes: number, timezone = CHICAGO): string {
  const clock = wallClockIn(timezone);
  if (clock === undefined) {
    throw new Error(`Unknown zone ${timezone}`);
  }
  return new Date(momentOf(clock, date, minutes)).toISOString();
}

const occurrence = (date: string, start: string | null, minutes: number): Occurrence => ({
  cancelled: false,
  date,
  details: "",
  name: "Prayer",
  originalDate: date,
  place: "",
  time: { allDay: start === null, minutes, start },
  visibility: "public",
});

const isOver = (now: string, ...event: Parameters<typeof occurrence>) =>
  churchClock(CHICAGO, new Date(now)).isOver(occurrence(...event));

describe("the moment of a clock time", () => {
  it("keeps 7 PM at 7 PM on both sides of both clock changes", () => {
    // Daylight time begins on 14 March 2027 and ends on 7 November 2027.
    expect(moment("2027-03-13", 19 * 60)).toBe("2027-03-14T01:00:00.000Z");
    expect(moment("2027-03-14", 19 * 60)).toBe("2027-03-15T00:00:00.000Z");
    expect(moment("2027-11-06", 19 * 60)).toBe("2027-11-07T00:00:00.000Z");
    expect(moment("2027-11-07", 19 * 60)).toBe("2027-11-08T01:00:00.000Z");
  });

  it("uses the offset from before the change for a time that is skipped", () => {
    expect(moment("2027-03-14", 2 * 60 + 30)).toBe("2027-03-14T08:30:00.000Z");
    expect(moment("2027-03-14", 1 * 60 + 59)).toBe("2027-03-14T07:59:00.000Z");
    expect(moment("2027-03-14", 3 * 60)).toBe("2027-03-14T08:00:00.000Z");
  });

  it("means the first of a time that happens twice", () => {
    expect(moment("2027-11-07", 1 * 60 + 30)).toBe("2027-11-07T06:30:00.000Z");
    expect(moment("2027-11-07", 2 * 60)).toBe("2027-11-07T08:00:00.000Z");
  });

  it("works far from UTC, and where the clocks change by half an hour", () => {
    expect(moment("2027-01-01", 0, "Pacific/Kiritimati")).toBe("2026-12-31T10:00:00.000Z");
    expect(moment("2027-01-01", 0, "Pacific/Pago_Pago")).toBe("2027-01-01T11:00:00.000Z");
    // Lord Howe Island goes back from 2:00 to 1:30 on 4 April 2027.
    expect(moment("2027-04-04", 105, "Australia/Lord_Howe")).toBe("2027-04-03T14:45:00.000Z");
  });
});

describe("when an occurrence starts and ends", () => {
  const interval = (date: string, start: string | null, minutes: number, timezone = CHICAGO) => {
    const clock = wallClockIn(timezone);
    if (clock === undefined) {
      throw new Error(`Unknown zone ${timezone}`);
    }
    const { end, start: from } = intervalOf(clock, occurrence(date, start, minutes));
    return [from, end].map((at) => new Date(at).toISOString().slice(0, 16));
  };

  it.each([
    // The clocks go from 2:00 to 3:00 on 14 March 2027, which is 08:00 in UTC.
    ["is skipped whole", "2027-03-14", "02:15", 30, "2027-03-14T08:15", "2027-03-14T08:45"],
    ["starts skipped", "2027-03-14", "02:30", 30, "2027-03-14T08:30", "2027-03-14T09:00"],
    ["starts skipped, longer", "2027-03-14", "02:30", 90, "2027-03-14T08:30", "2027-03-14T10:00"],
    ["ends skipped", "2027-03-14", "01:30", 60, "2027-03-14T07:30", "2027-03-14T08:30"],
    ["runs over the gap", "2027-03-13", "23:00", 300, "2027-03-14T05:00", "2027-03-14T09:00"],
    [
      "starts skipped, and has no length",
      "2027-03-14",
      "02:30",
      0,
      "2027-03-14T08:30",
      "2027-03-14T08:30",
    ],
    // They go from 2:00 back to 1:00 on 7 November 2027, which is 07:00 in UTC.
    [
      "is all in the hour that repeats",
      "2027-11-07",
      "01:15",
      30,
      "2027-11-07T06:15",
      "2027-11-07T06:45",
    ],
    [
      "ends in the hour that repeats",
      "2027-11-07",
      "00:30",
      60,
      "2027-11-07T05:30",
      "2027-11-07T06:30",
    ],
    [
      "starts in the hour that repeats",
      "2027-11-07",
      "01:30",
      60,
      "2027-11-07T06:30",
      "2027-11-07T08:30",
    ],
    ["runs over the repeat", "2027-11-06", "23:00", 300, "2027-11-07T04:00", "2027-11-07T10:00"],
  ])("%s", (_, date, start, minutes, from, end) => {
    expect(interval(date, start, minutes)).toEqual([from, end]);
  });

  it("runs from midnight to midnight for an all-day event, however long that day is", () => {
    expect(interval("2027-03-14", null, 1440)).toEqual(["2027-03-14T06:00", "2027-03-15T05:00"]);
    expect(interval("2027-11-07", null, 1440)).toEqual(["2027-11-07T05:00", "2027-11-08T06:00"]);
    // Midnight itself is skipped in Havana on 14 March 2027.
    expect(interval("2027-03-14", null, 1440, "America/Havana")).toEqual([
      "2027-03-14T05:00",
      "2027-03-15T04:00",
    ]);
  });

  it("never ends before it starts, and always takes time when it has a length", () => {
    for (const [timezone, dates] of [
      [CHICAGO, ["2027-03-13", "2027-03-14", "2027-11-06", "2027-11-07"]],
      ["Australia/Lord_Howe", ["2027-04-03", "2027-04-04", "2027-10-02", "2027-10-03"]],
      ["America/Havana", ["2027-03-13", "2027-03-14", "2027-11-06", "2027-11-07"]],
    ] as const) {
      const clock = wallClockIn(timezone);
      if (clock === undefined) {
        throw new Error(`Unknown zone ${timezone}`);
      }
      for (const date of dates) {
        for (let from = 0; from < 1440; from += 15) {
          const start = `${String(Math.floor(from / 60)).padStart(2, "0")}:${String(from % 60).padStart(2, "0")}`;
          for (const minutes of [0, 1, 15, 30, 45, 60, 61, 120, 480, 1439]) {
            const time = { allDay: false, minutes, start };
            const found = intervalOf(clock, { date, time });
            const elapsed = (found.end - found.start) / 60_000;
            expect({ date, minutes, positive: elapsed > 0, start, timezone }).toEqual({
              date,
              minutes,
              positive: minutes > 0,
              start,
              timezone,
            });
            expect(Math.abs(elapsed - minutes)).toBeLessThanOrEqual(60);
          }
        }
      }
    }
  });
});

describe("the church's day", () => {
  it.each([
    ["before midnight", "2026-12-27T05:59:00Z", "2026-12-26"],
    ["after midnight", "2026-12-27T06:00:00Z", "2026-12-27"],
    ["the night the clocks go forward", "2027-03-15T04:59:00Z", "2027-03-14"],
    ["the night the clocks go back", "2027-11-08T05:59:00Z", "2027-11-07"],
  ])("is the church's own, %s", (_, now, today) => {
    expect(churchClock(CHICAGO, new Date(now))).toMatchObject({ timezoneKnown: true, today });
  });

  it.each([
    ["America/Nowhere"],
    [""],
    [undefined],
  ])("falls back to UTC, and says so, for %s", (timezone) => {
    expect(churchClock(timezone, new Date("2026-12-27T05:59:00Z"))).toMatchObject({
      timezoneKnown: false,
      today: "2026-12-27",
    });
  });
});

describe("whether something is over", () => {
  it("is over the moment it ends", () => {
    expect(isOver("2026-12-31T01:59:59Z", "2026-12-30", "18:30", 90)).toBe(false);
    expect(isOver("2026-12-31T02:00:00Z", "2026-12-30", "18:30", 90)).toBe(true);
  });

  it("goes past midnight with an event that does", () => {
    expect(isOver("2027-01-01T06:59:00Z", "2026-12-31", "22:00", 180)).toBe(false);
    expect(isOver("2027-01-01T07:00:00Z", "2026-12-31", "22:00", 180)).toBe(true);
  });

  it("lasts all of an all-day event's last day", () => {
    expect(isOver("2027-02-15T05:59:00Z", "2027-02-12", null, 3 * 1440)).toBe(false);
    expect(isOver("2027-02-15T06:00:00Z", "2027-02-12", null, 3 * 1440)).toBe(true);
  });
});
