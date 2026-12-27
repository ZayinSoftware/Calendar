import {
  Badge,
  Button,
  ConfirmationDialog,
  EmptyState,
  Field,
  InlineNotice,
  Panel,
  TextInput,
} from "@ekklesia/ui";
import { Check, Globe, Lock } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DraftAnswer } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import {
  type EventFields,
  originalDatesFrom,
  scheduleOf,
  TEXT_LIMITS,
  type Visibility,
} from "../shared/event.js";
import { useCalendar } from "./calendar-context.js";
import { actionsFor } from "./EventActions.js";
import { EventLines } from "./EventCard.js";
import { Menu, type MenuItem } from "./Menu.js";
import { nameOf } from "./marks.js";
import { BackLink, type Place } from "./parts.js";
import { RepeatFields } from "./RepeatFields.js";
import { ScopeDialog } from "./ScopeDialog.js";
import { TimeFields } from "./TimeFields.js";
import { CHANGED, usePublishing } from "./use-publishing.js";
import { dayAndMonth, shortDate } from "./words.js";
import {
  type CopyState,
  fieldsOf,
  isDateGone,
  problemsIn,
  repeatOf,
  type WorkingCopy,
} from "./working-copy.js";

const NEXT_DATES = 5;

/** The first dates an event would have, or none when it has only one. */
function nextDates(fields: EventFields, event: DraftAnswer["event"]): IsoDate[] {
  const repeat = repeatOf(fields, event);
  const dates: IsoDate[] = [];
  if (fields.rule !== null && repeat !== undefined) {
    const { from, last } = repeat;
    for (const date of originalDatesFrom(scheduleOf({ ...fields, date: from }, last), from)) {
      // Moved on its own, the first one is not where the repeat has it.
      dates.push(date === from ? fields.date : date);
      if (dates.length === NEXT_DATES) {
        break;
      }
    }
  }
  return dates.sort();
}

