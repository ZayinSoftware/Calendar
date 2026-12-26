import type {
  ModuleUiHostContext,
  ModuleUiLocation,
  ModuleUiNavigation,
} from "@ekklesia/module-ui-sdk";
import { EmptyState, PageHeader } from "@ekklesia/ui";
import { type ReactElement, useCallback, useSyncExternalStore } from "react";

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

/** Calendar's Dashboard pages: Month, its landing view, and Events. */
export function CalendarApp({ context }: { readonly context: ModuleUiHostContext }): ReactElement {
  const location = useModuleLocation(context.navigation);

  // What to show, never what is allowed: the server checks every request.
  if (!context.permissions.has("calendar.events.read")) {
    return (
      <EmptyState
        description="Ask an administrator for access."
        title="You don't have access to the calendar"
      />
    );
  }

  return (
    <div className="calendar-page">
      <PageHeader title={location.page === "events" ? "Events" : "Month"} />
      <EmptyState title="No events yet" />
    </div>
  );
}
