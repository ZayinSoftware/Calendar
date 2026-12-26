import type { ModuleUiHostContext } from "@ekklesia/module-ui-sdk";
import { Button, EmptyState, ErrorState, InlineNotice } from "@ekklesia/ui";
import {
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { EventAnswer } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import { type Month, monthOf } from "../shared/month.js";
import { createApi, newId } from "./api.js";
import { type Calendar, CalendarContext, type EventAction } from "./calendar-context.js";
import { ACTIONS, ActionDialog, type AskedAction, perform, problemWith } from "./EventActions.js";
import { EventsPage } from "./EventsPage.js";
import {
  createLocalNavigation,
  EVENTS_PATH,
  eventPath,
  MONTH_PATH,
  newEventPath,
  screenAt,
} from "./location.js";
import { MonthPage } from "./MonthPage.js";
import { nameOf } from "./marks.js";
import { OpenEvent } from "./OpenEvent.js";
import { recallMonth, rememberMonth } from "./remembered-month.js";
import { type Notice, Toaster } from "./Toaster.js";
import { useKeptFocus } from "./use-kept-focus.js";
import { useLoaded } from "./use-loaded.js";
import { monthTitle } from "./words.js";
import { newFields, WorkingCopy } from "./working-copy.js";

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

/**
 * The events being written. They outlive the editors they were typed in, until everything is stored:
 * leaving an editor while the server cannot be reached must not lose what was typed.
 */
function useWorkingCopies(onStored: () => void) {
  const [copies] = useState(() => new Map<string, WorkingCopy>());
  const [unsaved, setUnsaved] = useState<readonly WorkingCopy[]>([]);

  const open = useCallback((copy: WorkingCopy) => void copies.set(copy.id, copy), [copies]);

  const close = useCallback(
    async (copy: WorkingCopy) => {
      const wasStored = copy.isSettled;
      const { gone, isDone } = copy.state();
      if (gone || isDone || (await copy.flush())) {
        copies.delete(copy.id);
        if (!wasStored) {
          onStored();
        }
        return;
      }
      open(copy);
      const others = (all: readonly WorkingCopy[]) => all.filter((other) => other !== copy);
      setUnsaved((all) => [...others(all), copy]);
      const stop = copy.subscribe(() => {
        const now = copy.state();
        if (copy.isSettled || now.gone || now.isDone) {
          stop();
          copies.delete(copy.id);
          setUnsaved(others);
          onStored();
        }
      });
    },
    [copies, onStored, open],
  );

  // Someone switching away may not come back, and someone coming back may find news.
  useEffect(() => {
    const onChange = () => {
      for (const copy of copies.values()) {
        void (document.visibilityState === "hidden" ? copy.flush() : copy.refresh());
      }
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [copies]);

  return { close, copies, open, unsaved };
}

function Pages({ context }: { readonly context: ModuleUiHostContext }): ReactElement {
  const navigation = useMemo(
    () => context.navigation ?? createLocalNavigation(),
    [context.navigation],
  );
  const path = useSyncExternalStore(
    useCallback((listener: () => void) => navigation.subscribe(listener), [navigation]),
    () => navigation.location().path,
  );
  const screen = screenAt(path);
  const api = useMemo(() => createApi(context.api), [context.api]);
  const publish = context.permissions.has("calendar.events.publish");
  const write = context.permissions.has("calendar.events.write");

  const page = useRef<HTMLDivElement>(null);
  const isNarrow = useIsNarrow(page);
  useKeptFocus(page);
  const [month, setMonth] = useState<Month | undefined>(recallMonth);
  const goToMonth = useCallback((next: Month | undefined) => {
    rememberMonth(next);
    setMonth(next);
  }, []);
  const [cameFrom, setCameFrom] = useState<"events" | "month">("events");
  if (screen.kind !== "event" && screen.kind !== cameFrom) {
    setCameFrom(screen.kind);
  }

  const [changes, setChanges] = useState(0);
  const onChanged = useCallback(() => setChanges((count) => count + 1), []);
  const { close, copies, open, unsaved } = useWorkingCopies(onChanged);
  const church = useLoaded(
    "church",
    useCallback(() => api.church(), [api]),
  );
  const today = church.answer?.today;

  const [asked, setAsked] = useState<AskedAction>();
  const [notice, setNotice] = useState<Notice>();
  const clearNotice = useCallback(() => setNotice(undefined), []);

  const backPath = cameFrom === "month" ? MONTH_PATH : EVENTS_PATH;
  const goBack = () => navigation.navigate(backPath);

  /** Does something at once, and says so if it did not work. */
  const attempt = async (task: () => Promise<void>) => {
    try {
      await task();
    } catch (error) {
      setNotice({ isProblem: true, title: problemWith(error) });
      onChanged();
    }
  };

  /** Shows that something was done, from whichever page it was done on. */
  const onActed = ({ action, event }: AskedAction, revision: number) => {
    onChanged();
    setNotice({
      title: ACTIONS[action].done,
      ...(action === "delete"
        ? {
            undo: () =>
              void attempt(async () => {
                await api.restore(event.id, revision);
                onChanged();
              }),
          }
        : {}),
    });
    if (screen.kind === "event" && screen.id === event.id) {
      if (action === "delete") {
        copies.get(event.id)?.finish();
        goBack();
      } else {
        void copies.get(event.id)?.refresh();
      }
    }
  };

  const act = (action: EventAction, event: EventAnswer) => {
    const wanted = { action, event };
    clearNotice();
    if (event.manyDates || action === "cancel") {
      setAsked(wanted);
    } else {
      void attempt(async () => onActed(wanted, (await perform(api, wanted, "all")).revision));
    }
  };

  const onDraftDeleted = (id: string) => {
    onChanged();
    setNotice({
      title: "Draft deleted",
      undo: () =>
        void attempt(async () => {
          await api.restoreDraft(id);
          onChanged();
        }),
    });
  };

  const calendar: Calendar = {
    act,
    api,
    can: { publish, write },
    changes,
    deleteDraft: (id) =>
      void attempt(async () => {
        const { draft } = await api.draft(id, undefined);
        if (draft !== null) {
          await api.discardDraft(id, draft.version);
        }
        onDraftDeleted(id);
      }),
    navigation,
    startEvent: (date?: IsoDate) => {
      const id = newId();
      const start = date ?? today;
      if (start !== undefined) {
        open(new WorkingCopy(api, id, newFields(start)));
      }
      clearNotice();
      navigation.navigate(newEventPath(id, date));
    },
  };

  const onDiscard = (copy: WorkingCopy) =>
    attempt(async () => {
      const isNew = copy.state().latest?.event == null;
      await copy.discard();
      if (isNew) {
        onDraftDeleted(copy.id);
      } else {
        onChanged();
        setNotice({ title: "Changes discarded" });
      }
      goBack();
    });

  const onPublished = (copy: WorkingCopy) => {
    onChanged();
    setNotice({ title: "Published" });
    if (cameFrom === "month" && today !== undefined) {
      // To where it can be seen.
      const published = monthOf(copy.state().fields.date);
      goToMonth(published === monthOf(today) ? undefined : published);
    }
    goBack();
  };

  // One left behind that could not be stored, while it is not the one on screen.
  const waiting = unsaved.filter((copy) => screen.kind !== "event" || screen.id !== copy.id);

  return (
    <CalendarContext value={calendar}>
      <div className="ek-root calendar-page" ref={page}>
        {waiting.map((copy) => (
          <InlineNotice key={copy.id} tone="warning">
            <span className="calendar-choices">
              “{nameOf(copy.state().fields)}” isn't saved yet.
              <Button onClick={() => navigation.navigate(eventPath(copy.id))} size="sm">
                Open
              </Button>
            </span>
          </InlineNotice>
        ))}
        {screen.kind === "events" ? (
          <EventsPage />
        ) : screen.kind === "month" ? (
          <MonthPage isNarrow={isNarrow} month={month} onMonth={goToMonth} />
        ) : church.answer !== undefined ? (
          <OpenEvent
            {...screen}
            back={{
              label:
                cameFrom === "month" ? monthTitle(month ?? monthOf(church.answer.today)) : "Events",
              path: backPath,
            }}
            church={church.answer}
            inHand={copies.get(screen.id)}
            isNarrow={isNarrow}
            key={screen.id}
            onClosed={close}
            onDiscard={onDiscard}
            onOpened={open}
            onPublished={onPublished}
          />
        ) : church.failed ? (
          <ErrorState
            action={<Button onClick={church.reload}>Try again</Button>}
            title="The event didn't load"
          />
        ) : undefined}
        {asked === undefined ? undefined : (
          <ActionDialog
            asked={asked}
            onCancel={() => setAsked(undefined)}
            onConfirm={async (scope) => {
              const { revision } = await perform(api, asked, scope);
              setAsked(undefined);
              onActed(asked, revision);
            }}
            today={today ?? asked.event.fields.date}
          />
        )}
        <Toaster notice={notice} onDone={clearNotice} />
      </div>
    </CalendarContext>
  );
}
