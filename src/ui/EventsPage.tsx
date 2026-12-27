import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  SkeletonGroup,
  TextInput,
} from "@ekklesia/ui";
import { Search } from "lucide-react";
import { type ReactElement, type ReactNode, useCallback, useEffect, useId, useState } from "react";
import type { DraftSummary, EventsAnswer } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import type { CalendarApi } from "./api.js";
import { EventDialog } from "./EventCard.js";
import { MarkedName } from "./marks.js";
import { publishedEvent, type ShownEvent } from "./month-layout.js";
import { RetryNotice } from "./RetryNotice.js";
import { TimeZoneNotice } from "./TimeZoneNotice.js";
import { useLoaded } from "./use-loaded.js";
import { repeatInWords, whenItStarts } from "./words.js";

const NO_DRAFTS: readonly DraftSummary[] = [];
const SEARCH_DELAY_MS = 200;

/** The words to search for, once someone pauses typing them. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

/** Drafts are searched here, by what the server searches the others by. */
function draftMatches({ fields }: DraftSummary, search: string): boolean {
  const words = search.toLowerCase();
  return [fields.name, fields.place].some((text) => text.toLowerCase().includes(words));
}

const draftEvent = ({ fields, id }: DraftSummary): ShownEvent => ({
  ...fields,
  cancelled: false,
  draft: true,
  eventId: id,
  originalDate: fields.date,
});

