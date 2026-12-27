import type { DraftAnswer, PublishDraft } from "../shared/api.js";
import type { IsoDate } from "../shared/dates.js";
import {
  changesBetween,
  type EventFields,
  MAX_ALL_DAYS,
  repeatFrom,
  withChanges,
} from "../shared/event.js";
import { formatRule, moveRule, readRule } from "../shared/rule.js";
import { type CalendarApi, currentOf, isGone, isTemporary } from "./api.js";

/** How long after the last change the work is saved. */
const SAVE_AFTER_MS = 700;
/** How long after a save that could not get through the next one is tried. */
const RETRY_AFTER_MS = 5_000;

export interface CopyState {
  /** What is in the form. */
  readonly fields: EventFields;
  /** Whether someone who may not publish has said this can be. */
  readonly ready: boolean;
  /** The original date all of this is for, whatever date the event is shown on. A new event has none. */
  readonly date: IsoDate | null;
  /** The event and its draft as the server last told them, or null while nothing is stored. */
  readonly latest: DraftAnswer | null;
  /** `blocked`: what is in the form cannot be saved until it is corrected. */
  readonly saving: "blocked" | "failed" | "saved" | "saving";
  /** Someone else's newer draft, while the person decides between it and their own. */
  readonly newer: DraftAnswer | null;
  /** Deleted by someone else, with nothing left to save to. */
  readonly gone: boolean;
  /** Being published. The form takes nothing more until it is known whether it was. */
  readonly isPublishing: boolean;
  /** Published or thrown away here, so there is nothing left to do with it. */
  readonly isDone: boolean;
}

/** A draft that someone looks over to publish it, on the event as it is then. */
export type Reviewed = Pick<PublishDraft, "date" | "revision" | "version">;

/** What a new event starts from. Internal, so that nothing becomes public by accident. */
export const newFields = (date: IsoDate): EventFields => ({
  date,
  details: "",
  name: "",
  place: "",
  rule: null,
  time: { allDay: false, minutes: 60, start: "19:00" },
  visibility: "internal",
});

/** The fields a draft shows: its own, over the published event's when there is one. */
export function fieldsOf({ draft, event }: DraftAnswer): EventFields {
  return event === null
    ? (draft?.changes as EventFields)
    : withChanges(event.fields, event.originalDate, draft?.changes ?? {});
}

/** Whether the event has lost the date these changes were made for, so that someone has to choose. */
export const isDateGone = ({ date, latest }: CopyState): boolean =>
  latest !== null && latest.event !== null && latest.event.originalDate !== date;

const dateOf = ({ draft, event }: DraftAnswer): IsoDate | null =>
  draft?.fromDate ?? event?.originalDate ?? null;

const isSame = (a: EventFields, b: EventFields): boolean =>
  Object.keys(changesBetween(a, a.date, b)).length === 0 && a.rule === b.rule;

/** The date the repeat in the form is counted from, and its last one, or undefined when it has none. */
export const repeatOf = (fields: EventFields, event: DraftAnswer["event"]) =>
  event === null
    ? repeatFrom(fields, fields.date, fields)
    : repeatFrom(event.fields, event.originalDate, fields);

/** What stops a set of fields from being stored, by the field to correct. */
export function problemsIn(
  fields: EventFields,
  event: DraftAnswer["event"],
): {
  readonly until: boolean;
  readonly days: boolean;
} {
  return {
    days: fields.time.allDay && fields.time.minutes > MAX_ALL_DAYS * 1440,
    until: repeatOf(fields, event) === undefined,
  };
}

/** The repeat someone chose, the date they chose it on, and the one it is counted from. */
interface ChosenRepeat {
  readonly date: IsoDate;
  readonly from: IsoDate;
  readonly rule: string | null;
}

/**
 * One event being written, saved as the person types.
 *
 * Saves go one at a time, each naming the version it started from. One that could not get through is
 * tried again by itself, and what was typed stays here until it is stored. When someone else saved in
 * the meantime nothing is overwritten: their version is offered, and saving waits for a choice.
 *
 * It belongs to the module and not to the editor on screen, so leaving the editor never drops work.
 */
export class WorkingCopy {
  readonly id: string;
  readonly #api: CalendarApi;
  readonly #blank: EventFields;
  readonly #listeners = new Set<() => void>();
  /** Undefined while the repeat is the event's own. */
  #chosen: ChosenRepeat | undefined;
  #running: Promise<void> | undefined;
  #state: CopyState;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Sent without an answer, so it may have been stored all the same. */
  #unconfirmed: EventFields | undefined;