/** One event to write in: a new one, or changes to one that is published. */
export function Editor(props: {
  /** Where someone came from, and goes back to. */
  readonly back: Place;
  readonly copy: WorkingCopy;
  readonly isNarrow: boolean;
  /** Throws the draft away, or only this version of it. */
  readonly onDiscard: (version?: string | null) => Promise<void>;
  readonly onPublished: () => void;
  /** The date someone asked for. A draft that was already begun may be about another one. */
  readonly requested: IsoDate | undefined;
  readonly today: IsoDate;
}): ReactElement {
  const { copy, isNarrow, today } = props;
  const { act, can } = useCalendar();
  const state = useSyncExternalStore(copy.subscribe, copy.state, copy.state);
  const { fields, latest } = state;
  const event = latest?.event ?? null;
  const problems = problemsIn(fields, event);
  const heading = useId();
  const page = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const publishing = usePublishing(copy, today, props.onPublished);
  // Someone has to choose first.
  const isWaiting = state.newer !== null || isDateGone(state);
  /** The version of the draft that someone is asked about, or null when none is stored. */
  const [discarding, setDiscarding] = useState<{ readonly version: string | null }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for an event with nothing in it yet.
  useEffect(() => {
    if (latest === null) {
      name.current?.focus();
    }
  }, []);

  const hasDraft = latest === null || latest.draft !== null || state.saving !== "saved";
  const isNew = event === null;
  const needsName = publishing.needsName && fields.name.trim() === "";
  const askForName = () => {
    publishing.askForName();
    name.current?.focus();
  };
  const onPublish = async () => {
    if (fields.name.trim() === "") {
      askForName();
    } else if (state.saving === "blocked") {
      page.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    } else {
      await publishing.start();
    }
  };

  const askToDiscard = async () => {
    await copy.flush();
    const { latest: stored, newer } = copy.state();
    if (newer === null) {
      // What could not be stored yet may be while the question is open. Then it has to be asked again.
      setDiscarding({ version: stored?.draft?.version ?? null });
    }
  };

  const items: MenuItem[] = [
    ...(event !== null && can.publish
      ? actionsFor(event, (action) => {
          // The event moves on under the draft, so what was typed is stored first.
          void copy.flush().then(() => act(action, copy.state().latest?.event ?? event));
        })
      : []),
    ...(!isNew && hasDraft
      ? [{ label: "Discard changes", onSelect: () => void askToDiscard() }]
      : []),
    ...(isNew && latest !== null
      ? [{ label: "Delete draft", onSelect: () => void props.onDiscard() }]
      : []),
  ];

  const mainAction = !hasDraft ? undefined : can.publish ? (
    <Button
      disabled={publishing.isBusy || isWaiting}
      onClick={() => void onPublish()}
      variant="primary"
    >
      Publish
    </Button>
  ) : state.ready ? (
    <Button onClick={() => copy.setReady(false)}>Not ready yet</Button>
  ) : (
    <Button
      disabled={isWaiting}
      onClick={() => {
        if (fields.name.trim() === "") {
          askForName();
        } else {
          copy.setReady(true);
        }
      }}
      variant="primary"
    >
      Ready to publish
    </Button>
  );

  if (state.gone) {
    return (
      <>
        <BackLink place={props.back} />
        <EmptyState title="Someone else has deleted this draft" />
      </>
    );
  }

  const dates = nextDates(fields, event);
  return (
    <div className="calendar-editor" ref={page}>
      <h1 className="ek-visually-hidden" id={heading}>
        {isNew && fields.name.trim() === "" ? "New event" : nameOf(fields)}
      </h1>
      <div className="calendar-editor__bar">
        <BackLink place={props.back} />
        <div className="calendar-editor__state">
          <SavedState state={state} />
          {event?.cancelled ? <Badge>Cancelled</Badge> : undefined}
          {hasDraft ? (
            state.ready ? (
              <Badge tone="info">Ready to publish</Badge>
            ) : (
              <Badge>{isNew ? "Draft" : "Unpublished"}</Badge>
            )
          ) : undefined}
          <span className="calendar-editor__top">{mainAction}</span>
          <Menu disabled={publishing.isBusy || state.newer !== null} items={items} />
        </div>
      </div>

      <Notices
        copy={copy}
        problem={publishing.question === undefined ? publishing.problem : undefined}
        requested={props.requested}
        state={state}
        today={today}
      />

      {/* Typed while the event is being published, it would be neither published nor kept. */}
      <div className="calendar-editor__form" inert={state.isPublishing}>
        <div className="calendar-editor__name">
          <input
            aria-describedby={needsName ? `${heading}-name` : undefined}
            aria-invalid={needsName || undefined}
            aria-label="Event name"
            autoComplete="off"
            className="calendar-name ek-focusable"
            maxLength={TEXT_LIMITS.name}
            onChange={({ currentTarget }) => copy.edit({ name: currentTarget.value })}
            placeholder="Event name"
            ref={name}
            value={fields.name}
          />
          {needsName ? (
            <p className="ek-field__error" id={`${heading}-name`} role="alert">
              Give the event a name first.
            </p>
          ) : undefined}
        </div>

        <div
          className={
            dates.length > 0 && !isNarrow
              ? "calendar-editor__when calendar-editor__when--next"
              : "calendar-editor__when"
          }
        >
          <Panel>
            <TimeFields
              date={fields.date}
              isTooLong={problems.days}
              onDate={(date) => copy.moveTo(date)}
              onTime={(time) => copy.edit({ time })}
              time={fields.time}
            />
            <RepeatFields
              canStay={(rule) => repeatOf({ ...fields, rule }, event) !== undefined}
              date={fields.date}
              isEndWrong={problems.until}
              onChange={(rule, date) => copy.edit({ date, rule })}
              rule={fields.rule}
              today={today}
            />
            {dates.length > 1 && isNarrow ? (
              <p className="calendar-row__note">
                Next:{" "}
                {dates
                  .slice(1, 4)
                  .map((date) => dayAndMonth(date, today))
                  .join(", ")}
              </p>
            ) : undefined}
          </Panel>
          {dates.length > 0 && !isNarrow ? (
            <Panel title="Next dates">
              <ul className="calendar-next">
                {dates.map((date) => (
                  <li key={date}>{shortDate(date, today)}</li>
                ))}
              </ul>
            </Panel>
          ) : undefined}
        </div>

        <Panel>
          <div className="calendar-editor__two">
            <Field label="Where">
              {(control) => (
                <TextInput
                  {...control}
                  maxLength={TEXT_LIMITS.place}
                  onChange={({ currentTarget }) => copy.edit({ place: currentTarget.value })}
                  value={fields.place}
                />
              )}
            </Field>
            <VisibilityField
              onChange={(visibility) => copy.edit({ visibility })}
              value={fields.visibility}
            />
          </div>
          <Field label="Details">
            {(control) => (
              <textarea
                {...control}
                className="ek-control ek-focusable calendar-details"
                maxLength={TEXT_LIMITS.details}
                onChange={({ currentTarget }) => copy.edit({ details: currentTarget.value })}
                rows={4}
                value={fields.details}
              />
            )}
          </Field>
        </Panel>
      </div>

      {mainAction === undefined ? undefined : (
        <div className="calendar-editor__bottom">{mainAction}</div>
      )}

      {publishing.question?.kind === "scope" ? (
        <ScopeDialog
          busy={publishing.isBusy}
          confirmLabel="Publish"
          date={event?.fields.date ?? fields.date}
          onCancel={publishing.stop}
          onConfirm={(scope) => void publishing.publish(scope)}
          problem={publishing.problem}
          scopes={publishing.question.scopes}
          title="Publish this change to"
          today={today}
        />
      ) : undefined}
      <LostDates publishing={publishing} today={today} />
      <ConfirmationDialog
        confirmLabel="Discard changes"
        description="The event stays as it is published."
        onCancel={() => setDiscarding(undefined)}
        onConfirm={() => {
          setDiscarding(undefined);
          void props.onDiscard(discarding?.version);
        }}
        open={discarding !== undefined}
        title="Discard these changes?"
        tone="destructive"
      />
    </div>
  );
}

