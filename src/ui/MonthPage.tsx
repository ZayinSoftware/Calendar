import { Button, ErrorState, IconButton, Skeleton, SkeletonGroup } from "@ekklesia/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactElement, useCallback, useId } from "react";
import type { DraftSummary } from "../shared/api.js";
import { addMonths, isMonth, type Month, monthOf, rangeOf } from "../shared/month.js";
import { useCalendar } from "./calendar-context.js";
import { DayPicker } from "./DayPicker.js";
import { MonthGrid } from "./MonthGrid.js";
import { draftEvents, publishedEvent } from "./month-layout.js";
import { NewEventButton } from "./parts.js";
import { RetryNotice } from "./RetryNotice.js";
import { TimeZoneNotice } from "./TimeZoneNotice.js";
import { useLoaded } from "./use-loaded.js";
import { monthTitle } from "./words.js";

/** The key for the month it is now at the church, which only the server knows. */
const NOW = "";
const NO_DRAFTS: readonly DraftSummary[] = [];

export function MonthPage(props: {
  readonly isNarrow: boolean;
  /** The month someone went to. Undefined for the one it is now. */
  readonly month: Month | undefined;
  readonly onMonth: (month: Month | undefined) => void;
}): ReactElement {
  const { isNarrow, onMonth } = props;
  const { api, can, changes } = useCalendar();
  const headingId = useId();

  const load = useCallback(
    async (key: string, signal: AbortSignal) => {
      const [{ church, occurrences }, { drafts }] = await Promise.all([
        api.occurrences(key === NOW ? undefined : rangeOf(key), signal),
        can.write ? api.drafts(signal) : { drafts: NO_DRAFTS },
      ]);
      return { church, drafts, published: occurrences.map(publishedEvent) };
    },
    [api, can.write],
  );
  const { answer, failed, latest, reload } = useLoaded(props.month ?? NOW, load, changes);

  const retry = (
    <ErrorState
      action={<Button onClick={reload}>Try again</Button>}
      title="The calendar didn't load"
    />
  );
  if (latest === undefined) {
    return failed ? (
      retry
    ) : (
      <SkeletonGroup label="Loading the calendar">
        <Skeleton height="2.5rem" shape="block" width="16rem" />
        <Skeleton height="30rem" shape="block" />
      </SkeletonGroup>
    );
  }

  const { today } = latest.church;
  const month = props.month ?? monthOf(today);
  const goTo = (next: Month) => onMonth(next === monthOf(today) ? undefined : next);
  const { from, to } = rangeOf(month);
  // Until its own answer arrives, a month shows what is known of the weeks it shares with the last one.
  const { drafts, published } = answer ?? latest;
  const shown = {
    events: [...published, ...draftEvents(drafts, from, to)],
    labelledBy: headingId,
    loading: answer === undefined,
    month,
    today,
  };
  const step = (count: number, label: string, icon: ReactElement) => (
    <IconButton
      disabled={!isMonth(addMonths(month, count))}
      label={label}
      onClick={() => goTo(addMonths(month, count))}
      variant="quiet"
    >
      {icon}
    </IconButton>
  );

  return (
    <>
      <header className="calendar-head">
        <div className="calendar-head__month">
          <h1 aria-live="polite" id={headingId}>
            {monthTitle(month)}
          </h1>
          <span className="calendar-head__steps">
            {step(-1, "Previous month", <ChevronLeft aria-hidden="true" size={20} />)}
            {step(1, "Next month", <ChevronRight aria-hidden="true" size={20} />)}
          </span>
        </div>
        <div className="calendar-head__actions">
          <Button onClick={() => onMonth(undefined)} size={isNarrow ? "sm" : "md"}>
            Today
          </Button>
          {isNarrow ? undefined : (
            // In another month, from its first day: from today it would not be seen.
            <NewEventButton date={month === monthOf(today) ? today : `${month}-01`} />
          )}
        </div>
      </header>
      <TimeZoneNotice church={latest.church} />
      {failed && answer !== undefined ? <RetryNotice onRetry={reload} /> : undefined}
      {failed && answer === undefined ? (
        retry
      ) : isNarrow ? (
        <DayPicker {...shown} onMonth={goTo} />
      ) : (
        <MonthGrid {...shown} key={month} />
      )}
    </>
  );
}
