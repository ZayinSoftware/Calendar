import { type IsoDate, partsOf, weekdayOf } from "../shared/dates.js";
import { daysBetween, type EventTime, lastDayOf } from "../shared/event.js";
import type { Month } from "../shared/month.js";
import { type DayOfMonth, type Rule, readRule } from "../shared/rule.js";

/** Dates, times, and repeats in words. Nothing here knows what time it is, or where. */

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const monthName = (month: number): string => MONTHS[month - 1] ?? "";
const short = (name: string): string => name.slice(0, 3);
const weekdayName = (date: IsoDate): string => WEEKDAYS[weekdayOf(date)] ?? "";

/** `December 2026` */
export function monthTitle(month: Month): string {
  return `${monthName(Number(month.slice(5)))} ${month.slice(0, 4)}`;
}

/** `Dec 30`, with the year too when it would be guessed wrong. */
export function dayAndMonth(date: IsoDate, today: IsoDate): string {
  const [year, month, day] = partsOf(date);
  const isClear =
    year === partsOf(today)[0] || (date > today && daysBetween(today, date) < SOON_DAYS);
  return `${short(monthName(month))} ${day}${isClear ? "" : `, ${year}`}`;
}

/** Up to here a date in the next year needs no year: it cannot be taken for one in this year. */
const SOON_DAYS = 300;

/** `Wed, Dec 30` */
export function shortDate(date: IsoDate, today: IsoDate): string {
  return `${short(weekdayName(date))}, ${dayAndMonth(date, today)}`;
}

/** `Thursday, Dec 24` */
export function dayTitle(date: IsoDate, today: IsoDate): string {
  return `${weekdayName(date)}, ${dayAndMonth(date, today)}`;
}

/** `Thursday, December 24, 2026`, to be heard rather than seen. */
export function fullDate(date: IsoDate): string {
  const [year, month, day] = partsOf(date);
  return `${weekdayName(date)}, ${monthName(month)} ${day}, ${year}`;
}

/** The number in a day's corner: `24`, or `Jan 1` where another month begins. */
export function dayNumber(date: IsoDate, month: Month): string {
  const [, number, day] = partsOf(date);
  return day === 1 && !date.startsWith(month) ? `${short(monthName(number))} 1` : String(day);
}

/** A clock time in its two halves: `6:30` and `PM`. Whole hours leave out the minutes. */
function clock(minutes: number): readonly [time: string, half: "AM" | "PM"] {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const shown = `${hour % 12 === 0 ? 12 : hour % 12}`;
  return [
    minute === 0 ? shown : `${shown}:${String(minute).padStart(2, "0")}`,
    hour < 12 ? "AM" : "PM",
  ];
}

const minutesOf = (start: string): number =>
  Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5));

/** When it starts: `6:30 PM`, or undefined for an all-day event. */
export function startTime({ start }: EventTime): string | undefined {
  return start === null ? undefined : clock(minutesOf(start)).join(" ");
}

/** The same, as small as it gets: `6:30pm`. */
export function tinyTime({ start }: EventTime): string | undefined {
  return start === null ? undefined : clock(minutesOf(start)).join("").toLowerCase();
}

export function endTime({ minutes, start }: EventTime): string | undefined {
  return start === null ? undefined : clock(minutesOf(start) + minutes).join(" ");
}

export interface When {
  readonly date: IsoDate;
  readonly time: EventTime;
}

/** When something is, from start to end: `Wed, Dec 30, 6:30 – 8 PM`, `Fri, Feb 12 – Sun, Feb 14`. */
export function whenInFull({ date, time }: When, today: IsoDate): string {
  const first = shortDate(date, today);
  const lastDay = lastDayOf({ date, time });
  const last = shortDate(lastDay, today);
  if (time.start === null) {
    return lastDay === date ? first : `${first} – ${last}`;
  }
  const [start, startHalf] = clock(minutesOf(time.start));
  const [end, endHalf] = clock(minutesOf(time.start) + time.minutes);
  if (lastDay !== date) {
    return `${first}, ${start} ${startHalf} – ${last}, ${end} ${endHalf}`;
  }
  return time.minutes === 0
    ? `${first}, ${start} ${startHalf}`
    : `${first}, ${start}${startHalf === endHalf ? "" : ` ${startHalf}`} – ${end} ${endHalf}`;
}

/** When it starts, for a list: `Wed, Dec 30, 6:30 PM`. All-day events show all their days. */
export function whenItStarts({ date, time }: When, today: IsoDate): string {
  const start = startTime(time);
  return start === undefined
    ? whenInFull({ date, time }, today)
    : `${shortDate(date, today)}, ${start}`;
}

const PLACES = ["first", "second", "third", "fourth", "fifth"];

function ordinal(day: number): string {
  const teen = day > 10 && day < 14;
  const ending = teen ? undefined : ["st", "nd", "rd"][(day % 10) - 1];
  return `${day}${ending ?? "th"}`;
}

/** `the 22nd`, `the first Friday`, `the last day` */
export function dayOfMonthInWords(on: DayOfMonth): string {
  if ("day" in on) {
    return on.day === -1 ? "the last day" : `the ${ordinal(on.day)}`;
  }
  return `the ${PLACES[on.nth - 1] ?? "last"} ${WEEKDAYS[on.weekday]}`;
}

/** `every week`, `every other week`, `every 3 weeks` */
function every(interval: number, unit: string): string {
  return interval === 1
    ? `Every ${unit}`
    : interval === 2
      ? `Every other ${unit}`
      : `Every ${interval} ${unit}s`;
}

/** `Monday, Wednesday and Friday` */
export function inWords(words: readonly string[]): string {
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
}

function repeats(rule: Rule): string {
  if (rule.frequency === "DAILY") {
    return every(rule.interval, "day");
  }
  if (rule.frequency === "WEEKLY") {
    return rule.interval === 1 && rule.weekdays.join() === "1,2,3,4,5"
      ? "Every weekday"
      : `${every(rule.interval, "week")} on ${inWords(rule.weekdays.map((day) => WEEKDAYS[day] ?? ""))}`;
  }
  if (rule.frequency === "MONTHLY") {
    return `${every(rule.interval, "month")} on ${dayOfMonthInWords(rule.on)}`;
  }
  return "day" in rule.on && rule.on.day !== -1
    ? `${every(rule.interval, "year")} on ${monthName(rule.month)} ${rule.on.day}`
    : `${every(rule.interval, "year")} on ${dayOfMonthInWords(rule.on)} of ${monthName(rule.month)}`;
}

/** `Every week on Wednesday, until Mar 3`. Empty for an event that does not repeat. */
export function repeatInWords(text: string | null, today: IsoDate): string {
  if (text === null) {
    return "";
  }
  const rule = readRule(text);
  if (rule.end === null) {
    return repeats(rule);
  }
  return "until" in rule.end
    ? `${repeats(rule)}, until ${dayAndMonth(rule.end.until, today)}`
    : `${repeats(rule)}, ${rule.end.count === 1 ? "once" : `${rule.end.count} times`}`;
}
