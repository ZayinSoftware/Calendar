# 0002: Events keep the church's own clock time, and repeats are worked out when read

- Status: Accepted
- Date: 2026-12-26
- Related: [0001](0001-events-parts-dates-and-drafts.md);
  [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545) (iCalendar);
  [Ekklesia #338](https://github.com/ZayinSoftware/Ekklesia/issues/338) (one church time zone)

## Context

"Youth Night is at 7 PM" is a statement about the clock on the church's wall. It stays true when the
clocks change, and when someone corrects the church's time zone. An exact moment stored in the database
would break it both times.

Repeating events also have odd cases: the 31st, 29 February, the fifth Friday, and the two nights a
year when the clocks change. Phones and other calendars have to agree with Calendar about them.

## Decision

1. **Store the date and the clock time, with no offset and no zone.** Exact moments are worked out from
   the church's time zone when something needs one, such as whether an event is over.
2. **The church's time zone is one setting.** Until Ekklesia offers it to every module (#338), Calendar
   declares its own `timezone`, with the same key, format, and default as Signage's. A name the runtime
   does not know never stops the platform from starting. Calendar then uses UTC to decide what is over,
   and says so on its pages. Every event still shows its own clock time.
3. **A length is clock time too**, in minutes: an event from 10 PM to 1 AM ends at 1 AM on the wall, on
   every date. A timed event is shorter than a day; one that ends before it starts ends the next day.
   An all-day event lasts whole days.
4. **Repeat rules work on dates alone**, and the time is added afterwards.
5. **A rule is stored as a small part of iCalendar's `RRULE`**, in one fixed spelling:

   | Repeats | Stored as |
   | --- | --- |
   | Every *n* days | `FREQ=DAILY` |
   | Every *n* weeks, on some weekdays | `FREQ=WEEKLY;BYDAY=SU,WE;WKST=SU` |
   | Every *n* months, on a day or the last day | `FREQ=MONTHLY;BYMONTHDAY=31`, `BYMONTHDAY=-1` |
   | Every *n* months, on the first to fifth or last weekday | `FREQ=MONTHLY;BYDAY=1FR`, `BYDAY=-1FR` |
   | Every *n* years, on a date | `FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24` |
   | Every *n* years, on the first to fifth or last weekday of a month | `FREQ=YEARLY;BYMONTH=11;BYDAY=4TH` |

   `INTERVAL` is left out when it is 1. `UNTIL` is a date, and `COUNT` a number of times; a rule has at
   most one of them. Weeks start on Sunday, as the month view shows them, which decides what "every two
   weeks on Sunday and Wednesday" means. The first date of a rule is always one of its dates.
6. **Odd cases follow RFC 5545.** A date that does not exist is skipped: the 31st in a short month, 29
   February outside a leap year, a fifth Friday a month does not have. A clock time that the spring
   change skips uses the offset from before the change, and one that happens twice means the first.
7. **An event ends at its end time on the clock**, found the way point 6 finds a start, with one
   exception. When its start is a time the spring change skips, it keeps its length from where it really
   starts: 2:30 to 3:00 AM that night runs from 3:30 to 4:00. So an event with a length always ends after
   it starts.
   - An event that runs across a change takes an hour more or less than on other nights. 11 PM to 4 AM is
     four hours when the clocks go forward, and still ends at 4 AM.
   - An all-day event runs from midnight on its first day to midnight after its last.
   - Which days an event touches comes from its dates and clock times alone, never from exact moments.
   - One function gives an event's exact start and end, and everything that needs either uses it.
8. **Dates are worked out when they are read**, for at most 62 days in one request. An event that never
   ends costs no more than one that does.
9. **The date engine is Calendar's own.** `rrule` was last published in 2023, and `rrule-temporal` needs
   JavaScript's `Temporal`, which the platform's Node.js does not include. Tests compare the engine with
   `rrule-temporal` over many generated rules, so its answers are checked against someone else's.

## Consequences

- Changing the time zone setting moves no event. Every event keeps its clock time.
- A calendar link will need the time zone beside each time, and `UNTIL` written as a moment for a timed
  event. The rest of a stored rule is already iCalendar's.
- iCalendar gives every date of a repeating event with an end time the same exact length
  ([RFC 5545](https://www.rfc-editor.org/rfc/rfc5545) §3.8.5.3). The few dates that run across a clock
  change will need entries of their own in a calendar link, with the start and end point 7 gives them.
- An event that starts at a skipped or repeated clock time has a defined moment, and shows the clock
  time that was typed.
