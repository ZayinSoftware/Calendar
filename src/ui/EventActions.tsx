import { ConfirmationDialog } from "@ekklesia/ui";
import { type ReactElement, useState } from "react";
import type { Changed, EventAnswer, Scope } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import { type CalendarApi, isGone, RequestError } from "./api.js";
import type { EventAction } from "./calendar-context.js";
import type { MenuItem } from "./Menu.js";
import { ScopeDialog } from "./ScopeDialog.js";

export interface AskedAction {
  readonly action: EventAction;
  readonly event: EventAnswer;
}

export const ACTIONS: Readonly<
  Record<EventAction, { readonly done: string; readonly label: string }>
> = {
  bringBack: { done: "Event brought back", label: "Bring back" },
  cancel: { done: "Event cancelled", label: "Cancel event" },
  delete: { done: "Event deleted", label: "Delete event" },
};

/** What a published event's ⋮ offers to whoever may publish. */
export function actionsFor(
  { cancelled }: Pick<EventAnswer, "cancelled">,
  onSelect: (action: EventAction) => void,
): MenuItem[] {
  return ([cancelled ? "bringBack" : "cancel", "delete"] as const).map((action) => ({
    label: ACTIONS[action].label,
    onSelect: () => onSelect(action),
  }));
}

/** Does it to one event, or to some of its dates. The revision keeps it from being done to an event that
 * is no longer what the person saw. */
export function perform(
  api: CalendarApi,
  { action, event }: AskedAction,
  scope: Scope,
): Promise<Changed> {
  const dates = { date: event.originalDate, revision: event.revision, scope };
  return action === "delete"
    ? api.remove(event.id, dates)
    : api.cancel(event.id, { ...dates, cancelled: action === "cancel" });
}

/** Why it was not done, in words. */
export const problemWith = (error: unknown): string =>
  isGone(error) || (error instanceof RequestError && error.failure.current !== undefined)
    ? "Someone else has just changed this event. Look at it again first."
    : "That didn't work. Try again.";

/** Asks what has to be known before something is done to an event. */
export function ActionDialog(props: {
  readonly asked: AskedAction;
  readonly onCancel: () => void;
  /** Settles once it is done, and rejects when it could not be. */
  readonly onConfirm: (scope: Scope) => Promise<void>;
  readonly today: IsoDate;
}): ReactElement {
  const { action, event } = props.asked;
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { label } = ACTIONS[action];
  const isCancel = action === "cancel";
  const cancelLabel = isCancel ? "Keep it" : "Cancel";

  const confirm = async (scope: Scope) => {
    setIsBusy(true);
    setProblem(undefined);
    try {
      await props.onConfirm(scope);
    } catch (error) {
      setProblem(problemWith(error));
      setIsBusy(false);
    }
  };

  return event.manyDates ? (
    <ScopeDialog
      busy={isBusy}
      cancelLabel={cancelLabel}
      confirmLabel={label}
      date={event.fields.date}
      isDangerous={action === "delete"}
      onCancel={props.onCancel}
      onConfirm={(scope) => void confirm(scope)}
      problem={problem}
      title={label}
      today={props.today}
    />
  ) : (
    <ConfirmationDialog
      busy={isBusy}
      cancelLabel={cancelLabel}
      confirmLabel={label}
      description={problem ?? "It stays on the calendar, crossed out."}
      onCancel={props.onCancel}
      onConfirm={() => void confirm("all")}
      open
      title="Cancel this event?"
    />
  );
}