function Section(props: { readonly children: ReactNode; readonly title: string }): ReactElement {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="calendar-section">
      <h2 className="calendar-section__title" id={titleId}>
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

function Row(props: {
  readonly children?: ReactNode;
  readonly event: ShownEvent;
  readonly onOpen: (event: ShownEvent) => void;
  readonly today: IsoDate;
}): ReactElement {
  const { event, today } = props;
  const repeats = repeatInWords(event.rule, today);
  return (
    <li>
      <button
        aria-haspopup="dialog"
        className="calendar-row calendar-row--event ek-focusable"
        onClick={() => props.onOpen(event)}
        type="button"
      >
        <span className="calendar-row__about">
          <MarkedName cancelled={event.cancelled} name={event.name} visibility={event.visibility} />
          {repeats === "" ? undefined : <span className="calendar-row__note">{repeats}</span>}
        </span>
        {props.children}
        <span className="calendar-row__when">{whenItStarts(event, today)}</span>
      </button>
    </li>
  );
}

export function EventsPage(props: {
  readonly api: CalendarApi;
  readonly canWrite: boolean;
}): ReactElement {
  const { api, canWrite } = props;
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState<ShownEvent>();
  const search = useSettled(typed.trim());

  const load = useCallback(
    async (key: string, signal: AbortSignal) => {
      const [{ drafts }, upcoming, past] = await Promise.all([
        canWrite ? api.drafts(signal) : { drafts: NO_DRAFTS },
        api.upcoming(key, signal),
        api.past(key, undefined, signal),
      ]);
      return {
        drafts: drafts.filter((draft) => draftMatches(draft, key)),
        past,
        search: key,
        upcoming,
      };
    },
    [api, canWrite],
  );
  const { answer, failed, latest, reload } = useLoaded(search, load);
  // While someone types, the last results stay, instead of a flash of nothing for each letter. They go
  // on being what they were found with, so their next page is too.
  const shown = answer ?? latest;

  return (
    <div className="calendar-events">
      <PageHeader title="Events" />
      <div className="calendar-search">
        <Search aria-hidden="true" size={16} />
        <TextInput
          aria-label="Search events"
          maxLength={100}
          onChange={({ currentTarget }) => setTyped(currentTarget.value)}
          placeholder="Search"
          type="search"
          value={typed}
        />
      </div>
      {failed && answer === undefined ? (
        <ErrorState
          action={<Button onClick={reload}>Try again</Button>}
          title="The events didn't load"
        />
      ) : shown === undefined ? (
        <SkeletonGroup label="Loading events">
          <Skeleton height="4rem" shape="block" />
          <Skeleton height="4rem" shape="block" />
          <Skeleton height="4rem" shape="block" />
        </SkeletonGroup>
      ) : (
        <>
          <TimeZoneNotice church={shown.upcoming.church} />
          {failed ? <RetryNotice onRetry={reload} /> : undefined}
          <Lists {...shown} api={api} onOpen={setOpen} />
          {open === undefined ? undefined : (
            <EventDialog
              api={api}
              event={open}
              onClose={() => setOpen(undefined)}
              today={shown.upcoming.church.today}
            />
          )}
        </>
      )}
    </div>
  );
}

function Lists(props: {
  readonly api: CalendarApi;
  readonly drafts: readonly DraftSummary[];
  readonly onOpen: (event: ShownEvent) => void;
  readonly past: EventsAnswer;
  readonly search: string;
  readonly upcoming: EventsAnswer;
}): ReactElement {
  const { drafts, onOpen, past, upcoming } = props;
  const { today } = upcoming.church;
  const rows = (events: EventsAnswer["events"]) =>
    events.map((event) => (
      <Row event={publishedEvent(event)} key={event.eventId} onOpen={onOpen} today={today} />
    ));

  if (drafts.length + upcoming.events.length + past.events.length === 0) {
    return <EmptyState title={props.search === "" ? "No events yet" : "No events found"} />;
  }
  return (
    <>
      {drafts.length === 0 ? undefined : (
        <Section title="Drafts">
          <ul className="calendar-list">
            {drafts.map((draft) => (
              <Row event={draftEvent(draft)} key={draft.id} onOpen={onOpen} today={today}>
                {draft.ready ? <Badge tone="info">Ready to publish</Badge> : undefined}
                {draft.published ? <Badge>Unpublished changes</Badge> : undefined}
              </Row>
            ))}
          </ul>
        </Section>
      )}
      {upcoming.events.length === 0 ? undefined : (
        <Section title="Coming up">
          <ul className="calendar-list">{rows(upcoming.events)}</ul>
        </Section>
      )}
      {past.events.length === 0 && past.next === null ? undefined : (
        <Section title="Past">
          <PastPages {...props} rows={rows} />
        </Section>
      )}
    </>
  );
}

/** The pages someone asked for after one first page. */
interface OlderPages {
  readonly after: EventsAnswer;
  readonly pages: readonly EventsAnswer[];
  readonly state?: "failed" | "loading" | undefined;
}

/** Past events a page at a time, starting from the page that came with the others. */
function PastPages(props: {
  readonly api: CalendarApi;
  readonly past: EventsAnswer;
  readonly rows: (events: EventsAnswer["events"]) => ReactNode;
  readonly search: string;
}): ReactElement {
  const { api, past, search } = props;
  const [asked, setAsked] = useState<OlderPages>({ after: past, pages: [] });
  // A newer first page, or one for other words, starts over.
  const older = asked.after === past ? asked : { after: past, pages: [] };
  const pages = [past, ...older.pages];
  const next = pages.at(-1)?.next ?? null;

  const showMore = async () => {
    // What arrives after someone has moved on belongs to a list that is gone.
    const settle = (change: Partial<OlderPages>) =>
      setAsked((now) => (now.after === past ? { ...now, state: undefined, ...change } : now));
    setAsked({ ...older, state: "loading" });
    try {
      const page = await api.past(search, next ?? undefined, new AbortController().signal);
      settle({ pages: [...older.pages, page] });
    } catch {
      settle({ state: "failed" });
    }
  };

  return (
    <>
      <ul className="calendar-list">{props.rows(pages.flatMap(({ events }) => events))}</ul>
      {next === null ? undefined : (
        <Button disabled={older.state === "loading"} onClick={() => void showMore()}>
          {older.state === "failed" ? "Try again" : "Show more"}
        </Button>
      )}
    </>
  );
}
