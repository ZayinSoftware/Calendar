import { classNames } from "@ekklesia/ui";
import { Lock } from "lucide-react";
import { type ReactElement, useRef, useState } from "react";
import type { IsoDate } from "../shared/dates.js";
import { type Month, weeksOf } from "../shared/month.js";
import { useCalendar } from "./calendar-context.js";
import { EventPopover } from "./EventCard.js";
import { nameOf } from "./marks.js";
import { type Placed, placeWeek, type ShownEvent } from "./month-layout.js";
import { dayNumber, fullDate, tinyTime, WEEKDAYS } from "./words.js";

interface GridProps {
  readonly events: readonly ShownEvent[];
  readonly labelledBy: string;
  readonly loading: boolean;
  readonly month: Month;
  readonly today: IsoDate;
}

const lookOf = ({ cancelled, draft, visibility }: ShownEvent): string =>
  cancelled ? "cancelled" : draft ? "draft" : visibility;

/** What the colours and the line through a name say, for someone who does not see them. */
const said: Readonly<Record<string, string>> = {
  cancelled: ", cancelled",
  draft: ", draft",
  internal: ", internal",
};

function Chip(
  props: Pick<GridProps, "today"> & {
    readonly isOpen: boolean;
    readonly onToggle: (open: boolean) => void;
    readonly placed: Placed;
  },
): ReactElement {
  const { isOpen, onToggle, today } = props;
  const { continues, days, event, isContinued, line } = props.placed;
  const chip = useRef<HTMLButtonElement>(null);
  const look = lookOf(event);
  const time = isContinued ? undefined : tinyTime(event.time);
  return (
    <li
      className={classNames(
        "calendar-day__event",
        days > 1 && `calendar-day__event--${days}`,
        isOpen && "calendar-day__event--open",
      )}
      style={{ gridRow: line + 1 }}
    >
      <button
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={classNames(
          "calendar-chip",
          "ek-focusable",
          `calendar-chip--${look}`,
          isContinued && "calendar-chip--continued",
          continues && "calendar-chip--continues",
        )}
        onClick={() => onToggle(!isOpen)}
        ref={chip}
        type="button"
      >
        {look === "internal" ? (
          <Lock aria-hidden="true" className="calendar-chip__icon" size={11} strokeWidth={2.4} />
        ) : undefined}
        {time === undefined ? undefined : <span className="calendar-chip__time">{time}</span>}
        <span className="calendar-chip__name">
          {nameOf(event)}
          <span className="ek-visually-hidden">{said[look]}</span>
        </span>
      </button>
      {isOpen ? (
        <EventPopover anchor={chip} event={event} onClose={() => onToggle(false)} today={today} />
      ) : undefined}
    </li>
  );
}

/** The month where there is room for it: every event on its day, with the whole weeks around it. */
export function MonthGrid(props: GridProps): ReactElement {
  const { events, month, today } = props;
  const { can, startEvent } = useCalendar();
  const [open, setOpen] = useState<string>();
  return (
    <div className="calendar-frame">
      <table
        aria-busy={props.loading}
        aria-labelledby={props.labelledBy}
        className="calendar-month"
      >
        <thead>
          <tr>
            {WEEKDAYS.map((weekday) => (
              <th abbr={weekday} key={weekday} scope="col">
                {weekday.slice(0, 3)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOf(month).map((week) => {
            const placed = placeWeek(events, week);
            return (
              <tr key={week[0]}>
                {week.map((date) => (
                  <td
                    aria-current={date === today ? "date" : undefined}
                    className={classNames(
                      "calendar-day",
                      !date.startsWith(month) && "calendar-day--outside",
                      date === today && "calendar-day--today",
                    )}
                    key={date}
                  >
                    <div className="calendar-day__room">
                      {can.write ? (
                        // For a pointer only. The keyboard and a screen reader have New event, without
                        // passing another button on each of the days.
                        <button
                          aria-hidden="true"
                          className="calendar-day__empty"
                          onClick={() => startEvent(date)}
                          tabIndex={-1}
                          type="button"
                        />
                      ) : undefined}
                      <time className="calendar-day__number" dateTime={date}>
                        <span aria-hidden="true">{dayNumber(date, month)}</span>
                        <span className="ek-visually-hidden">{fullDate(date)}</span>
                      </time>
                      <ol className="calendar-day__events">
                        {placed
                          .filter((one) => one.date === date)
                          .map((one) => {
                            const key = `${one.event.eventId}/${one.event.originalDate}/${week[0]}`;
                            return (
                              <Chip
                                isOpen={open === key}
                                key={key}
                                onToggle={(opens) =>
                                  setOpen((now) => (opens ? key : now === key ? undefined : now))
                                }
                                placed={one}
                                today={today}
                              />
                            );
                          })}
                      </ol>
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
