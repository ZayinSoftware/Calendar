import { describe, expect, it } from "vitest";
import type { EventTime } from "../src/shared/event.js";
import {
  dayNumber,
  dayTitle,
  fullDate,
  monthTitle,
  repeatInWords,
  shortDate,
  startTime,
  tinyTime,
  whenInFull,
  whenItStarts,
} from "../src/ui/words.js";

const today = "2026-12-26";
const timed = (start: string, minutes: number): EventTime => ({ allDay: false, minutes, start });
const allDay = (days: number): EventTime => ({ allDay: true, minutes: days * 1440, start: null });

describe("dates in words", () => {
  it("name the day, and the year only where it could be guessed wrong", () => {
    expect(shortDate("2026-12-30", today)).toBe("Wed, Dec 30");
    expect(shortDate("2026-01-04", today)).toBe("Sun, Jan 4");
    // Next month is plainly next year's January. Nobody would guess that of a date long gone.
    expect(shortDate("2027-02-12", today)).toBe("Fri, Feb 12");
    expect(shortDate("2027-12-01", today)).toBe("Wed, Dec 1, 2027");
    expect(shortDate("2025-12-28", today)).toBe("Sun, Dec 28, 2025");
    expect(dayTitle("2026-12-24", today)).toBe("Thursday, Dec 24");
    expect(fullDate("2026-12-24")).toBe("Thursday, December 24, 2026");
    expect(monthTitle("2027-01")).toBe("January 2027");
  });

  it("name another month where it begins", () => {
    expect(dayNumber("2026-12-01", "2026-12")).toBe("1");
    expect(dayNumber("2027-01-01", "2026-12")).toBe("Jan 1");
    expect(dayNumber("2027-01-02", "2026-12")).toBe("2");
  });
});

describe("times in words", () => {
  it.each([
    ["00:00", "12 AM", "12am"],
    ["00:05", "12:05 AM", "12:05am"],
    ["09:30", "9:30 AM", "9:30am"],
    ["12:00", "12 PM", "12pm"],
    ["18:30", "6:30 PM", "6:30pm"],
    ["23:59", "11:59 PM", "11:59pm"],
  ])("%s is %s", (start, spoken, tiny) => {
    expect(startTime(timed(start, 60))).toBe(spoken);
    expect(tinyTime(timed(start, 60))).toBe(tiny);
  });

  it.each([
    ["Wed, Dec 30, 6:30 – 8 PM", timed("18:30", 90)],
    ["Wed, Dec 30, 11 AM – 1 PM", timed("11:00", 120)],
    ["Wed, Dec 30, 7 PM – 12 AM", timed("19:00", 300)],
    ["Wed, Dec 30, 8 PM – Thu, Dec 31, 8 AM", timed("20:00", 720)],
    ["Wed, Dec 30, 9 AM", timed("09:00", 0)],
    ["Wed, Dec 30", allDay(1)],
    ["Wed, Dec 30 – Fri, Jan 1", allDay(3)],
  ])("%s", (words, time) => {
    expect(whenInFull({ date: "2026-12-30", time }, today)).toBe(words);
  });

  it("leave out the end in a list", () => {
    expect(whenItStarts({ date: "2026-12-30", time: timed("18:30", 90) }, today)).toBe(
      "Wed, Dec 30, 6:30 PM",
    );
    expect(whenItStarts({ date: "2026-12-30", time: allDay(2) }, today)).toBe(
      "Wed, Dec 30 – Thu, Dec 31",
    );
  });
});

describe("repeats in words", () => {
  it.each([
    ["FREQ=DAILY", "Every day"],
    ["FREQ=DAILY;INTERVAL=3", "Every 3 days"],
    ["FREQ=WEEKLY;BYDAY=WE;WKST=SU", "Every week on Wednesday"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=SU", "Every other week on Tuesday"],
    ["FREQ=WEEKLY;BYDAY=MO,WE,FR;WKST=SU", "Every week on Monday, Wednesday and Friday"],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;WKST=SU", "Every weekday"],
    ["FREQ=MONTHLY;BYDAY=1SA", "Every month on the first Saturday"],
    ["FREQ=MONTHLY;BYDAY=-1SU", "Every month on the last Sunday"],
    ["FREQ=MONTHLY;BYMONTHDAY=22", "Every month on the 22nd"],
    ["FREQ=MONTHLY;BYMONTHDAY=11", "Every month on the 11th"],
    ["FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=-1", "Every 3 months on the last day"],
    ["FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25", "Every year on December 25"],
    ["FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "Every year on the fourth Thursday of November"],
    ["FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1", "Every year on the last day of February"],
    ["FREQ=DAILY;UNTIL=20270303", "Every day, until Mar 3"],
    ["FREQ=DAILY;UNTIL=20280303", "Every day, until Mar 3, 2028"],
    ["FREQ=DAILY;COUNT=6", "Every day, 6 times"],
  ])("%s is %s", (rule, words) => {
    expect(repeatInWords(rule, today)).toBe(words);
  });

  it("say nothing of an event that does not repeat", () => {
    expect(repeatInWords(null, today)).toBe("");
  });
});
