import { Checkbox, Field } from "@ekklesia/ui";
import { type ReactElement, useRef } from "react";
import { addDays, type IsoDate, weekdayOf } from "../shared/dates.js";
import {
  daysBetween,
  type EventTime,
  lastDayOf,
  MAX_ALL_DAYS,
  startMinutes,
} from "../shared/event.js";
import { DateInput, TimeInput } from "./inputs.js";
import { WEEKDAYS } from "./words.js";

const DAY_MINUTES = 1440;

const clockText = (minutes: number): string =>
  [Math.floor(minutes / 60) % 24, minutes % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");

/** When an event is. Moving its start keeps its length, and an end before the start is the next day's. */
export function TimeFields(props: {
  readonly date: IsoDate;
  readonly isTooLong: boolean;
  readonly onDate: (date: IsoDate) => void;
  readonly onTime: (time: EventTime) => void;
  readonly time: EventTime;
}): ReactElement {
  const { date, onDate, onTime, time } = props;
  // Ticking "All day" and thinking better of it gives the times back.
  const timed = useRef<EventTime>({ allDay: false, minutes: 60, start: "19:00" });
  if (!time.allDay) {
    timed.current = time;
  }
  const weekday = WEEKDAYS[weekdayOf(date)];
  return (
    <div className="calendar-time">
      {time.start === null ? (
        <div className="calendar-time__fields calendar-time__fields--days">
          <Field hint={weekday} label="First day">
            {(control) => <DateInput {...control} onChange={onDate} value={date} />}
          </Field>
          <Field
            error={props.isTooLong ? `Choose at most ${MAX_ALL_DAYS} days.` : undefined}
            hint={WEEKDAYS[weekdayOf(lastDayOf({ date, time }))]}
            label="Last day"
          >
            {(control) => (
              <DateInput
                {...control}
                min={date}
                onChange={(last) =>
                  // A last day before the first is one still being typed, or a slip.
                  onTime({
                    ...time,
                    minutes: Math.max(1, daysBetween(date, last) + 1) * DAY_MINUTES,
                  })
                }
                value={lastDayOf({ date, time })}
              />
            )}
          </Field>
        </div>
      ) : (
        <div className="calendar-time__fields">
          <Field hint={weekday} label="Date">
            {(control) => <DateInput {...control} onChange={onDate} value={date} />}
          </Field>
          <Field label="Starts">
            {(control) => (
              <TimeInput
                {...control}
                onChange={(start) => onTime({ ...time, start })}
                value={time.start ?? ""}
              />
            )}
          </Field>
          <Field
            hint={
              startMinutes(time) + time.minutes >= DAY_MINUTES
                ? WEEKDAYS[weekdayOf(addDays(date, 1))]
                : undefined
            }
            label="Ends"
          >
            {(control) => (
              <TimeInput
                {...control}
                onChange={(end) =>
                  onTime({
                    ...time,
                    minutes:
                      (startMinutes({ ...time, start: end }) - startMinutes(time) + DAY_MINUTES) %
                      DAY_MINUTES,
                  })
                }
                value={clockText(startMinutes(time) + time.minutes)}
              />
            )}
          </Field>
        </div>
      )}
      <Checkbox
        checked={time.allDay}
        label="All day"
        onChange={({ currentTarget }) =>
          onTime(
            currentTarget.checked
              ? { allDay: true, minutes: DAY_MINUTES, start: null }
              : timed.current,
          )
        }
      />
    </div>
  );
}
