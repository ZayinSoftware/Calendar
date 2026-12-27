import { Button, classNames, IconButton } from "@ekklesia/ui";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import type { ReactElement } from "react";
import type { IsoDate } from "../shared/dates.js";
import { useCalendar } from "./calendar-context.js";
import { eventPath } from "./location.js";

/** A page to go back to, by the name it goes by. */
export interface Place {
  readonly label: string;
  readonly path: string;
}

const LINK = "ek-button ek-button--quiet ek-button--sm ek-focusable";

export function BackLink({ place }: { readonly place: Place }): ReactElement {
  const { navigation } = useCalendar();
  return (
    <a {...navigation.link(place.path)} className={classNames(LINK, "calendar-back")}>
      <ArrowLeft aria-hidden="true" size={16} />
      {place.label}
    </a>
  );
}

/** A link, because the editor is a place: it can be opened in a new tab. */
export function EditLink(props: { readonly date: IsoDate; readonly id: string }): ReactElement {
  const { navigation } = useCalendar();
  return (
    <a
      {...navigation.link(eventPath(props.id, props.date))}
      className={classNames(LINK, "ek-icon-button")}
    >
      <span className="ek-visually-hidden">Edit</span>
      <Pencil aria-hidden="true" size={16} />
    </a>
  );
}

/** Starts a new event. On a phone's month it floats over the page, within reach of a thumb. */
export function NewEventButton(props: {
  readonly date?: IsoDate;
  readonly isFloating?: boolean;
}): ReactElement | undefined {
  const { can, startEvent } = useCalendar();
  if (!can.write) {
    return undefined;
  }
  const onClick = () => startEvent(props.date);
  return props.isFloating === true ? (
    <IconButton
      className="calendar-floating"
      label="New event"
      onClick={onClick}
      size="lg"
      variant="primary"
    >
      <Plus aria-hidden="true" size={24} />
    </IconButton>
  ) : (
    <Button onClick={onClick} variant="primary">
      <Plus aria-hidden="true" size={16} />
      New event
    </Button>
  );
}
