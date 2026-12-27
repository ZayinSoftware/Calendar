import { useState } from "react";
import type { Scope } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import { currentOf, isGone, RequestError } from "./api.js";
import { shortDate } from "./words.js";
import { isDateGone, type WorkingCopy } from "./working-copy.js";

/** What has to be answered before a draft can be published, and the version of it that is asked about. */
type Question = { readonly version: string } & (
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
const CHANGED = "Someone else has just changed this. Look it over, then publish it.";

/** Publishes exactly what is on screen: everything is saved first, and a newer version stops it. */
export function usePublishing(
  copy: WorkingCopy,
  today: IsoDate,
  onPublished: () => void,
): Publishing {
  const [isBusy, setIsBusy] = useState(false);
  const [needsName, setNeedsName] = useState(false);
  /** Holds only for the version of the draft it was about. */
  const [problem, setProblem] = useState<{ readonly text: string; readonly version: unknown }>();
  const [question, setQuestion] = useState<Question>();

  const versionNow = () => copy.state().latest?.draft?.version;
  const say = (text: string) => setProblem({ text, version: versionNow() });

  const stop = () => {
    setQuestion(undefined);
    setProblem(undefined);
  };

  const publishVersion = async (version: string, scope: Scope, loseDates: boolean) => {
    setIsBusy(true);
    setProblem(undefined);
    try {
      if (await copy.publish(version, { loseDates, scope })) {
        onPublished();
      } else {
        setQuestion(undefined);
        say(CHANGED);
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
        setQuestion({ dates: failure.dates ?? [], kind: "lost", scope, version });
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
    setIsBusy(true);
    const isSaved = await copy.flush();
    setIsBusy(false);
    const { latest } = copy.state();
    // The page asks for another date first when the event has lost this one.
    if (!isSaved || latest?.draft == null || isDateGone(copy.state())) {
      return;
    }
    const { draft, event } = latest;
    const { version } = draft;
    if (event?.manyDates !== true) {
      await publishVersion(version, "all", false);
      return;
    }
    // A repeat belongs to more than one date.
    const scopes = ["this", "following", "all"] as const;
    setQuestion({
      kind: "scope",
      scopes: draft.changes.rule === undefined ? scopes : scopes.slice(1),
      version,
    });
  };

  return {
    askForName: () => setNeedsName(true),
    isBusy,
    needsName,
    problem: problem?.version === versionNow() ? problem?.text : undefined,
    publish: async (scope, loseDates = false) => {
      if (question !== undefined) {
        await publishVersion(question.version, scope, loseDates);
      }
    },
    question,
    start,
    stop,
  };
}
