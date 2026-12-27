import { RRuleTemporal } from "rrule-temporal";
import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";
import { addDays, dateOf, dayOf, type IsoDate, isDate, LAST_DATE } from "../src/shared/dates.js";
import {
  datesBackFrom,
  datesFrom,
  first,
  formatRule,
  lastDateOf,
  moveRule,
  parseRule,
  readRule,
} from "../src/shared/rule.js";
import { randomNumbers } from "./support/random.js";

function take<T>(values: Iterable<T>, count: number): T[] {
  const taken: T[] = [];
  for (const value of values) {
    if (taken.length === count) {
      break;
    }
    taken.push(value);
  }
  return taken;
}

const datesOf = (rule: string, start: IsoDate, count: number) =>
  take(datesFrom(readRule(rule), start, start), count);

describe("dates", () => {
  it.each([
    "2026-02-29",
    "2026-13-01",
    "2026-1-1",
    "1899-12-31",
    "2200-01-01",
    "",
    20260101,
    null,
  ])("refuses %s", (value) => {
    expect(isDate(value)).toBe(false);
  });

  it.each(["2028-02-29", "1900-01-01", "2199-12-31"])("reads %s", (value) => {
    expect(isDate(value)).toBe(true);
    expect(dateOf(dayOf(value))).toBe(value);
  });
});

describe("reading a rule", () => {
  it.each([
    "FREQ=DAILY",
    "FREQ=DAILY;INTERVAL=3;COUNT=10",
    "FREQ=WEEKLY;BYDAY=WE;WKST=SU",
    "FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE;WKST=SU;UNTIL=20270602",
    "FREQ=MONTHLY;BYMONTHDAY=31",
    "FREQ=MONTHLY;BYMONTHDAY=-1",
    "FREQ=MONTHLY;BYDAY=1FR",
    "FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR",
    "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24",
    "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29",
    "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH;COUNT=999",
  ])("keeps %s as it is", (text) => {
    expect(formatRule(readRule(text))).toBe(text);
  });

  it.each([
    ["nothing", ""],
    ["another frequency", "FREQ=HOURLY"],
    ["an interval of nothing", "FREQ=DAILY;INTERVAL=0"],
    ["an interval that is left out", "FREQ=DAILY;INTERVAL=1"],
    ["a week with no weekday", "FREQ=WEEKLY;WKST=SU"],
    ["weekdays out of order", "FREQ=WEEKLY;BYDAY=WE,SU;WKST=SU"],
    ["a weekday twice", "FREQ=WEEKLY;BYDAY=WE,WE;WKST=SU"],
    ["a week that starts on Monday", "FREQ=WEEKLY;BYDAY=WE;WKST=MO"],
    ["a week with no start", "FREQ=WEEKLY;BYDAY=WE"],
    ["a sixth weekday", "FREQ=MONTHLY;BYDAY=6FR"],
    ["the 32nd", "FREQ=MONTHLY;BYMONTHDAY=32"],
    ["a day and a weekday", "FREQ=MONTHLY;BYMONTHDAY=1;BYDAY=1FR"],
    ["a month in a monthly rule", "FREQ=MONTHLY;BYMONTH=1;BYMONTHDAY=1"],
    ["30 February", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30"],
    ["a thirteenth month", "FREQ=YEARLY;BYMONTH=13;BYMONTHDAY=1"],
    ["both kinds of end", "FREQ=DAILY;UNTIL=20270101;COUNT=3"],
    ["no times at all", "FREQ=DAILY;COUNT=0"],
    ["a last date that does not exist", "FREQ=DAILY;UNTIL=20270230"],
    ["an end with a time", "FREQ=DAILY;UNTIL=20270101T000000Z"],
    ["a second line", "FREQ=DAILY\nFREQ=DAILY"],
  ])("refuses %s", (_, text) => {
    expect(parseRule(text)).toBeUndefined();
  });
});

describe("odd dates", () => {
  it("skips a month without a 31st", () => {
    expect(datesOf("FREQ=MONTHLY;BYMONTHDAY=31", "2026-12-31", 4)).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-03-31",
      "2027-05-31",
    ]);
  });

  it("finds the last day of every month", () => {
    expect(datesOf("FREQ=MONTHLY;BYMONTHDAY=-1", "2027-12-31", 4)).toEqual([
      "2027-12-31",
      "2028-01-31",
      "2028-02-29",
      "2028-03-31",
    ]);
  });

  it("keeps 29 February for leap years, and knows 2100 is not one", () => {
    expect(datesOf("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29", "2092-02-29", 3)).toEqual([
      "2092-02-29",
      "2096-02-29",
      "2104-02-29",
    ]);
  });

  it("skips a month without a fifth Friday", () => {
    expect(datesOf("FREQ=MONTHLY;BYDAY=5FR", "2026-10-30", 4)).toEqual([
      "2026-10-30",
      "2027-01-29",
      "2027-04-30",
      "2027-07-30",
    ]);
  });

  it("starts weeks on Sunday, so every other Sunday and Wednesday are in one week", () => {
    expect(datesOf("FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE;WKST=SU", "2026-12-30", 4)).toEqual([
      "2026-12-30",
      "2027-01-10",
      "2027-01-13",
      "2027-01-24",
    ]);
  });

  it("stops at the last year Calendar keeps", () => {
    const dates = [...datesFrom(readRule("FREQ=DAILY"), "2199-12-30", "2199-12-30")];
    expect(dates).toEqual(["2199-12-30", LAST_DATE]);
  });
});

