import type {
  ModuleUiHostContext,
  ModuleUiLocation,
  ModuleUiNavigation,
} from "@ekklesia/module-ui-sdk";
import { EmptyState } from "@ekklesia/ui";
import {
  type ReactElement,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Month } from "../shared/month.js";
import { createApi } from "./api.js";
import { EventsPage } from "./EventsPage.js";
import { MonthPage } from "./MonthPage.js";
import { recallMonth, rememberMonth } from "./remembered-month.js";

const NO_LOCATION: ModuleUiLocation = Object.freeze({ page: undefined, path: "" });

/** Where the host says this module is. The host owns the address and the sidebar; Calendar only draws
 * the page that is open. A host without addressable pages shows the landing view. */
function useModuleLocation(navigation: ModuleUiNavigation | undefined): ModuleUiLocation {
  const subscribe = useCallback(
    (listener: () => void) => navigation?.subscribe(listener) ?? (() => undefined),
    [navigation],
  );
  const read = useCallback(() => navigation?.location() ?? NO_LOCATION, [navigation]);
  return useSyncExternalStore(subscribe, read, read);
}

/** Below this width a week of named events no longer fits side by side. */
const NARROW_EM = 40;

/** Whether the page is as narrow as a phone's. The page's own width decides, not the window's, because
 * the sidebar takes its share of a tablet's. */
function useIsNarrow(page: RefObject<HTMLElement | null>): boolean {
  const [isNarrow, setIsNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = page.current;
    if (element === null) {
      return;
    }
    const measure = () => {
      const em = Number.parseFloat(getComputedStyle(element).fontSize) || 16;
      setIsNarrow(element.clientWidth < NARROW_EM * em);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [page]);
  return isNarrow;
}

/** Calendar's Dashboard pages: Month, its landing view, and Events. */
export function CalendarApp({ context }: { readonly context: ModuleUiHostContext }): ReactElement {
  // What to show, never what is allowed: the server checks every request.
  return context.permissions.has("calendar.events.read") ? (
    <Pages context={context} />
  ) : (
    <div className="ek-root">
      <EmptyState
        description="Ask an administrator for access."
        title="You don't have access to the calendar"
      />
    </div>
  );
}

function Pages({ context }: { readonly context: ModuleUiHostContext }): ReactElement {
  const location = useModuleLocation(context.navigation);
  const api = useMemo(() => createApi(context.api), [context.api]);
  const canWrite = context.permissions.has("calendar.events.write");
  const page = useRef<HTMLDivElement>(null);
  const isNarrow = useIsNarrow(page);
  const [month, setMonth] = useState<Month | undefined>(recallMonth);
  const goToMonth = (next: Month | undefined) => {
    rememberMonth(next);
    setMonth(next);
  };

  return (
    <div className="ek-root calendar-page" ref={page}>
      {location.page === "events" ? (
        <EventsPage api={api} canWrite={canWrite} />
      ) : (
        <MonthPage
          api={api}
          canWrite={canWrite}
          isNarrow={isNarrow}
          month={month}
          onMonth={goToMonth}
        />
      )}
    </div>
  );
}
