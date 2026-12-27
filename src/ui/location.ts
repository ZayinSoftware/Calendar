import type { ModuleUiLocation, ModuleUiNavigation } from "@ekklesia/module-ui-sdk";
import { type IsoDate, isDate } from "../shared/dates.js";

/** Calendar's own addresses, beneath the ones its manifest declares. */

export type Screen =
  | { readonly kind: "events" }
  | { readonly kind: "month" }
  | {
      readonly kind: "event";
      readonly id: string;
      /** The date it was opened on, or for a new event the date it starts from. */
      readonly date: IsoDate | undefined;
      readonly isNew: boolean;
    };

export const MONTH_PATH = "";
export const EVENTS_PATH = "events";
const NEW = "new";
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;

const pathOf = (...parts: readonly (string | undefined)[]): string =>
  [EVENTS_PATH, ...parts].filter((part) => part !== undefined).join("/");

export const eventPath = (id: string, date?: IsoDate): string => pathOf(id, date);

/** A new event has its id and its address before anything is typed. The host moves the focus whenever
 * an address changes, and that must not happen to someone who is typing (Ekklesia #372). */
export const newEventPath = (id: string, date?: IsoDate): string => pathOf(NEW, id, date);

/** An address that names nothing shows the page it is beneath. */
export function screenAt(path: string): Screen {
  const [page, ...parts] = path.split("/");
  if (page !== EVENTS_PATH) {
    return { kind: "month" };
  }
  const isNew = parts[0] === NEW;
  const [id, date, ...rest] = isNew ? parts.slice(1) : parts;
  const isEvent =
    id !== undefined && UUID.test(id) && (date === undefined || isDate(date)) && rest.length === 0;
  return isEvent ? { date, id, isNew, kind: "event" } : { kind: "events" };
}

/** For a host without addressable pages: Calendar still moves between its own, with no address. */
export function createLocalNavigation(): ModuleUiNavigation {
  const listeners = new Set<() => void>();
  const at = (path: string): ModuleUiLocation => ({
    page: path.startsWith(EVENTS_PATH) ? EVENTS_PATH : undefined,
    path,
  });
  let location = at(MONTH_PATH);
  const navigate = (path: string) => {
    location = at(path);
    for (const listener of [...listeners]) {
      listener();
    }
  };
  return {
    link: (path) => ({
      href: "#",
      onClick: (event) => {
        event.preventDefault();
        navigate(path);
      },
    }),
    location: () => location,
    navigate,
    settings: undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
