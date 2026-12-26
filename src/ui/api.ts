import type { ModuleUiApiClient } from "@ekklesia/module-ui-sdk";
import type {
  CancelDates,
  ChangeDates,
  Changed,
  Church,
  DraftAnswer,
  DraftsAnswer,
  EventAnswer,
  EventsAnswer,
  NewDraft,
  OccurrencesAnswer,
  PublishDraft,
  SaveDraft,
} from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";

/** What Calendar's server says about something it did not do. */
interface Failure {
  readonly code?: string;
  /** The event and its draft as they are now, when what was sent was out of date. */
  readonly current?: DraftAnswer;
  /** The single dates whose own changes would be lost. */
  readonly dates?: readonly IsoDate[];
  /** The last date that stays as it is. */
  readonly date?: IsoDate;
}

/** An answer that was not a success. */
export class RequestError extends Error {
  readonly status: number;
  readonly failure: Failure;

  constructor(status: number, failure: Failure) {
    super(`The server answered ${status}.`);
    this.name = "RequestError";
    this.status = status;
    this.failure = failure;
  }
}

/** Whether the same request may well work a little later. */
export const isTemporary = (error: unknown): boolean =>
  !(error instanceof RequestError) || error.status >= 500 || error.status === 429;

export const currentOf = (error: unknown): DraftAnswer | undefined =>
  error instanceof RequestError ? error.failure.current : undefined;

export const isGone = (error: unknown): boolean =>
  error instanceof RequestError && error.status === 404;

export interface CalendarApi {
  church(): Promise<Church>;
  /** Without a range: the weeks of the month it is now at the church. */
  occurrences(
    range: { readonly from: IsoDate; readonly to: IsoDate } | undefined,
    signal: AbortSignal,
  ): Promise<OccurrencesAnswer>;
  upcoming(search: string, signal: AbortSignal): Promise<EventsAnswer>;
  /** One page of past events. `after` is what the page before it answered as `next`. */
  past(search: string, after: string | undefined, signal?: AbortSignal): Promise<EventsAnswer>;
  event(id: string, date: IsoDate | undefined, signal: AbortSignal): Promise<EventAnswer>;

  drafts(signal: AbortSignal): Promise<DraftsAnswer>;
  draft(id: string, date: IsoDate | undefined): Promise<DraftAnswer>;
  createDraft(draft: NewDraft): Promise<DraftAnswer>;
  saveDraft(id: string, draft: SaveDraft): Promise<DraftAnswer>;
  discardDraft(id: string, version: string): Promise<void>;
  restoreDraft(id: string): Promise<DraftAnswer>;

  publish(id: string, draft: PublishDraft): Promise<Changed>;
  cancel(id: string, dates: CancelDates): Promise<Changed>;
  remove(id: string, dates: ChangeDates): Promise<Changed>;
  /** Undoes the deletion that made this revision. */
  restore(id: string, revision: number): Promise<Changed>;
}

async function failureOf(response: Response): Promise<Failure> {
  try {
    return ((await response.json()) as Failure | null) ?? {};
  } catch {
    return {};
  }
}

export function createApi(client: ModuleUiApiClient): CalendarApi {
  const request = async <T>(path: string, init: RequestInit): Promise<T> => {
    const response = await client.request(path, init);
    if (!response.ok) {
      throw new RequestError(response.status, await failureOf(response));
    }
    return (await response.json()) as T;
  };

  const get = <T>(
    path: string,
    query: Readonly<Record<string, string | undefined>> = {},
    signal?: AbortSignal,
  ): Promise<T> => {
    const given = Object.entries(query).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== "",
    );
    const search = new URLSearchParams(given).toString();
    return request(search === "" ? path : `${path}?${search}`, signal ? { signal } : {});
  };

  const send = <T>(method: "POST" | "PUT", path: string, body: unknown): Promise<T> =>
    request(path, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method,
    });

  return {
    cancel: (id, dates) => send("POST", `events/${id}/cancel`, dates),
    church: () => get("church"),
    createDraft: (draft) => send("POST", "drafts", draft),
    discardDraft: async (id, version) => {
      await request(`drafts/${id}?version=${version}`, { method: "DELETE" });
    },
    draft: (id, date) => get(`drafts/${id}`, { date }),
    drafts: (signal) => get("drafts", {}, signal),
    event: (id, date, signal) => get(`events/${id}`, { date }, signal),
    occurrences: (range, signal) => get("occurrences", { ...range }, signal),
    past: (search, after, signal) => get("events", { after, list: "past", search }, signal),
    publish: (id, draft) => send("POST", `events/${id}/publish`, draft),
    remove: (id, dates) => send("POST", `events/${id}/delete`, dates),
    restore: (id, revision) => send("POST", `events/${id}/restore`, { revision }),
    restoreDraft: (id) => send("POST", `drafts/${id}/restore`, {}),
    saveDraft: (id, draft) => send("PUT", `drafts/${id}`, draft),
    upcoming: (search, signal) => get("events", { list: "upcoming", search }, signal),
  };
}

/** A random UUID. `crypto.randomUUID` is missing where the Dashboard is reached without HTTPS. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, "$1-$2-$3-$4-$5");
}