describe("where a rule ends", () => {
  it.each([
    ["never", "FREQ=WEEKLY;BYDAY=WE;WKST=SU", null],
    ["after a number of times", "FREQ=WEEKLY;BYDAY=WE;WKST=SU;COUNT=3", "2027-01-13"],
    ["after once", "FREQ=WEEKLY;BYDAY=WE;WKST=SU;COUNT=1", "2026-12-30"],
    ["on a date it has", "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270106", "2027-01-06"],
    ["before a date it does not have", "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270112", "2027-01-06"],
    ["before it starts", "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20261229", undefined],
    ["on dates that miss its first", "FREQ=WEEKLY;BYDAY=TH;WKST=SU", undefined],
    ["past the years Calendar keeps", "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=30;COUNT=999", undefined],
  ])("%s", (_, rule, last) => {
    expect(lastDateOf(readRule(rule), "2026-12-30")).toBe(last);
  });
});

describe("moving a rule with one of its dates", () => {
  it.each([
    ["FREQ=DAILY;INTERVAL=2", "2026-12-30", "2026-12-31", "FREQ=DAILY;INTERVAL=2"],
    [
      "FREQ=WEEKLY;BYDAY=SU,WE;WKST=SU",
      "2026-12-30",
      "2026-12-31",
      "FREQ=WEEKLY;BYDAY=SU,TH;WKST=SU",
    ],
    ["FREQ=WEEKLY;BYDAY=SU,WE;WKST=SU", "2026-12-30", "2027-01-03", "FREQ=WEEKLY;BYDAY=SU;WKST=SU"],
    [
      "FREQ=WEEKLY;BYDAY=WE;WKST=SU;UNTIL=20270602",
      "2026-12-30",
      "2026-12-31",
      "FREQ=WEEKLY;BYDAY=TH;WKST=SU;UNTIL=20270603",
    ],
    ["FREQ=MONTHLY;BYMONTHDAY=15", "2027-01-15", "2027-01-20", "FREQ=MONTHLY;BYMONTHDAY=20"],
    ["FREQ=MONTHLY;BYMONTHDAY=-1", "2027-01-31", "2027-02-28", "FREQ=MONTHLY;BYMONTHDAY=-1"],
    ["FREQ=MONTHLY;BYDAY=1FR", "2027-01-01", "2027-01-09", "FREQ=MONTHLY;BYDAY=2SA"],
    ["FREQ=MONTHLY;BYDAY=-1FR", "2027-01-29", "2027-01-28", "FREQ=MONTHLY;BYDAY=-1TH"],
    ["FREQ=MONTHLY;BYDAY=4FR", "2027-01-22", "2027-01-29", "FREQ=MONTHLY;BYDAY=-1FR"],
    [
      "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24",
      "2026-12-24",
      "2027-01-02",
      "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=2",
    ],
  ])("%s from %s to %s", (rule, from, to, moved) => {
    expect(formatRule(moveRule(readRule(rule), from, to))).toBe(moved);
  });
});

