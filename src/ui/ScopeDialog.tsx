import { Button, Dialog, InlineNotice } from "@ekklesia/ui";
import { type ReactElement, useId, useRef, useState } from "react";
import type { Scope } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import { shortDate } from "./words.js";

/** Asks which dates of a repeating event something is for: the same question everywhere. */
export function ScopeDialog(props: {
  readonly busy: boolean;
  /** The other way out, for when "Cancel" would sound like what is being asked. */
  readonly cancelLabel?: string;
  readonly confirmLabel: string;
  /** The date it was opened on. */
  readonly date: IsoDate;
  readonly isDangerous?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (scope: Scope) => void;
  /** Said when the last answer could not be carried out. */
  readonly problem: string | undefined;
  readonly scopes?: readonly Scope[];
  readonly title: string;
  readonly today: IsoDate;
}): ReactElement {
  const { date, today } = props;
  const scopes = props.scopes ?? (["this", "following", "all"] as const);
  const [chosen, setChosen] = useState<Scope>(scopes[0] ?? "all");
  const first = useRef<HTMLInputElement>(null);
  const name = useId();
  const words: Readonly<Record<Scope, readonly [label: string, note: string]>> = {
    all: ["All events", ""],
    following: ["This and following events", `From ${shortDate(date, today)}`],
    this: ["This event", shortDate(date, today)],
  };
  return (
    <Dialog
      actions={
        <>
          <Button disabled={props.busy} onClick={props.onCancel}>
            {props.cancelLabel ?? "Cancel"}
          </Button>
          <Button
            disabled={props.busy}
            onClick={() => props.onConfirm(chosen)}
            variant={props.isDangerous === true ? "danger" : "primary"}
          >
            {props.confirmLabel}
          </Button>
        </>
      }
      initialFocusRef={first}
      onDismiss={props.onCancel}
      open
      title={props.title}
    >
      <div aria-label={props.title} className="calendar-scopes" role="radiogroup">
        {scopes.map((scope, index) => {
          const [label, note] = words[scope];
          return (
            <label className="calendar-scope" key={scope}>
              <input
                checked={chosen === scope}
                className="ek-radio__input ek-focusable"
                name={name}
                onChange={() => setChosen(scope)}
                ref={index === 0 ? first : undefined}
                type="radio"
                value={scope}
              />
              <span>
                <strong>{label}</strong>
                {note === "" ? undefined : <small>{note}</small>}
              </span>
            </label>
          );
        })}
      </div>
      {props.problem === undefined ? undefined : (
        <InlineNotice tone="danger">{props.problem}</InlineNotice>
      )}
    </Dialog>
  );
}