  /** `opened` is the event as the server told it, or for a new event the fields it starts from. */
  constructor(api: CalendarApi, id: string, opened: DraftAnswer | EventFields) {
    const latest = "id" in opened ? opened : null;
    this.id = id;
    this.#api = api;
    this.#blank = "id" in opened ? fieldsOf(opened) : opened;
    this.#state = {
      date: latest === null ? null : dateOf(latest),
      fields: this.#fieldsOf(latest),
      gone: false,
      isDone: false,
      isPublishing: false,
      latest,
      newer: null,
      ready: latest?.draft?.ready ?? false,
      saving: "saved",
    };
    this.#chosen = this.#chosenIn(latest);
  }

  readonly state = (): CopyState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Whether everything typed is stored. */
  get isSettled(): boolean {
    return this.#state.saving === "saved" && this.#state.newer === null && !this.#isUnsaved;
  }

  /** What there is to publish, as the server last told it. */
  get reviewed(): Reviewed | undefined {
    const { draft, event } = this.#state.latest ?? {};
    return draft == null
      ? undefined
      : { date: draft.fromDate, revision: event?.revision ?? null, version: draft.version };
  }

  edit(change: Partial<EventFields>): void {
    if (this.#state.isPublishing) {
      return;
    }
    const fields = { ...this.#state.fields, ...change };
    if (change.rule !== undefined) {
      this.#chosen = this.#chosenAs(fields);
    }
    this.#edit(fields);
  }

  /**
   * Moves the event to another date, and its repeat with it. It always moves from where the repeat was
   * chosen, so a date that is only half typed does not wear "the last day" down to "the 3rd" on the way.
   */
  moveTo(date: IsoDate): void {
    const { fields, isPublishing, latest } = this.#state;
    if (isPublishing) {
      return;
    }
    const event = latest?.event ?? null;
    if (this.#chosen === undefined && event !== null) {
      const moved = date === event.fields.date ? {} : { date };
      const { rule } = withChanges(event.fields, event.originalDate, moved);
      this.#edit({ ...fields, date, rule });
      return;
    }
    const { date: before, from, rule } = this.#chosen ?? this.#chosenAs(fields);
    const isMoved = rule !== null && date !== before;
    this.#edit({
      ...fields,
      date,
      rule: isMoved ? formatRule(moveRule(readRule(rule), from, date)) : rule,
    });
  }

  /** Makes these changes for the date on screen, now that the event has lost the one they were for. */
  takeShownDate(): void {
    const { date: before, fields, latest } = this.#state;
    const event = latest?.event ?? null;
    if (event === null || before === null) {
      return;
    }
    this.#set({ date: event.originalDate });
    if (fields.rule !== null && repeatOf(fields, event) === undefined) {
      // A repeat chosen for the date that is gone, such as the 13th of every month, moves along.
      const rule = formatRule(moveRule(readRule(fields.rule), before, fields.date));
      this.edit({ rule });
    }
    this.#changed(0);
  }

  #edit(fields: EventFields): void {
    // Nothing is ready to publish without a name.
    this.#set({ fields, ready: this.#state.ready && fields.name.trim() !== "" });
    this.#changed(SAVE_AFTER_MS);
  }

  setReady(ready: boolean): void {
    this.#set({ ready });
    this.#changed(0);
  }

  /** Saves now what is not saved yet. Whether everything is stored afterwards. */
  async flush(): Promise<boolean> {
    this.#saveAfter(undefined);
    this.#running ??= this.#save().finally(() => {
      this.#running = undefined;
    });
    await this.#running;
    return this.isSettled;
  }

  /** Takes over what the server just said, keeping anything typed since. */
  adopt(latest: DraftAnswer): void {
    if (!this.#isUnsaved) {
      this.#replace(latest);
    } else if (latest.draft?.version === this.#state.latest?.draft?.version) {
      this.#rebase(latest);
      this.#changed(0);
    } else {
      this.#set({ newer: latest });
    }
  }

  /** Looks for a newer version, for someone coming back to an editor that was left open. */
  async refresh(): Promise<void> {
    const { latest } = this.#state;
    if (!this.isSettled || latest === null) {
      return;
    }
    try {
      const found = await this.#api.draft(this.id, latest.event?.originalDate);
      if (this.isSettled) {
        this.adopt(found);
      }
    } catch (error) {
      if (isGone(error)) {
        this.#set({ gone: true });
      }
    }
  }

  /**
   * Publishes what someone looked over, whatever this copy has learned since: the server refuses it when
   * the draft or the event has changed. Whether it did: not while something typed is still to be stored.
   * Nothing can be typed until the answer is here, because it would be neither published nor kept.
   */
  async publish(
    reviewed: Reviewed,
    { loseDates, scope }: Pick<PublishDraft, "loseDates" | "scope">,
  ): Promise<boolean> {
    this.#set({ isPublishing: true });
    try {
      if (!(await this.flush())) {
        return false;
      }
      await this.#api.publish(this.id, { ...reviewed, loseDates, scope });
      this.#finish();
      return true;
    } finally {
      this.#set({ isPublishing: false });
    }
  }

  /**
   * Throws the draft away, or only the version of it that someone was asked about: null when none was
   * stored by then. What went: the whole event if it was never published, or the changes to it. Undefined
   * when nothing did, because there is another version by now, or someone published it first.
   */
  async discard(asked?: string | null): Promise<"changes" | "event" | undefined> {
    const before = this.#state.latest?.event ?? null;
    await this.flush();
    const { draft = null, event = null } = this.#state.latest ?? {};
    const isPublished = event !== null && event.revision !== before?.revision;
    const isAnother = asked !== undefined && (draft?.version ?? null) !== asked;
    if (isAnother || (isPublished && (before === null || draft === null))) {
      return undefined;
    }
    if (draft !== null) {
      try {
        await this.#api.discardDraft(this.id, draft.version);
      } catch (error) {
        const current = currentOf(error);
        if (current !== undefined) {
          this.adopt(current);
        }
        throw error;
      }
    }
    this.#finish();
    return event === null ? "event" : "changes";
  }

  /** Nothing is left to do with it: it was published or thrown away. */
  #finish(): void {
    this.#saveAfter(undefined);
    this.#set({ isDone: true });
  }

  /** Settles a conflict: with the newer version, or with this person's work in its place. */
  resolve(keep: "mine" | "theirs"): void {
    const { date, latest, newer } = this.#state;
    if (newer === null) {
      return;
    }
    this.#set({ newer: null });
    if (keep === "theirs") {
      this.#replace(newer);
      this.#set({ saving: "saved" });
      return;
    }
    const event = latest?.event ?? null;
    if (event !== null && event.originalDate === date) {
      // Theirs may be for another date. This one stays for its own, on the event as it was opened.
      this.#set({ latest: { ...newer, event } });
    } else {
      this.#set({ date: dateOf(newer), latest: newer });
    }
    this.#changed(0);
  }

  #replace(latest: DraftAnswer): void {
    this.#chosen = this.#chosenIn(latest);
    this.#set({
      date: dateOf(latest),
      fields: fieldsOf(latest),
      latest,
      ready: latest.draft?.ready ?? false,
    });
  }

  /** Puts what was typed on the event as it is now, so that a field left alone follows the event. */
  #rebase(latest: DraftAnswer): void {
    const { fields, latest: before } = this.#state;
    const [from, to] = [before?.event ?? null, latest.event];
    this.#set({ date: dateOf(latest), latest });
    if (from === null || to === null) {
      return;
    }
    if (from.revision !== to.revision || from.originalDate !== to.originalDate) {
      const changes = changesBetween(from.fields, from.originalDate, fields);
      const next = withChanges(to.fields, to.originalDate, changes);
      this.#chosen = changes.rule === undefined ? undefined : this.#chosenAs(next);
      this.#set({ fields: next });
    }
  }

  #chosenIn(answer: DraftAnswer | null): ChosenRepeat | undefined {
    const isTheEvents =
      answer !== null && answer.event !== null && answer.draft?.changes.rule === undefined;
    return isTheEvents ? undefined : this.#chosenAs(this.#fieldsOf(answer), answer);
  }

  #chosenAs(fields: EventFields, answer = this.#state.latest): ChosenRepeat {
    const { date, rule } = fields;
    return { date, from: repeatOf(fields, answer?.event ?? null)?.from ?? date, rule };
  }

  #fieldsOf(answer: DraftAnswer | null): EventFields {
    return answer === null ? this.#blank : fieldsOf(answer);
  }

  get #isUnsaved(): boolean {
    const { date, fields, latest, ready } = this.#state;
    if (!isSame(fields, this.#fieldsOf(latest))) {
      return true;
    }
    // Only a draft can be ready, or for a date. A published event without changes has none.
    const draft = latest?.draft ?? null;
    return draft !== null && (draft.ready !== ready || draft.fromDate !== date);
  }

  #changed(after: number): void {
    const { fields, isDone, latest, newer } = this.#state;
    if (newer !== null || isDone) {
      return;
    }
    const problems = problemsIn(fields, latest?.event ?? null);
    if (problems.days || problems.until) {
      this.#saveAfter(undefined);
      this.#set({ saving: "blocked" });
      return;
    }
    const isUnsaved = this.#isUnsaved;
    this.#set({ saving: isUnsaved || this.#running !== undefined ? "saving" : "saved" });
    this.#saveAfter(isUnsaved ? after : undefined);
  }

  async #save(): Promise<void> {
    while (this.#isUnsaved && this.#state.newer === null && !this.#state.gone) {
      const { fields, latest: stored } = this.#state;
      const problems = problemsIn(fields, stored?.event ?? null);
      if (problems.days || problems.until) {
        this.#set({ saving: "blocked" });
        return;
      }
      this.#set({ saving: "saving" });
      try {
        const latest = await this.#store(this.#state);
        this.#unconfirmed = undefined;
        const isTyping = this.#state.fields !== fields;
        this.#rebase(latest);
        if (!isTyping) {
          // What is stored is what there is.
          this.#set({ fields: fieldsOf(latest) });
        }
        if (latest.draft === null) {
          this.#set({ ready: false });
        }
      } catch (error) {
        if (!(await this.#recover(error, fields))) {
          return;
        }
      }
    }
    if (!this.#isUnsaved) {
      this.#set({ saving: "saved" });
    }
  }

  #store(state: CopyState): Promise<DraftAnswer> {
    const { date, fields, latest, ready } = state;
    if (latest === null) {
      return this.#api.createDraft({ fields, id: this.id });
    }
    const { draft, event } = latest;
    // While the event has lost this date, it is shown on another one. What the draft changes stays a
    // change, even where that other date happens to say the same.
    const kept = isDateGone(state) ? Object.keys(draft?.changes ?? {}) : [];
    return this.#api.saveDraft(this.id, {
      changes:
        event === null
          ? fields
          : {
              ...Object.fromEntries(
                kept.map((field) => [field, fields[field as keyof EventFields]]),
              ),
              ...changesBetween(event.fields, event.originalDate, fields),
            },
      date,
      ready,
      revision: event?.revision ?? null,
      version: draft?.version ?? null,
    });
  }

  /** What to do about a save that was not accepted. Whether to go on saving. */
  async #recover(error: unknown, sent: EventFields): Promise<boolean> {
    const { latest } = this.#state;
    const current = currentOf(error);
    if (current !== undefined) {
      const theirs = fieldsOf(current);
      // Nobody else wrote anything when it says what this person started from, or what they sent: it was
      // published in the meantime, say, or an earlier save arrived after all. Carry on from there.
      const isKnown = [this.#fieldsOf(latest), sent, this.#unconfirmed].some(
        (fields) => fields !== undefined && isSame(fields, theirs),
      );
      this.#unconfirmed = undefined;
      if (isKnown) {
        this.#set({ date: dateOf(current), latest: current });
      } else {
        this.#set({ newer: current });
      }
      return isKnown;
    }
    if (isGone(error)) {
      if (latest !== null && latest.event === null) {
        // Someone deleted this draft while this person was still writing. Their work brings it back.
        try {
          this.#set({ latest: await this.#api.restoreDraft(this.id) });
          return true;
        } catch (failure) {
          if (!isGone(failure)) {
            return this.#recover(failure, sent);
          }
        }
      }
      this.#set({ gone: true, saving: "failed" });
      return false;
    }
    this.#set({ saving: "failed" });
    if (isTemporary(error)) {
      this.#unconfirmed = sent;
      this.#saveAfter(RETRY_AFTER_MS);
    }
    return false;
  }

  #saveAfter(milliseconds: number | undefined): void {
    clearTimeout(this.#timer);
    this.#timer =
      milliseconds === undefined ? undefined : setTimeout(() => void this.flush(), milliseconds);
  }

  #set(change: Partial<CopyState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}
