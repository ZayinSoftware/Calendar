import type { ModuleUiApiClient } from "@ekklesia/module-ui-sdk";
import type { DraftsAnswer, EventAnswer, EventsAnswer, OccurrencesAnswer } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";

/** An answer that was not a success. `code` is Calendar's own, when the answer had one. */
export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`The server answered ${status}.`);
    this.name = "RequestError";
  }
}

export interface CalendarApi {
  /** Without a range: the weeks of the month it is now at the church. */
  occurrences(
    range: { readonly from: IsoDate; readonly to: IsoDate } | undefined,
    signal: AbortSignal,
  ): Promise<OccurrencesAnswer>;
  upcoming(search: string, signal: AbortSignal): Promise<EventsAnswer>;
  /** One page of past events. `after` is what the page before it answered as `next`. */
  past(search: string, after: string | undefined, signal: AbortSignal): Promise<EventsAnswer>;
  event(id: string, date: IsoDate, signal: AbortSignal): Promise<EventAnswer>;
  drafts(signal: AbortSignal): Promise<DraftsAnswer>;
}

async function codeOf(response: Response): Promise<string | undefined> {
  try {
    const { code } = (await response.json()) as { readonly code?: unknown };
    return typeof code === "string" ? code : undefined;
  } catch {
    return undefined;
  }
}

export function createApi(client: ModuleUiApiClient): CalendarApi {
  const get = async <T>(
    path: string,
    query: Readonly<Record<string, string | undefined>>,
    signal: AbortSignal,
  ): Promise<T> => {
    const given = Object.entries(query).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== "",
    );
    const search = new URLSearchParams(given).toString();
    const response = await client.request(search === "" ? path : `${path}?${search}`, { signal });
    if (!response.ok) {
      throw new RequestError(response.status, await codeOf(response));
    }
    return (await response.json()) as T;
  };

  return {
    drafts: (signal) => get("drafts", {}, signal),
    event: (id, date, signal) => get(`events/${id}`, { date }, signal),
    occurrences: (range, signal) => get("occurrences", { ...range }, signal),
    past: (search, after, signal) => get("events", { after, list: "past", search }, signal),
    upcoming: (search, signal) => get("events", { list: "upcoming", search }, signal),
  };
}
