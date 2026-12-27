import type { DraftSummary, ShownOccurrence } from "../shared/api.js";
import { dayOf, type IsoDate } from "../shared/dates.js";
import {
  compareOccurrences,
  lastDateIn,
  lastDayOf,
  occurrencesBetween,
  scheduleOf,
} from "../shared/event.js";

/** What the month shows: a published event on one date, or a new event nobody has published yet. */
export interface ShownEvent extends ShownOccurrence {
  readonly draft: boolean;
  /** The version of the draft that is shown. A published event has none. */
  readonly version: string | undefined;
  /** Undefined until it is opened: only a draft comes with it. */
  readonly details: string | undefined;
}

export const publishedEvent = (occurrence: ShownOccurrence): ShownEvent => ({
  ...occurrence,
  details: undefined,
  draft: false,
  version: undefined,
});

/** The dates of events that are still drafts. Changes to a published event are left to its editor: the
 * month shows what is published. */
export function draftEvents(
  drafts: readonly DraftSummary[],
  from: IsoDate,
  to: IsoDate,
): ShownEvent[] {
  return drafts
    .filter(({ published }) => !published)
    .flatMap(({ fields, id, version }) => {
      const last = lastDateIn(fields);
      return last === undefined
        ? []
        : occurrencesBetween(scheduleOf(fields, last), from, to).map((occurrence) => ({
            ...occurrence,
            draft: true,
            eventId: id,
            rule: fields.rule,
            version,
          }));
    });
}

/** One event in one week: the days it covers there, and the line it is drawn on. */
export interface Placed {
  readonly event: ShownEvent;
  /** Its first day in this week, and how many days of the week it covers from there. */
  readonly date: IsoDate;
  readonly days: number;
  readonly line: number;
  /** Whether it began before this week, or goes on after it. */
  readonly isContinued: boolean;
  readonly continues: boolean;
}

/**
 * Gives every event in a week a line, so that one lasting several days is a single bar and nothing is
 * drawn over it. The longer ones go on top, and each day reads in order below them.
 */
export function placeWeek(events: readonly ShownEvent[], week: readonly IsoDate[]): Placed[] {
  const from = week[0] ?? "";
  const to = week.at(-1) ?? "";
  const inWeek = events
    .filter((event) => event.date <= to && lastDayOf(event) >= from)
    .map((event) => {
      const last = lastDayOf(event);
      const date = event.date < from ? from : event.date;
      const days = dayOf(last > to ? to : last) - dayOf(date) + 1;
      return { continues: last > to, date, days, event, isContinued: event.date < from };
    })
    .sort(
      (a, b) =>
        Number(b.days > 1) - Number(a.days > 1) ||
        (a.days > 1 ? dayOf(a.date) - dayOf(b.date) || b.days - a.days : 0) ||
        compareOccurrences(a.event, b.event),
    );

  const taken = new Set<string>();
  return inWeek.map((placed) => {
    const first = dayOf(placed.date);
    const cells = (line: number) =>
      Array.from({ length: placed.days }, (_, day) => `${first + day}/${line}`);
    let line = 0;
    while (cells(line).some((cell) => taken.has(cell))) {
      line += 1;
    }
    for (const cell of cells(line)) {
      taken.add(cell);
    }
    return { ...placed, line };
  });
}

/** Everything that touches one day, in the order a list shows it. */
export function eventsOn(events: readonly ShownEvent[], date: IsoDate): ShownEvent[] {
  return events
    .filter((event) => event.date <= date && lastDayOf(event) >= date)
    .sort((a, b) => Number(b.date < date) - Number(a.date < date) || compareOccurrences(a, b));
}
