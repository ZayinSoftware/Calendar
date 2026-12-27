import { Badge } from "@ekklesia/ui";
import { Lock } from "lucide-react";
import type { ReactElement } from "react";
import type { Visibility } from "../shared/event.js";

/** A name with what sets it apart: internal, not published yet, or cancelled. */
export function MarkedName(props: {
  readonly cancelled?: boolean;
  readonly draft?: boolean;
  readonly name: string;
  readonly visibility: Visibility;
}): ReactElement {
  return (
    <strong className="calendar-row__name">
      {props.cancelled === true ? <s>{props.name}</s> : nameOf(props)}
      {props.visibility === "internal" && props.draft !== true ? (
        <>
          <Lock aria-hidden="true" size={13} />
          <span className="ek-visually-hidden">Internal</span>
        </>
      ) : undefined}
      {props.cancelled === true ? <Badge>Cancelled</Badge> : undefined}
      {props.draft === true ? <Badge>Draft</Badge> : undefined}
    </strong>
  );
}

/** A draft may not have been given a name yet. */
export const nameOf = ({ name }: { readonly name: string }): string =>
  name.trim() === "" ? "Untitled" : name;
