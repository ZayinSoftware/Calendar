/**
 * Everything Calendar tells a caller it could not do. Each has a fixed code and message, and carries
 * nothing but what the caller may see: never a caught error, a query, or another module's text. An
 * unexpected error is not caught here; the platform answers it without its details.
 */
const FAILURES = {
  /** The event changed after the caller read it. */
  CALENDAR_EVENT_CHANGED: [409, "This event has changed since you opened it."],
  /** Someone saved the draft after the caller read it. The answer carries the newest one. */
  CALENDAR_DRAFT_CHANGED: [409, "Someone else has changed this draft."],
  /** The event no longer has the date the draft was made for. The answer carries what is there now. */
  CALENDAR_DATE_GONE: [409, "The date these changes were made for is no longer on the calendar."],
  /** Publishing would drop changes made to single dates. The answer lists them. */
  CALENDAR_DATES_LOST: [409, "Changes made to single dates would be lost."],
  /** "This and following" cannot start on or before a date that stays. The answer says which. */
  CALENDAR_DATE_TOO_EARLY: [409, "Choose a later date."],
  CALENDAR_NAME_REQUIRED: [422, "An event needs a name before it is published."],
  CALENDAR_INVALID_REQUEST: [400, "The request is not valid."],
  CALENDAR_NOT_FOUND: [404, "There is no such event."],
} as const satisfies Record<string, readonly [status: number, message: string]>;

export type CalendarErrorCode = keyof typeof FAILURES;

export class CalendarError extends Error {
  readonly code: CalendarErrorCode;
  readonly detail: Readonly<Record<string, unknown>>;

  constructor(code: CalendarErrorCode, detail: Readonly<Record<string, unknown>> = {}) {
    super(FAILURES[code][1]);
    this.name = "CalendarError";
    this.code = code;
    this.detail = detail;
  }

  toResponse(): Response {
    const [status, message] = FAILURES[this.code];
    return Response.json({ ...this.detail, code: this.code, message }, { status });
  }
}
