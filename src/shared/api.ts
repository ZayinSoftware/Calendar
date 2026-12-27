import type { IsoDate } from "./dates.js";
import type { EventChanges, EventFields, Occurrence } from "./event.js";

/** What Calendar's pages and its server say to each other. */

/** `GET church` */
export interface Church {
  readonly today: IsoDate;
  /** False when the church's time zone setting names no zone. */
  readonly timezoneKnown: boolean;
}

/** An event on one date, as a list or the month shows it. */
export interface ShownOccurrence extends Omit<Occurrence, "details"> {
  readonly eventId: string;
  readonly rule: string | null;
}

/** `GET occurrences?from=&to=`: the published events that touch those days, at most 62 of them. Without
 * a range, the days are the weeks of the month it is now at the church. */
export interface OccurrencesAnswer {
  readonly church: Church;
  readonly occurrences: readonly ShownOccurrence[];
}

/** `GET events?list=upcoming|past&search=&after=` */
export interface EventsAnswer {
  readonly church: Church;
  /** Each event once: on its next date, or for a past event its last. */
  readonly events: readonly ShownOccurrence[];
  /** What to ask for `after` this page of past events, when there are more. */
  readonly next: string | null;
}

/** `GET events/:id?date=`: a published event, seen from the date asked for or the nearest it has. */
export interface EventAnswer {
  readonly id: string;
  readonly revision: number;
  readonly originalDate: IsoDate;
  readonly fields: EventFields;
  readonly cancelled: boolean;
  /** Whether it has other dates, so a change has to say which ones it is for. */
  readonly manyDates: boolean;
}

export interface Draft {
  /** Changes with every save. A save, a publish, and a discard name the one they saw. */
  readonly version: string;
  readonly ready: boolean;
  /** Every field of a new event, or only the changed fields of a published one. */
  readonly changes: EventChanges;
  /** The original date these changes were made for. Null for a new event. When the event has lost that
   * date, `event` shows the nearest one, and the draft has to be saved for a date that is there before
   * it can be published. */
  readonly fromDate: IsoDate | null;
  /** The event's revision when these changes were last looked at. Null for a new event. */
  readonly fromRevision: number | null;
}

/** `GET drafts/:id?date=`: what an editor opens. An unpublished event has no `event`, and a published
 * one without changes has no `draft`. */
export interface DraftAnswer {
  readonly id: string;
  readonly event: EventAnswer | null;
  readonly draft: Draft | null;
}

/** `GET drafts` */
export interface DraftsAnswer {
  readonly drafts: readonly DraftSummary[];
}

export interface DraftSummary {
  readonly id: string;
  /** Whether these are changes to a published event. */
  readonly published: boolean;
  readonly ready: boolean;
  /** The one these fields are from, so that nobody deletes a draft they have not seen. */
  readonly version: string;
  readonly fields: EventFields;
}

/** `POST drafts`. The page chooses the id, a random UUID, so asking twice never makes two events. */
export interface NewDraft {
  readonly id: string;
  readonly fields: EventFields;
}

/** `PUT drafts/:id`. For a published event, `date` and `revision` are the ones on screen. */
export interface SaveDraft {
  /** Null when the published event had no draft yet. */
  readonly version: string | null;
  readonly ready: boolean;
  readonly changes: EventChanges;
  readonly date: IsoDate | null;
  readonly revision: number | null;
}

export type Scope = "this" | "following" | "all";

/** `POST events/:id/cancel`. An event with one date needs no scope. */
export interface CancelDates {
  readonly revision: number;
  readonly date: IsoDate;
  readonly scope: Scope;
  /** False puts them back. */
  readonly cancelled: boolean;
}

/** `POST events/:id/publish`. A new event needs only its draft's version. For changes, `date` is the
 * draft's own `fromDate`. Asking again for the same version and scope, after an answer that got lost,
 * succeeds without publishing anything twice. */
export interface PublishDraft {
  readonly version: string;
  readonly revision: number | null;
  readonly date: IsoDate | null;
  readonly scope: Scope;
  /** The publisher has seen which single dates lose their own changes. */
  readonly loseDates: boolean;
}

/** What publishing and cancelling answer. */
export interface Changed {
  readonly revision: number;
  /** As it now looks from the date that was changed. */
  readonly event: EventAnswer | null;
}
