import { TextInput, type TextInputProps } from "@ekklesia/ui";
import { type ReactElement, useState } from "react";
import { type IsoDate, isDate, LAST_DATE } from "../shared/dates.js";

type InputProps<T> = Omit<TextInputProps, "onChange" | "type" | "value"> & {
  readonly value: T;
  readonly onChange: (value: T) => void;
};

/**
 * A browser's own field for a date, a time, or a number. While someone types, it can be empty or half
 * done: that stays in the field, and the event keeps its last whole value, which leaving the field shows
 * again.
 */
function TypedInput<T extends number | string>(
  props: InputProps<T> & {
    readonly read: (text: string) => T | undefined;
    readonly type: "date" | "number" | "time";
  },
): ReactElement {
  const { onChange, read, value, ...rest } = props;
  const [typed, setTyped] = useState<string>();
  return (
    <TextInput
      {...rest}
      onBlur={() => setTyped(undefined)}
      onChange={({ currentTarget }) => {
        const next = read(currentTarget.value);
        setTyped(currentTarget.value);
        if (next !== undefined && next !== value) {
          onChange(next);
        }
      }}
      required
      value={typed ?? String(value)}
    />
  );
}

export const DateInput = (props: InputProps<IsoDate>): ReactElement => (
  <TypedInput
    max={LAST_DATE}
    {...props}
    read={(text) => (isDate(text) ? text : undefined)}
    type="date"
  />
);

export const TimeInput = (props: InputProps<string>): ReactElement => (
  <TypedInput
    {...props}
    read={(text) => (/^\d{2}:\d{2}/u.test(text) ? text.slice(0, 5) : undefined)}
    type="time"
  />
);

export const NumberInput = (
  props: InputProps<number> & { readonly max: number; readonly min: number },
): ReactElement => (
  <TypedInput
    inputMode="numeric"
    {...props}
    read={(text) => {
      const number = Number(text);
      return /^\d+$/u.test(text) && number >= props.min && number <= props.max ? number : undefined;
    }}
    type="number"
  />
);
