# 0001: An event is one record, made of parts, single dates, and one draft

- Status: Accepted
- Date: 2026-12-26
- Related: [0002](0002-church-time-and-repeats.md); Ekklesia DESIGN §2.8 (save as you go, publish
  deliberately), §15.2 (one event model), §15.3 (recurring editing); Ekklesia PRINCIPLES §13

## Context

A church's calendar holds one-time events and events that repeat for years. People change one date, or
"this and following", or every date, and later change it again. Other modules will want to point at one
date of one event: a screen, a sign-up, a volunteer schedule. Staff also prepare changes that nobody
else should see until they are published.

Two shapes were rejected:

- **One row per date.** "Never ends" would need endless rows, and changing every date would rewrite
  them all.
- **A new event for "this and following".** Everything that points at the event would then point at the
  wrong half, and "all events" could no longer reach both halves.

## Decision

1. **One event, one id, for good.** An event is `draft` (never published), `published`, or `deleted`.
   Splitting, moving, cancelling, and repeating never change its id.
2. **An event has one or more parts.** A part is a stretch of dates with one schedule and one set of
   details: name, times, place, who can see it, and description. "This and following" ends one part
   and starts the next. Parts never share a date and never overlap.
3. **One date's differences are their own row**, keyed by the event and the date the schedule gave it:
   cancelled, deleted, or only the fields that differ. An event falls at most once on a schedule date,
   so **event id plus original date names one occurrence for good**, even after that date is moved.
4. **A change carries only the fields that changed.** Publishing applies them to *this event*, *this and
   following events*, or *all events*, in one transaction. The date, the times (all day, start, and
   length together), and the repeat rule are each one field.
   - Changes made to a single date survive a later change to all events. They are dropped only when the
     new schedule no longer has that date, and the publisher sees those dates first.
   - The date the editor was opened from is the exception: its own version of a changed field gives way,
     so the date shows what was just typed.
   - *This event* is not offered when the repeat rule itself changed.
5. **Each event has at most one draft, shared by everyone who may write.** It holds the changed fields,
   the date they were opened from, the event revision they started from, and whether the draft is
   marked ready to publish. Every save gets a new version. A save or a publish names the version it
   saw; if that is no longer the newest, it is refused and the newer draft is returned. Nothing newer
   is ever overwritten, and nobody publishes something they have not seen.
6. **An event has a revision, raised by every published change.** Publishing names the revision on the
   publisher's screen, and is refused with the newer event when it has moved.
7. **Cancel and delete are different.** A cancelled date stays on the calendar, crossed out. A deleted
   one is gone from it, but its rows stay, marked with the revision that deleted them, so Undo restores
   exactly what that deletion removed. Nothing is purged until Ekklesia decides how long a deleted
   resource stays recoverable (DESIGN §27).
8. **Three permissions, each including the one before.** `calendar.events.read` sees published events.
   `calendar.events.write` also sees and changes drafts, including a draft of changes to a published
   event. `calendar.events.publish` also publishes, and cancels, deletes, or restores published events.
   Drafts have their own routes behind `write`, so a reader's browser never receives one.
9. **No event records who changed it.** Modules cannot write to the platform's security audit yet, and
   Calendar stores no account identifiers of its own in the meantime.

## Consequences

- Reading a month reads each event's parts and single dates and works out the dates
  ([0002](0002-church-time-and-repeats.md)). Nothing is generated ahead.
- An event split many times has many parts. That is the honest record of what happened, and it maps to
  one iCalendar entry per part when Calendar gets a calendar link.
- Two people cannot edit the same draft at once without the second one being told. Combining their edits
  is Ekklesia's open design work, not something to invent here.
