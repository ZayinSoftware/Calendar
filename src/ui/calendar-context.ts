import type { ModuleUiNavigation } from "@ekklesia/module-ui-sdk";
import { createContext, useContext } from "react";
import type { EventAnswer } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import type { CalendarApi } from "./api.js";

/** What can be done to a published event from wherever it is shown. It is never deleted (ADR 0003). */
export type EventAction = "bringBack" | "cancel";

/** What every page of Calendar shares. */
export interface Calendar {
  readonly api: CalendarApi;
  /** What to show, never what is allowed: the server checks every request. */
  readonly can: { readonly publish: boolean; readonly write: boolean };
  readonly navigation: ModuleUiNavigation;
  /** Grows with each change made here, so a page knows to ask again. */
  readonly changes: number;
  /** Opens the editor on a new event, on this date or today. */
  readonly startEvent: (date?: IsoDate) => void;
  /** Asks which dates it is for when there is a choice, and does it. */
  readonly act: (action: EventAction, event: EventAnswer) => void;
  /** Deletes an event that was never published, unless it is no longer the version that is shown. */
  readonly deleteDraft: (id: string, version: string) => void;
}

export const CalendarContext = createContext<Calendar | undefined>(undefined);

export function useCalendar(): Calendar {
  const calendar = useContext(CalendarContext);
  if (calendar === undefined) {
    throw new Error("Only Calendar's own pages can use this.");
  }
  return calendar;
}
