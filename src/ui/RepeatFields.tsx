import { Field, SelectMenu } from "@ekklesia/ui";
import { type ReactElement, useState } from "react";
import { addDays, type IsoDate, weekdayOf } from "../shared/dates.js";
import {
  type DayOfMonth,
  datesFrom,
  first,
  formatRule,
  type Rule,
  type RuleEnd,
  readRule,
} from "../shared/rule.js";
import { DateInput, NumberInput } from "./inputs.js";
import { daysOfMonthLike, usualRules, withFrequency } from "./repeats.js";
import { dayOfMonthInWords, repeatInWords, WEEKDAYS } from "./words.js";

/** How long "until a date" first suggests, and how many times "a number of times" does. */
const FIRST_UNTIL_DAYS = 90;
const FIRST_COUNT = 10;

const NEVER = "never";
const CUSTOM = "custom";

const UNITS = [
  { label: "days", value: "DAILY" },
  { label: "weeks", value: "WEEKLY" },
  { label: "months", value: "MONTHLY" },
  { label: "years", value: "YEARLY" },
] as const satisfies readonly { label: string; value: Rule["frequency"] }[];

interface RepeatProps {
  /** Whether the event can have this rule on the date it is now. */
  readonly canStay: (rule: string) => boolean;
  readonly date: IsoDate;
  /** The new rule, and the first date it has. */
  readonly onChange: (rule: string | null, date: IsoDate) => void;
  /** Whether the end is one the first date can have. */
  readonly isEndWrong: boolean;
  readonly rule: string | null;
  readonly today: IsoDate;
}

export function RepeatFields({
  canStay,
  date,
  isEndWrong,
  onChange,
  rule: text,
  today,
}: RepeatProps): ReactElement {
  const [isCustom, setIsCustom] = useState(false);
  const rule = text === null ? undefined : readRule(text);
  const withoutEnd = rule === undefined ? NEVER : formatRule({ ...rule, end: null });
  const change = (next: Rule) => onChange(formatRule(next), date);

  const usual = usualRules(date).map(formatRule);
  const options = [
    { label: "Doesn't repeat", value: NEVER },
    // One that was made up of its own parts is named too.
    ...[...usual, ...(rule === undefined || usual.includes(withoutEnd) ? [] : [withoutEnd])].map(
      (value) => ({ label: repeatInWords(value, today), value }),
    ),
    { label: "Custom", value: CUSTOM },
  ];

  const onRepeat = (value: string) => {
    setIsCustom(value === CUSTOM);
    if (value === NEVER) {
      onChange(null, date);
    } else if (value !== CUSTOM) {
      change({ ...readRule(value), end: rule?.end ?? null });
    } else if (rule === undefined) {
      change({ end: null, frequency: "WEEKLY", interval: 1, weekdays: [weekdayOf(date)] });
    }
  };

  return (
    <div
      className={rule === undefined ? "calendar-repeat" : "calendar-repeat calendar-repeat--ends"}
    >
      <Field label="Repeats">
        {(control) => (
          <SelectMenu
            {...control}
            onChange={onRepeat}
            options={options}
            value={isCustom && rule !== undefined ? CUSTOM : withoutEnd}
          />
        )}
      </Field>
      {rule === undefined ? undefined : (
        <Until
          date={date}
          isWrong={isEndWrong}
          onChange={(end) => change({ ...rule, end })}
          end={rule.end}
        />
      )}
      {isCustom && rule !== undefined ? (
        <CustomRule canStay={canStay} date={date} onChange={onChange} rule={rule} />
      ) : undefined}
    </div>
  );
}

