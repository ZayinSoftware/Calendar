# 0001: An event is one record, made of parts, single dates, and one draft

- Status: Accepted; point 8, and deleting published events in points 1, 3, 7, and 9, superseded by
  [0003](0003-a-published-event-is-cancelled-not-deleted.md)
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
7. **A schedule is only ever written under the event's lock.** Publishing, cancelling, deleting, and
   restoring each run in one transaction, which:
   1. locks the event's row;
   2. reads the event, its parts, and its single dates after it has the lock, never before;
   3. refuses the change if the event is not at the revision the person saw;
   4. works out the new parts, and refuses to write any two that overlap and are not deleted;
   5. writes the parts, the single dates, the first and last day they touch, and the next revision.

   Two people who change one event therefore take turns, and the second is refused. The table itself
   refuses two parts that start on the same date. It cannot refuse every overlap: PostgreSQL would need
   the `btree_gist` extension for that, and adding one to the shared database is not a module's
   decision.
8. **Cancel and delete are different.** A cancelled date stays on the calendar, crossed out. A deleted
   one is gone from it, but its row stays, marked with the revision that deleted it.
   - Undo restores exactly what one deletion removed, and only while that deletion is the last thing that
     happened to the event. So it never meets a part that was made since.
   - A part is named by its event, its first date, and the revision that deleted it, if one did. A
     deleted part therefore never stands in the way of a later part on the same date, and none replaces
     it.
   - A single date has one row. When a new schedule no longer has that date, or moves the open date onto
     it, that row goes, deleted or not.
   - Events and parts are not purged until Ekklesia decides how long a deleted resource stays recoverable
     (DESIGN §27).
9. **Three permissions, each including the one before.** `calendar.events.read` sees published events.
   `calendar.events.write` also sees and changes drafts, including a draft of changes to a published
   event. `calendar.events.publish` also publishes, and cancels, deletes, or restores published events.
   Drafts have their own routes behind `write`, so a reader's browser never receives one.
10. **No event records who changed it.** Modules cannot write to the platform's security audit yet, and
   Calendar stores no account identifiers of its own in the meantime.

## Consequences

- Reading a month reads each event's parts and single dates and works out the dates
  ([0002](0002-church-time-and-repeats.md)). Nothing is generated ahead.
- An event split many times has many parts. That is the honest record of what happened, and it maps to
  one iCalendar entry per part when Calendar gets a calendar link.
- Whatever changes a schedule is tested with two writers at once, against a PostgreSQL that really runs
  two transactions.
- Two people cannot edit the same draft at once without the second one being told. Combining their edits
  is Ekklesia's open design work, not something to invent here.
