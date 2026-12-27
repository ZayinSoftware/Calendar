# 0003: A published event is cancelled, never deleted

- Status: Accepted
- Date: 2026-12-27
- Supersedes: [0001](0001-events-parts-dates-and-drafts.md) point 8, and what its points 1, 3, 7, and 9
  say about deleting and restoring published events
- Related: Ekklesia DESIGN §15.5 (ZayinSoftware/Ekklesia#382)

## Context

ADR 0001 let someone with Publish either cancel or delete a published event, or some of its dates. People
make plans around what a church publishes. An event that is simply gone tells them nothing, while one
that is crossed out tells them not to come.

## Decision

1. **Once an event has been published, it can only be cancelled.** That holds for the whole event, for
   this date and the following ones, and for one date alone, whether the event is public or internal.
   What is cancelled stays on the calendar, crossed out, and can be brought back.
2. **An event that was never published can be deleted**, by anyone with Write, and Undo brings it back.
   So can a draft of changes to a published event: the event itself stays as it is.
3. **The server decides this, not the page.** No route deletes a published event or any of its dates, and
   the table refuses to mark a published event as deleted.
4. **Changing a schedule is still an ordinary change.** When a repeat is made to end earlier, or to fall on
   other days, the dates it no longer has leave the calendar. Otherwise a weekly event with no end would
   stay crossed out, every week, for good. Someone who wants people to see that dates are off cancels
   them.

## Consequences

- An event published by mistake can be corrected or cancelled, but not removed.
- Published parts and dates are never marked as deleted, so ADR 0001's rules for that, and for undoing it,
  are gone from the code.
- The `deleted_in` columns stay in the two tables, always null. Dropping a column is a destructive
  migration, which Ekklesia runs only with an operator's approval (its ADR 0009). That is too much to ask
  of every church for two empty columns.
