import { useState } from "react";
import type { Scope } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import { currentOf, isGone, RequestError } from "./api.js";
import { shortDate } from "./words.js";
import { isDateGone, type Reviewed, type WorkingCopy } from "./working-copy.js";

/** What has to be answered before a draft can be published. The answer is only for what was on screen
 * when it was asked. */
type Question = { readonly reviewed: Reviewed } & (
  | { readonly kind: "scope"; readonly scopes: readonly Scope[] }
  | { readonly kind: "lost"; readonly scope: Scope; readonly dates: readonly IsoDate[] }
);

export interface Publishing {
  readonly isBusy: boolean;
  readonly needsName: boolean;
  readonly problem: string | undefined;
  readonly question: Question | undefined;
  readonly askForName: () => void;
  /** Publishes what has a name, or asks what else has to be known first. */
  readonly start: () => Promise<void>;
  /** Answers the question. */
  readonly publish: (scope: Scope, loseDates?: boolean) => Promise<void>;
  readonly stop: () => void;
}

const FAILED = "That didn't work. Try again.";
export const CHANGED = "Someone else has just changed this. Look it over first.";

const isSame = (a: Reviewed | undefined, b: Reviewed | undefined): boolean =>
  a?.version === b?.version && a?.revision === b?.revision;

/** Publishes exactly what is on screen: everything is saved first, and a change by someone else stops
 * it. */
export function usePublishing(
  copy: WorkingCopy,
  today: IsoDate,
  onPublished: () => void,
): Publishing {
  const [isBusy, setIsBusy] = useState(false);
  const [needsName, setNeedsName] = useState(false);
  /** Holds only for what it was said about. */
  const [problem, setProblem] = useState<{
    readonly about: Reviewed | undefined;
    readonly text: string;
  }>();
  const [question, setQuestion] = useState<Question>();

  const say = (text: string) => setProblem({ about: copy.reviewed, text });

  const stop = () => {
    setQuestion(undefined);
    setProblem(undefined);
  };

  const publish = async (reviewed: Reviewed, scope: Scope, loseDates: boolean) => {
    setIsBusy(true);
    setProblem(undefined);
    try {
      if (await copy.publish(reviewed, { loseDates, scope })) {
        onPublished();
      } else {
        // The page says already what is not stored, and why.
        setQuestion(undefined);
      }
    } catch (error) {
      const failure = error instanceof RequestError ? error.failure : {};
      const current = currentOf(error);
      if (current !== undefined) {
        setQuestion(undefined);
        copy.adopt(current);
        say(CHANGED);
      } else if (isGone(error)) {
        // The page says so once it has looked for the draft itself.
        setQuestion(undefined);
        await copy.refresh();
      } else if (failure.code === "CALENDAR_DATES_LOST") {
        setQuestion({ dates: failure.dates ?? [], kind: "lost", reviewed, scope });
      } else {
        // Said in the dialog that asked which dates, or on the page.
        setQuestion((asked) => (asked?.kind === "lost" ? undefined : asked));
        say(
          failure.code === "CALENDAR_DATE_TOO_EARLY" && failure.date !== undefined
            ? `Choose a date after ${shortDate(failure.date, today)}, the last one before this change.`
            : FAILED,
        );
      }
    } finally {
      setIsBusy(false);
    }
  };

  const start = async () => {
    stop();
    const before = copy.state().latest?.event?.revision;
    setIsBusy(true);
    const isSaved = await copy.flush();
    setIsBusy(false);
    const { latest } = copy.state();
    const { reviewed } = copy;
    // The page asks for another date first when the event has lost this one.
    if (!isSaved || latest?.draft == null || reviewed === undefined || isDateGone(copy.state())) {
      return;
    }
    const { draft, event } = latest;
    if (event?.revision !== before) {
      // The save brought along what someone else did to the event.
      say(CHANGED);
      return;
    }
    if (event?.manyDates !== true) {
      await publish(reviewed, "all", false);
      return;
    }
    // A repeat belongs to more than one date.
    const scopes = ["this", "following", "all"] as const;
    setQuestion({
      kind: "scope",
      reviewed,
      scopes: draft.changes.rule === undefined ? scopes : scopes.slice(1),
    });
  };

  return {
    askForName: () => setNeedsName(true),
    isBusy,
    needsName,
    problem: isSame(problem?.about, copy.reviewed) ? problem?.text : undefined,
    publish: async (scope, loseDates = false) => {
      if (question !== undefined) {
        await publish(question.reviewed, scope, loseDates);
      }
    },
    question,
    start,
    stop,
  };
}