/** Rules of every kind Calendar has, each with a date it has. */
function* generatedRules(count: number): Generator<{ rule: string; start: IsoDate }> {
  const { chance, pick, whole } = randomNumbers(20261226);
  const names = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const dayOfMonth = () =>
    chance(0.5)
      ? `BYMONTHDAY=${pick([-1, 1, 15, 28, 29, 30, 31, whole(1, 31)])}`
      : `BYDAY=${pick([-1, 1, 2, 3, 4, 5])}${pick(names)}`;
  for (let made = 0; made < count; ) {
    const interval = pick([1, 1, 1, 2, 2, 3, 4, 6, 12, whole(1, 20)]);
    const every = interval === 1 ? "" : `;INTERVAL=${interval}`;
    const pattern = pick([
      () => `FREQ=DAILY${every}`,
      () => {
        const weekdays = names.filter(() => chance(0.35));
        return `FREQ=WEEKLY${every};BYDAY=${(weekdays.length === 0 ? ["WE"] : weekdays).join(",")};WKST=SU`;
      },
      () => `FREQ=MONTHLY${every};${dayOfMonth()}`,
      () => `FREQ=YEARLY${every};BYMONTH=${whole(1, 12)};${dayOfMonth()}`,
    ])();
    const rule = parseRule(pattern);
    const near = addDays("2020-01-01", whole(0, 8000));
    // Any date near there will do as an anchor, so one is looked for in every period.
    const start = rule && first(datesFrom({ ...rule, interval: 1 }, near, near));
    if (rule === undefined || start === undefined) {
      continue;
    }
    made += 1;
    yield { rule: pattern, start };
  }
}

describe("compared with rrule-temporal", () => {
  const compact = (date: IsoDate) => date.replaceAll("-", "");
  const theirs = (rule: string, start: IsoDate, count: number) =>
    new RRuleTemporal({
      dtstart: Temporal.ZonedDateTime.from(`${start}T00:00:00[UTC]`),
      rruleString: rule,
    } as unknown as ConstructorParameters<typeof RRuleTemporal>[0])
      .all((_, index) => index < count)
      .map((date) => date.toString().slice(0, 10));

  it("has the same dates for 600 generated rules", () => {
    for (const { rule, start } of generatedRules(600)) {
      // Dates past 2199 are not Calendar's to give, so each rule stops before that.
      const text = `${rule};UNTIL=${compact(addDays(start, 365 * 60))}`;
      const last = lastDateOf(readRule(text), start) ?? "";
      const ours = take(datesFrom(readRule(text), start, start), 25).filter((date) => date <= last);
      expect({ dates: ours, rule: text, start }).toEqual({
        dates: theirs(text, start, 25),
        rule: text,
        start,
      });
    }
  });

  it("has the same last date for 200 rules that end after a number of times", () => {
    const { whole } = randomNumbers(7);
    for (const { rule, start } of generatedRules(200)) {
      const count = whole(1, 8);
      const text = `${rule};COUNT=${count}`;
      const last = lastDateOf(readRule(text), start);
      if (last !== undefined) {
        expect({ last, rule: text, start }).toEqual({
          last: theirs(text, start, count).at(-1),
          rule: text,
          start,
        });
      }
    }
  });
});

describe("walking both ways", () => {
  it("finds the same dates backward as forward, from any anchor among them", () => {
    for (const { rule: text, start } of generatedRules(300)) {
      const rule = readRule(text);
      const forward = take(datesFrom(rule, start, start), 12);
      const last = forward.at(-1) ?? start;
      const from = (dates: Iterable<IsoDate>) => take(dates, forward.length);
      expect(from(datesBackFrom(rule, start, last)).toReversed()).toEqual(forward);
      expect(from(datesFrom(rule, last, start))).toEqual(forward);
      expect(from(datesBackFrom(rule, last, last)).toReversed()).toEqual(forward);
    }
  });
});
