import { Button, ErrorState, Skeleton, SkeletonGroup } from "@ekklesia/ui";
import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import type { Church } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import { isGone } from "./api.js";
import { useCalendar } from "./calendar-context.js";
import { Editor } from "./Editor.js";
import { EventLines, EventTitle } from "./EventCard.js";
import { BackLink, type Place } from "./parts.js";
import { RetryNotice } from "./RetryNotice.js";
import { useLoaded } from "./use-loaded.js";
import { newFields, WorkingCopy } from "./working-copy.js";

export interface OpenEventProps {
  readonly back: Place;
  readonly church: Church;
  /** The date in the address. */
  readonly date: IsoDate | undefined;
  readonly id: string;
  readonly isNarrow: boolean;
  readonly isNew: boolean;
  readonly onClosed: (copy: WorkingCopy) => void;
  readonly onDiscard: (copy: WorkingCopy, version?: string | null) => Promise<void>;
  readonly onOpened: (copy: WorkingCopy) => void;
  readonly onPublished: (copy: WorkingCopy) => void;
  /** The work already in hand: a new event, or one that is not all stored yet. */
  readonly inHand: WorkingCopy | undefined;
}

/** One event at its own address: its editor for whoever may write, or else what it says. */
export function OpenEvent(props: OpenEventProps): ReactElement {
  return useCalendar().can.write ? <WritingEvent {...props} /> : <ReadingEvent {...props} />;
}

const Loading = () => (
  <SkeletonGroup label="Loading the event">
    <Skeleton height="2.5rem" shape="block" width="16rem" />
    <Skeleton height="20rem" shape="block" />
  </SkeletonGroup>
);

function NotShown(props: {
  readonly back: Place;
  readonly gone: boolean;
  readonly onRetry: () => void;
}): ReactElement {
  return (
    <>
      <BackLink place={props.back} />
      {props.gone ? (
        <ErrorState title="This event isn't here any more" />
      ) : (
        <ErrorState
          action={<Button onClick={props.onRetry}>Try again</Button>}
          title="The event didn't load"
        />
      )}
    </>
  );
}

function WritingEvent(props: OpenEventProps): ReactElement {
  const { church, date, id, isNew, onClosed, onOpened } = props;
  const { api } = useCalendar();
  const [copy, setCopy] = useState(props.inHand);
  const [failure, setFailure] = useState<"failed" | "gone">();

  const load = useCallback(async () => {
    const open = (opened: WorkingCopy) => {
      onOpened(opened);
      setCopy(opened);
    };
    setFailure(undefined);
    try {
      open(new WorkingCopy(api, id, await api.draft(id, date)));
    } catch (error) {
      if (!isGone(error)) {
        setFailure("failed");
      } else if (isNew) {
        // Nothing was typed at this address yet.
        open(new WorkingCopy(api, id, newFields(date ?? church.today)));
      } else {
        setFailure("gone");
      }
    }
  }, [api, church.today, date, id, isNew, onOpened]);

  const isOpened = useRef(false);
  useEffect(() => {
    if (!isOpened.current) {
      isOpened.current = true;
      void (copy === undefined ? load() : copy.refresh());
    }
  }, [copy, load]);

  // Leaving stores what was typed.
  useEffect(() => (copy === undefined ? undefined : () => onClosed(copy)), [copy, onClosed]);

  if (copy === undefined) {
    return failure === undefined ? (
      <Loading />
    ) : (
      <NotShown back={props.back} gone={failure === "gone"} onRetry={() => void load()} />
    );
  }
  return (
    <Editor
      back={props.back}
      copy={copy}
      isNarrow={props.isNarrow}
      onDiscard={(version) => props.onDiscard(copy, version)}
      onPublished={() => props.onPublished(copy)}
      requested={date}
      today={church.today}
    />
  );
}

function ReadingEvent({ back, church, date, id }: OpenEventProps): ReactElement {
  const { api, changes } = useCalendar();
  const load = useCallback(
    async (_key: string, signal: AbortSignal) => {
      try {
        return await api.event(id, date, signal);
      } catch (error) {
        if (isGone(error)) {
          return "gone";
        }
        throw error;
      }
    },
    [api, date, id],
  );
  const { answer, failed, reload } = useLoaded(id, load, changes);
  if (answer === undefined || answer === "gone") {
    return answer === undefined && !failed ? (
      <Loading />
    ) : (
      <NotShown back={back} gone={!failed} onRetry={reload} />
    );
  }
  const { cancelled, fields } = answer;
  return (
    <>
      <BackLink place={back} />
      {failed ? <RetryNotice onRetry={reload} /> : undefined}
      <article className="calendar-reading">
        <h1 className="calendar-card__title">
          <EventTitle cancelled={cancelled} draft={false} name={fields.name} />
        </h1>
        <EventLines event={fields} today={church.today} />
      </article>
    </>
  );
}
