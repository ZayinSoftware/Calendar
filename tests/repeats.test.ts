import { describe, expect, it } from "vitest";
import { formatRule, readRule } from "../src/shared/rule.js";
import { daysOfMonthLike, usualRules, withFrequency } from "../src/ui/repeats.js";
import { dayOfMonthInWords, repeatInWords } from "../src/ui/words.js";

const offered = (date: string) =>
  usualRules(date).map((rule) => repeatInWords(formatRule(rule), date));

describe("the repeats offered", () => {
  it("fit the date they start on", () => {
    expect(offered("2027-01-01")).toEqual([
      "Every day",
      "Every weekday",
      "Every week on Friday",
      "Every other week on Friday",
      "Every month on the 1st",
      "Every month on the first Friday",
      "Every year on January 1",
    ]);
  });

  it("leave out weekdays at the weekend, and name the last of a month", () => {
    expect(offered("2027-01-30")).toEqual([
      "Every day",
      "Every week on Saturday",
      "Every other week on Saturday",
      "Every month on the 30th",
      "Every month on the last Saturday",
      "Every year on January 30",
    ]);
  });

  it("leave the fifth of a weekday and the last day to Custom", () => {
    expect(offered("2027-01-31")).not.toContain("Every month on the fifth Sunday");
    expect(daysOfMonthLike("2027-01-31").map(dayOfMonthInWords)).toEqual([
      "the 31st",
      "the fifth Sunday",
      "the last Sunday",
      "the last day",
    ]);
  });

  it("all begin on that date", () => {
    for (const date of ["2027-01-01", "2027-01-31", "2028-02-29", "2027-04-28"]) {
      for (const rule of usualRules(date)) {
        expect(() => readRule(formatRule(rule))).not.toThrow();
      }
    }
  });
});

describe("another unit", () => {
  const weekly = readRule("FREQ=WEEKLY;INTERVAL=3;BYDAY=TU,TH;WKST=SU;UNTIL=20270601");

  it("keeps how often and until when, on what the date is", () => {
    const inUnit = (unit: "DAILY" | "MONTHLY" | "WEEKLY" | "YEARLY") =>
      repeatInWords(formatRule(withFrequency(weekly, unit, "2027-01-05")), "2027-01-05");
    expect(inUnit("DAILY")).toBe("Every 3 days, until Jun 1");
    expect(inUnit("WEEKLY")).toBe("Every 3 weeks on Tuesday, until Jun 1");
    expect(inUnit("MONTHLY")).toBe("Every 3 months on the 5th, until Jun 1");
    expect(inUnit("YEARLY")).toBe("Every 3 years on January 5, until Jun 1");
  });
});