/** Whether what was typed is stored. A new event nobody has typed in has nothing to store. */
function SavedState({ state }: { readonly state: CopyState }): ReactElement {
  const { isPublishing, latest, saving } = state;
  const isFailed = saving === "failed" || saving === "blocked";
  return (
    <span
      className={isFailed ? "calendar-saved calendar-saved--failed" : "calendar-saved"}
      role="status"
    >
      {isFailed
        ? "Not saved"
        : isPublishing
          ? "Publishing…"
          : saving === "saving"
            ? "Saving…"
            : latest !== null && latest.draft !== null
              ? "Saved"
              : ""}
    </span>
  );
}

function Notices(props: {
  readonly copy: WorkingCopy;
  readonly problem: string | undefined;
  readonly requested: IsoDate | undefined;
  readonly state: CopyState;
  readonly today: IsoDate;
}): ReactNode {
  const { copy, requested, state, today } = props;
  const { latest, newer } = state;
  const [hasChosenDate, setHasChosenDate] = useState(false);
  if (newer !== null) {
    const theirs = fieldsOf(newer);
    return (
      <InlineNotice
        title="Someone else has changed this too. This is their version:"
        tone="warning"
      >
        <div className="calendar-theirs">
          <strong>{nameOf(theirs)}</strong>
          <EventLines event={theirs} today={today} />
        </div>
        <span className="calendar-choices">
          <Button onClick={() => copy.resolve("theirs")} size="sm">
            Use theirs
          </Button>
          <Button onClick={() => copy.resolve("mine")} size="sm">
            Keep mine
          </Button>
        </span>
      </InlineNotice>
    );
  }
  if (state.saving === "failed") {
    return (
      <InlineNotice tone="danger">
        This can't be saved right now. Keep this page open, and it will be as soon as it can.
      </InlineNotice>
    );
  }
  const draft = latest?.draft ?? null;
  const event = latest?.event ?? null;
  if (isDateGone(state) && state.date !== null && event !== null) {
    return (
      <InlineNotice tone="warning">
        These changes were for {shortDate(state.date, today)}, which isn't on the calendar any more.
        <span className="calendar-choices">
          <Button
            onClick={() => {
              setHasChosenDate(true);
              copy.takeShownDate();
            }}
            size="sm"
          >
            Use them for {shortDate(event.fields.date, today)}
          </Button>
        </span>
      </InlineNotice>
    );
  }
  return (
    <>
      {props.problem === undefined ? undefined : (
        <InlineNotice tone="danger">{props.problem}</InlineNotice>
      )}
      {draft !== null &&
      event !== null &&
      draft.fromRevision !== event.revision &&
      props.problem !== CHANGED ? (
        <InlineNotice tone="warning">
          The event has changed since these changes were made. Look them over before you publish.
        </InlineNotice>
      ) : undefined}
      {draft !== null &&
      event !== null &&
      requested !== undefined &&
      requested !== event.originalDate &&
      !hasChosenDate ? (
        <InlineNotice>
          This is a draft someone began for {shortDate(event.fields.date, today)}.
        </InlineNotice>
      ) : undefined}
    </>
  );
}

const AUDIENCES = [
  { Icon: Globe, label: "Public", value: "public" },
  { Icon: Lock, label: "Internal", value: "internal" },
] as const;

function VisibilityField(props: {
  readonly onChange: (visibility: Visibility) => void;
  readonly value: Visibility;
}): ReactElement {
  const name = useId();
  return (
    <fieldset className="calendar-audience">
      <legend className="ek-field__label">Who can see it</legend>
      <div className="calendar-audience__choices">
        {AUDIENCES.map(({ Icon, label, value }) => (
          <label className="calendar-pill" key={value}>
            <input
              checked={props.value === value}
              className="ek-visually-hidden"
              name={name}
              onChange={() => props.onChange(value)}
              type="radio"
              value={value}
            />
            {props.value === value ? (
              <Check aria-hidden="true" size={16} />
            ) : (
              <Icon aria-hidden="true" size={16} />
            )}
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const MOST_LOST_SHOWN = 6;

/** Says which dates lose what was changed on them alone, before it happens. */
function LostDates(props: {
  readonly publishing: ReturnType<typeof usePublishing>;
  readonly today: IsoDate;
}): ReactElement | undefined {
  const { isBusy, publish, question, stop } = props.publishing;
  if (question?.kind !== "lost") {
    return undefined;
  }
  const { dates, scope } = question;
  const more = dates.length - MOST_LOST_SHOWN;
  return (
    <ConfirmationDialog
      busy={isBusy}
      confirmLabel="Publish anyway"
      description="These were changed on their own, and don't fit the new dates:"
      onCancel={stop}
      onConfirm={() => void publish(scope, true)}
      open
      title="Some dates will lose their changes"
    >
      <ul className="calendar-next">
        {dates.slice(0, MOST_LOST_SHOWN).map((date) => (
          <li key={date}>{shortDate(date, props.today)}</li>
        ))}
        {more > 0 ? <li>and {more} more</li> : undefined}
      </ul>
    </ConfirmationDialog>
  );
}
