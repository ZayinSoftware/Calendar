import { Badge, Dialog, IconButton } from "@ekklesia/ui";
import { Clock, Globe, Lock, MapPin, Repeat, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import type { EventAnswer } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import type { EventFields } from "../shared/event.js";
import { isGone } from "./api.js";
import { useCalendar } from "./calendar-context.js";
import { actionsFor } from "./EventActions.js";
import { Menu, type MenuItem } from "./Menu.js";
import { nameOf } from "./marks.js";
import type { ShownEvent } from "./month-layout.js";
import { EditLink } from "./parts.js";
import { placeCard } from "./place-card.js";
import { RetryNotice } from "./RetryNotice.js";
import { useLoaded } from "./use-loaded.js";
import { repeatInWords, whenInFull } from "./words.js";

interface CardProps {
  readonly event: ShownEvent;
  readonly today: IsoDate;
}

interface OpenedEvent {
  readonly event: ShownEvent;
  /** The server's answer, which says what can be done to it. */
  readonly answer: EventAnswer | undefined;
  readonly gone: boolean;
  /** Set once the details, or a newer version of them, did not load. */
  readonly problem: string | undefined;
  readonly reload: () => void;
}

/** The event as it is now. What the page already knew of it shows at once; the rest follows. */
function useEvent(event: ShownEvent): OpenedEvent {
  const { draft, eventId, originalDate } = event;
  const { api, changes } = useCalendar();
  const load = useCallback(
    async (_key: string, signal: AbortSignal) => {
      if (draft) {
        return undefined;
      }
      try {
        const answer = await api.event(eventId, originalDate, signal);
        // Without this date, the server answers with the nearest one.
        return answer.originalDate === originalDate ? answer : "gone";
      } catch (error) {
        if (isGone(error)) {
          return "gone";
        }
        throw error;
      }
    },
    [api, draft, eventId, originalDate],
  );
  const { answer, failed, reload } = useLoaded(`${eventId}/${originalDate}`, load, changes);
  if (answer === undefined || answer === "gone") {
    const problem = failed && answer === undefined ? "The details didn't load." : undefined;
    return { answer: undefined, event, gone: answer === "gone", problem, reload };
  }
  const { cancelled, fields } = answer;
  return {
    answer,
    event: { ...event, ...fields, cancelled },
    gone: false,
    problem: failed ? "This may be out of date." : undefined,
    reload,
  };
}

/** What someone can do to the event that is open. Closing goes first, so that the focus has a place to
 * come back to once it is done. */
function Tools(props: OpenedEvent & { readonly onLeave: () => void }): ReactElement | undefined {
  const { answer, event, gone, onLeave } = props;
  const { act, can, deleteDraft } = useCalendar();
  if (!can.write || gone) {
    return undefined;
  }
  const { version } = event;
  const items: MenuItem[] =
    version !== undefined
      ? [
          {
            label: "Delete draft",
            onSelect: () => {
              onLeave();
              deleteDraft(event.eventId, version);
            },
          },
        ]
      : can.publish
        ? actionsFor(answer ?? event, (action) => {
            if (answer !== undefined) {
              onLeave();
              act(action, answer);
            }
          })
        : [];
  return (
    <>
      <EditLink date={event.originalDate} id={event.eventId} />
      <Menu disabled={!event.draft && answer === undefined} items={items} size="sm" />
    </>
  );
}

function Line({ children, icon }: { readonly children: ReactNode; readonly icon: ReactNode }) {
  return (
    <p className="calendar-card__line">
      {icon}
      <span>{children}</span>
    </p>
  );
}

/** What an event says, a line for each thing there is to say. */
export function EventLines(props: {
  readonly event: Omit<EventFields, "details"> & { readonly details: string | undefined };
  readonly today: IsoDate;
}): ReactElement {
  const { event, today } = props;
  const repeats = repeatInWords(event.rule, today);
  return (
    <>
      <Line icon={<Clock aria-hidden="true" size={16} />}>{whenInFull(event, today)}</Line>
      {repeats === "" ? undefined : (
        <Line icon={<Repeat aria-hidden="true" size={16} />}>{repeats}</Line>
      )}
      {event.place === "" ? undefined : (
        <Line icon={<MapPin aria-hidden="true" size={16} />}>{event.place}</Line>
      )}
      {event.visibility === "public" ? (
        <Line icon={<Globe aria-hidden="true" size={16} />}>Public</Line>
      ) : (
        <Line icon={<Lock aria-hidden="true" size={16} />}>Internal</Line>
      )}
      {event.details === undefined || event.details === "" ? undefined : (
        <p className="calendar-card__details">{event.details}</p>
      )}
    </>
  );
}

export function EventTitle(event: Pick<ShownEvent, "cancelled" | "draft" | "name">): ReactElement {
  return (
    <>
      <span>{nameOf(event)}</span>
      {event.cancelled ? <Badge>Cancelled</Badge> : undefined}
      {event.draft ? <Badge>Draft</Badge> : undefined}
    </>
  );
}

/** An event's details in front of the page: on a phone, and from a list. */
export function EventDialog(props: CardProps & { readonly onClose: () => void }): ReactElement {
  const { onClose } = props;
  const opened = useEvent(props.event);
  return (
    <Dialog
      className="calendar-dialog"
      onDismiss={onClose}
      open
      title={
        <span className="calendar-card__title">
          <EventTitle {...opened.event} />
        </span>
      }
    >
      <div className="calendar-card__tools calendar-dialog__tools">
        <Tools {...opened} onLeave={onClose} />
        <CloseButton onClick={onClose} />
      </div>
      <Body {...opened} today={props.today} />
    </Dialog>
  );
}

function CloseButton({ onClick }: { readonly onClick: () => void }): ReactElement {
  return (
    <IconButton label="Close" onClick={onClick} size="sm" variant="quiet">
      <X aria-hidden="true" size={16} />
    </IconButton>
  );
}

function Body(props: OpenedEvent & { readonly today: IsoDate }): ReactElement {
  const { event, gone, problem, reload, today } = props;
  return (
    <div className="calendar-card__body">
      {gone ? (
        <p className="calendar-card__details">This is no longer on the calendar.</p>
      ) : (
        <EventLines event={event} today={today} />
      )}
      {problem === undefined ? undefined : <RetryNotice onRetry={reload}>{problem}</RetryNotice>}
    </div>
  );
}

/**
 * An event's details beside the event in the month. It covers no more than itself: Escape, a press
 * anywhere else, or moving on with Tab closes it.
 */
export function EventPopover(
  props: CardProps & {
    readonly anchor: RefObject<HTMLElement | null>;
    readonly onClose: () => void;
  },
): ReactElement {
  const { anchor, onClose } = props;
  const opened = useEvent(props.event);
  const titleId = useId();
  const card = useRef<HTMLDivElement>(null);

  // Placed before it is painted, and again when the details arrive and make it taller.
  useLayoutEffect(() => {
    const element = card.current;
    const frame = element?.offsetParent;
    if (element === null || !(frame instanceof HTMLElement)) {
      return;
    }
    const place = () => {
      const beside = anchor.current?.getBoundingClientRect();
      if (beside !== undefined) {
        const { left, top } = placeCard(
          beside,
          element.getBoundingClientRect(),
          frame.getBoundingClientRect(),
          document.documentElement.clientHeight,
        );
        element.style.left = `${left}px`;
        element.style.top = `${top}px`;
      }
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [anchor]);

  useEffect(() => card.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    const onPointerDown = (press: PointerEvent) => {
      const path = press.composedPath();
      if (![card.current, anchor.current].some((inside) => inside && path.includes(inside))) {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [anchor, onClose]);

  const closeAndReturn = () => {
    onClose();
    anchor.current?.focus();
  };

  return (
    <div
      aria-labelledby={titleId}
      className="calendar-card"
      onBlur={({ currentTarget, relatedTarget }) => {
        const isInside =
          relatedTarget === null ||
          relatedTarget === anchor.current ||
          currentTarget.contains(relatedTarget);
        if (!isInside) {
          onClose();
        }
      }}
      onKeyDown={(press: KeyboardEvent) => {
        if (press.key === "Escape") {
          press.stopPropagation();
          closeAndReturn();
        }
      }}
      ref={card}
      role="dialog"
      tabIndex={-1}
    >
      <header className="calendar-card__top">
        <h2 className="calendar-card__title" id={titleId}>
          <EventTitle {...opened.event} />
        </h2>
        <div className="calendar-card__tools">
          <Tools {...opened} onLeave={closeAndReturn} />
          <CloseButton onClick={closeAndReturn} />
        </div>
      </header>
      <Body
        {...opened}
        reload={() => {
          // The button leaves with the notice, and the keyboard would be left outside the card.
          card.current?.focus();
          opened.reload();
        }}
        today={props.today}
      />
    </div>
  );
}
