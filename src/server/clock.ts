import { dayOf, type IsoDate } from "../shared/dates.js";
import { type Occurrence, startMinutes } from "../shared/event.js";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Now, as the church's clock has it. */
export interface ChurchClock {
  readonly today: IsoDate;
  /** False when nobody knows the zone this church's setting names. Times are then read as UTC. */
  readonly timezoneKnown: boolean;
  /** Whether an occurrence has ended. */
  readonly isOver: (occurrence: Occurrence) => boolean;
}

export type WallClock = (moment: number) => number;

/** Reads a moment as a zone's clock shows it, as the milliseconds of the same clock time in UTC. */
export function wallClockIn(timezone: string): WallClock | undefined {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
      minute: "numeric",
      month: "numeric",
      second: "numeric",
      timeZone: timezone,
      year: "numeric",
    });
  } catch {
    return undefined;
  }
  return (moment) => {
    const part = Object.fromEntries(
      format.formatToParts(moment).map(({ type, value }) => [type, Number(value)]),
    ) as Record<"day" | "hour" | "minute" | "month" | "second" | "year", number>;
    return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  };
}

const wallTime = (date: IsoDate, minutes: number): number =>
  dayOf(date) * DAY_MS + minutes * MINUTE_MS;

/**
 * The exact moment of a clock time (ADR 0002). One that the spring change skips uses the offset from
 * before the change, and one that happens twice means the first.
 */
export function momentOf(wallClock: WallClock, date: IsoDate, minutes: number): number {
  const wall = wallTime(date, minutes);
  const offsetAt = (moment: number) => wallClock(moment) - moment;
  // No zone is more than a day from UTC, so these are the offsets on either side of any change.
  const before = wall - offsetAt(wall - DAY_MS);
  const after = wall - offsetAt(wall + DAY_MS);
  const real = [before, after].filter((moment) => wallClock(moment) === wall);
  return real.length === 0 ? before : Math.min(...real);
}

/**
 * When an occurrence really starts and ends (ADR 0002). It ends at its end time on the clock, unless it
 * starts at a time that the spring change skips: then it keeps its length from where it really starts.
 */
export function intervalOf(
  wallClock: WallClock,
  { date, time }: Pick<Occurrence, "date" | "time">,
): { readonly start: number; readonly end: number } {
  const from = startMinutes(time);
  const start = momentOf(wallClock, date, from);
  const skipped = !time.allDay && wallClock(start) !== wallTime(date, from);
  return {
    end: skipped
      ? start + time.minutes * MINUTE_MS
      : momentOf(wallClock, date, from + time.minutes),
    start,
  };
}

const utc: WallClock = (moment) => moment;

export function churchClock(timezone: string | undefined, now: Date = new Date()): ChurchClock {
  const known = timezone === undefined ? undefined : wallClockIn(timezone);
  const wallClock = known ?? utc;
  return {
    isOver: (occurrence) => intervalOf(wallClock, occurrence).end <= now.getTime(),
    timezoneKnown: known !== undefined,
    today: new Date(wallClock(now.getTime())).toISOString().slice(0, 10),
  };
}
