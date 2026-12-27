import { useState } from "react";
import type { Scope } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import { currentOf, RequestError } from "./api.js";
import { shortDate } from "./words.js";
import { isDateGone, type WorkingCopy } from "./working-copy.js";

/** What has to be answered before a draft can be published. */
type Question =
  | { readonly kind: "scope"; readonly scopes: readonly Scope[] }
  | { readonly kind: "lost"; readonly scope: Scope; readonly dates: readonly IsoDate[] };

export interface Publishing {
  readonly isBusy: boolean;
  readonly needsName: boolean;
  readonly problem: string | undefined;
  readonly question: Question | undefined;
  readonly askForName: () => void;
  /** Publishes what has a name, or asks what else has to be known first. */
  readonly start: () => Promise<void>;
  readonly publish: (scope: Scope, loseDates?: boolean) => Promise<void>;
  readonly stop: () => void;
}

const FAILED = "That didn't work. Try again.";

/** Publishes exactly what is on screen: everything is saved first, and a newer version stops it. */
export function usePublishing(
  copy: WorkingCopy,
  today: IsoDate,
  onPublished: () => void,
): Publishing {
  const [isBusy, setIsBusy] = useState(false);
  const [needsName, setNeedsName] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [question, setQuestion] = useState<Question>();

  const stop = () => {
    setQuestion(undefined);
    setProblem(undefined);
  };

  const publish = async (scope: Scope, loseDates = false) => {
    const { latest } = copy.state();
    if (latest?.draft == null) {
      return;
    }
    const { draft, event } = latest;
    setIsBusy(true);
    setProblem(undefined);
    try {
      await copy.publish({
        date: draft.fromDate,
        loseDates,
        revision: event?.revision ?? null,
        scope,
        version: draft.version,
      });
      onPublished();
    } catch (error) {
      const failure = error instanceof RequestError ? error.failure : {};
      const current = currentOf(error);
      if (current !== undefined) {
        setQuestion(undefined);
        copy.adopt(current);
        setProblem("Someone else has just changed this. Look it over, then publish it.");
      } else if (failure.code === "CALENDAR_DATES_LOST") {
        setQuestion({ dates: failure.dates ?? [], kind: "lost", scope });
      } else {
        // Said in the dialog that asked which dates, or on the page.
        setQuestion((asked) => (asked?.kind === "lost" ? undefined : asked));
        setProblem(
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
    setIsBusy(true);
    const isSaved = await copy.flush();
    setIsBusy(false);
    const { latest } = copy.state();
    // The page asks for another date first when the event has lost this one.
    if (!isSaved || latest?.draft == null || isDateGone(copy.state())) {
      return;
    }
    const { draft, event } = latest;
    if (event?.manyDates !== true) {
      await publish("all");
      return;
    }
    // A repeat belongs to more than one date.
    const scopes = ["this", "following", "all"] as const;
    setQuestion({
      kind: "scope",
      scopes: draft.changes.rule === undefined ? scopes : scopes.slice(1),
    });
  };

  return {
    askForName: () => setNeedsName(true),
    isBusy,
    needsName,
    problem,
    publish,
    question,
    start,
    stop,
  };
}
