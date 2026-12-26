import { classNames } from "@ekklesia/ui";
import { type KeyboardEvent, type ReactElement, useEffect, useRef, useState } from "react";
import { addDays, type IsoDate } from "../shared/dates.js";
import { lastDayOf } from "../shared/event.js";
import { isMonth, type Month, monthOf, weeksOf } from "../shared/month.js";
import type { CalendarApi } from "./api.js";
import { EventDialog } from "./EventCard.js";
import { MarkedName } from "./marks.js";
import { eventsOn, type ShownEvent } from "./month-layout.js";
import { dayAndMonth, dayTitle, endTime, fullDate, startTime, WEEKDAYS } from "./words.js";

const KEYS: Readonly<Record<string, number>> = {
  ArrowDown: 7,
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
};

const MOST_DOTS = 3;

function countOf(events: readonly ShownEvent[]): string {
  return events.length === 0
    ? ""
    : `, ${events.length} ${events.length === 1 ? "event" : "events"}`;
}

/** The time a day's list gives an event, and what is left to say under its name. */
function dayRow(event: ShownEvent, date: IsoDate, today: IsoDate) {
  const last = lastDayOf(event);
  const until = last === date ? endTime(event.time) : dayAndMonth(last, today);
  const lasts = last !== event.date && until !== undefined;
  return {
    note: [lasts ? `Until ${until}` : "", event.place].filter((part) => part !== "").join(" · "),
    time: event.date === date ? (startTime(event.time) ?? "All day") : "All day",
  };
}

/** The month on a phone: a dot for each event, and the chosen day's events below. */
export function DayPicker(props: {
  readonly api: CalendarApi;
  readonly events: readonly ShownEvent[];
  readonly labelledBy: string;
  readonly loading: boolean;
  readonly month: Month;
  readonly onMonth: (month: Month) => void;
  readonly today: IsoDate;
}): ReactElement {
  const { events, month, onMonth, today } = props;
  const [chosen, setChosen] = useState<IsoDate>();
  const [open, setOpen] = useState<ShownEvent>();
  const weeks = weeksOf(month);
  const selected =
    chosen !== undefined && weeks.flat().includes(chosen)
      ? chosen
      : monthOf(today) === month
        ? today
        : `${month}-01`;

  const button = useRef<HTMLButtonElement>(null);
  const movesFocus = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus follows the chosen day.
  useEffect(() => {
    if (movesFocus.current) {
      movesFocus.current = false;
      button.current?.focus();
    }
  }, [selected]);

  const onKeyDown = (press: KeyboardEvent) => {
    const days = KEYS[press.key];
    if (days === undefined || press.altKey || press.ctrlKey || press.metaKey) {
      return;
    }
    press.preventDefault();
    const next = addDays(selected, days);
    if (!weeks.flat().includes(next)) {
      if (!isMonth(monthOf(next))) {
        return;
      }
      onMonth(monthOf(next));
    }
    movesFocus.current = true;
    setChosen(next);
  };

  const shown = eventsOn(events, selected);
  return (
    <>
      <table aria-busy={props.loading} aria-labelledby={props.labelledBy} className="calendar-days">
        <thead>
          <tr>
            {WEEKDAYS.map((weekday) => (
              <th abbr={weekday} key={weekday} scope="col">
                {weekday.slice(0, 1)}
              </th>
            ))}
          </tr>
        </thead>
        {/* One Tab stop, with the arrow keys moving inside it. */}
        <tbody onKeyDown={onKeyDown}>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((date) => {
                const onDay = eventsOn(events, date);
                return (
                  <td key={date}>
                    <button
                      aria-current={date === today ? "date" : undefined}
                      aria-label={`${fullDate(date)}${countOf(onDay)}`}
                      aria-pressed={date === selected}
                      className={classNames(
                        "calendar-pick",
                        "ek-focusable",
                        !date.startsWith(month) && "calendar-pick--outside",
                      )}
                      onClick={() => setChosen(date)}
                      ref={date === selected ? button : undefined}
                      tabIndex={date === selected ? 0 : -1}
                      type="button"
                    >
                      <span className="calendar-pick__number">{Number(date.slice(8))}</span>
                      <span className="calendar-pick__dots">
                        {onDay
                          .filter(({ cancelled }) => !cancelled)
                          .slice(0, MOST_DOTS)
                          .map(({ draft, eventId, originalDate, visibility }) => (
                            <span
                              className={`calendar-dot calendar-dot--${draft ? "draft" : visibility}`}
                              key={`${eventId}/${originalDate}`}
                            />
                          ))}
                      </span>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <section aria-label={fullDate(selected)} className="calendar-section">
        <h2 className="calendar-section__title">{dayTitle(selected, today)}</h2>
        {shown.length === 0 ? (
          <p className="calendar-quiet">{props.loading ? "" : "No events"}</p>
        ) : (
          <ul className="calendar-list">
            {shown.map((event) => {
              const { note, time } = dayRow(event, selected, today);
              return (
                <li key={`${event.eventId}/${event.originalDate}`}>
                  <button
                    aria-haspopup="dialog"
                    className="calendar-row ek-focusable"
                    onClick={() => setOpen(event)}
                    type="button"
                  >
                    <span className="calendar-row__time">{time}</span>
                    <span className="calendar-row__about">
                      <MarkedName {...event} />
                      {note === "" ? undefined : <span className="calendar-row__note">{note}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {open === undefined ? undefined : (
        <EventDialog
          api={props.api}
          event={open}
          onClose={() => setOpen(undefined)}
          today={today}
        />
      )}
    </>
  );
}