function Until(props: {
  readonly date: IsoDate;
  readonly end: RuleEnd | null;
  readonly isWrong: boolean;
  readonly onChange: (end: RuleEnd | null) => void;
}): ReactElement {
  const { date, end, onChange } = props;
  const kind = end === null ? "never" : "until" in end ? "until" : "count";
  return (
    <>
      <Field label="Until">
        {(control) => (
          <SelectMenu
            {...control}
            onChange={(value) =>
              onChange(
                value === "never"
                  ? null
                  : value === "until"
                    ? { until: addDays(date, FIRST_UNTIL_DAYS) }
                    : { count: FIRST_COUNT },
              )
            }
            options={[
              { label: "Forever", value: "never" },
              { label: "A date", value: "until" },
              { label: "A number of times", value: "count" },
            ]}
            value={kind}
          />
        )}
      </Field>
      {end !== null && "until" in end ? (
        <Field
          className="calendar-end"
          error={props.isWrong ? "Choose a day after the event starts." : undefined}
          label="Last date"
        >
          {(control) => (
            <DateInput
              {...control}
              min={date}
              onChange={(until) => onChange({ until })}
              value={end.until}
            />
          )}
        </Field>
      ) : undefined}
      {end !== null && "count" in end ? (
        <Field className="calendar-end" label="Times">
          {(control) => (
            <NumberInput
              {...control}
              max={999}
              min={1}
              onChange={(count) => onChange({ count })}
              value={end.count}
            />
          )}
        </Field>
      ) : undefined}
    </>
  );
}

function CustomRule(props: {
  readonly canStay: RepeatProps["canStay"];
  readonly date: IsoDate;
  readonly onChange: RepeatProps["onChange"];
  readonly rule: Rule;
}): ReactElement {
  const { date, rule } = props;
  const change = (next: Rule, on = date) => props.onChange(formatRule(next), on);

  const toggle = (weekday: number) => {
    if (rule.frequency !== "WEEKLY") {
      return;
    }
    const weekdays = rule.weekdays.includes(weekday)
      ? rule.weekdays.filter((other) => other !== weekday)
      : [...rule.weekdays, weekday].sort();
    if (weekdays.length > 0) {
      // An event starts on a day it repeats on, so its first date moves to the next one there is.
      const next: Rule = { ...rule, end: null, weekdays };
      const following = first(datesFrom({ ...next, interval: 1 }, date, date)) ?? date;
      change({ ...rule, weekdays }, props.canStay(formatRule(next)) ? date : following);
    }
  };

  // A date that was moved on its own is not the day its event repeats on.
  const on = "on" in rule ? JSON.stringify(rule.on) : "";
  const days = daysOfMonthLike(date).map((day) => JSON.stringify(day));

  return (
    <div className="calendar-custom">
      <Field className="calendar-custom__every" label="Every">
        {(control) => (
          <NumberInput
            {...control}
            max={99}
            min={1}
            onChange={(interval) => change({ ...rule, interval })}
            value={rule.interval}
          />
        )}
      </Field>
      <Field
        className="calendar-custom__unit"
        label={<span className="ek-visually-hidden">Days, weeks, months or years</span>}
      >
        {(control) => (
          <SelectMenu
            {...control}
            onChange={(frequency) => change(withFrequency(rule, frequency, date))}
            options={UNITS.map(({ label, value }) => ({
              label: rule.interval === 1 ? label.slice(0, -1) : label,
              value,
            }))}
            value={rule.frequency}
          />
        )}
      </Field>
      {rule.frequency === "WEEKLY" ? (
        <fieldset className="calendar-weekdays">
          <legend className="ek-visually-hidden">On</legend>
          {WEEKDAYS.map((name, weekday) => (
            <button
              aria-label={name}
              aria-pressed={rule.weekdays.includes(weekday)}
              className="calendar-weekday ek-focusable"
              key={name}
              onClick={() => toggle(weekday)}
              type="button"
            >
              {name.slice(0, 1)}
            </button>
          ))}
        </fieldset>
      ) : undefined}
      {rule.frequency === "MONTHLY" || rule.frequency === "YEARLY" ? (
        <Field className="calendar-custom__on" label="On">
          {(control) => (
            <SelectMenu
              {...control}
              onChange={(value) => change({ ...rule, on: JSON.parse(value) as DayOfMonth })}
              options={(days.includes(on) ? days : [...days, on]).map((value) => ({
                label: dayOfMonthInWords(JSON.parse(value) as DayOfMonth),
                value,
              }))}
              value={on}
            />
          )}
        </Field>
      ) : undefined}
    </div>
  );
}
