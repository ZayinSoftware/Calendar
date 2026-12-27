import { useCallback, useEffect, useState } from "react";

export interface Loaded<T> {
  /** The newest answer for this key, while a newer one may be on its way. */
  readonly answer: T | undefined;
  /** The newest answer for any key, to keep on screen until this one's arrives. */
  readonly latest: T | undefined;
  /** Whether the last attempt for this key failed. An `answer` from before it may be out of date. */
  readonly failed: boolean;
  readonly reload: () => void;
}

/**
 * What a page needs from the server, for one key at a time: a month, or the words searched for.
 *
 * An answer is kept, so going back to it shows it at once, and is asked for again each time, because
 * someone else may have changed something. So is the one on screen whenever this tab is looked at again.
 * `load` must keep its identity between renders. A new `changes` asks again too.
 */
export function useLoaded<T>(
  key: string,
  load: (key: string, signal: AbortSignal) => Promise<T>,
  changes = 0,
): Loaded<T> {
  const [answers, setAnswers] = useState<ReadonlyMap<string, T>>(new Map());
  const [failedKey, setFailedKey] = useState<string>();
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((count) => count + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round or change asks again.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(key, signal).then(
      (answer) => {
        if (!signal.aborted) {
          setFailedKey(undefined);
          // Put back at the end, where `latest` looks.
          setAnswers((all) =>
            new Map([...all].filter(([other]) => other !== key)).set(key, answer),
          );
        }
      },
      () => {
        if (!signal.aborted) {
          setFailedKey(key);
        }
      },
    );
    return () => controller.abort();
  }, [changes, key, load, round]);

  useEffect(() => {
    const onChange = () => {
      if (document.visibilityState === "visible") {
        reload();
      }
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [reload]);

  return {
    answer: answers.get(key),
    failed: failedKey === key,
    latest: [...answers.values()].at(-1),
    reload,
  };
}
