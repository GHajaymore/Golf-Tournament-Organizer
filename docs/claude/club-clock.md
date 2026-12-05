# The club's clock

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: any date, deadline, "today", time zone, E2E_TZ. Index: `CLAUDE.md`.

## The club's clock: "today" is asked of the club, never of the server

A deadline is a DAY, and a day belongs to a place. Until 2026-10-11 the day was whatever the
server's clock said — UTC in production — so a club in New York whose entries "close on the
12th" stopped taking them at 8pm on the 12th, and a club in Sydney saw Saturday's 8am round as
"tomorrow" until eleven on Saturday morning. Every test was green over it for a year, because
every test ran the server and the club on ONE machine: one clock, one zone, in CI both UTC.

- `Organization.timeZone` is an IANA name, or `""` for a club that has not said (it then keeps
  the server's day). A club with none takes its organizer's device zone the first time they
  open the console (`ClubClockAdopter` → `adoptClubTimeZone`, which never overwrites); Club
  settings shows it, with the time at the club, and changes it.
- `src/lib/domain/club-clock.ts` is the rule: `clubToday(zone)` and `clubDay(zone)`. On the
  server, get the zone through `state.today` / `state.timeZone` on the event state, or
  `clubDayForEvent(eventId)` from `src/lib/services/club-clock.ts`.
- **The day helpers have no clock of their own.** `todayIso`, `deadlinePassed`, `deadlineState`,
  `playerMayChange` and `registrationStatus` must be TOLD the day; the compiler refuses a call
  that leaves it out, and `the-server-asks-the-club-what-day-it-is.test.ts` refuses one that
  hands over `new Date()`. An INSTANT (a timestamp, an expiry, "3 minutes ago") is the same
  everywhere and is still read straight off the server's clock.
- `clubDay(zone)` is the club's day at noon by this machine's clock, so that a helper's own
  `getDate()` reads the club's date. It is NOT the present instant — never compare it with a
  stored timestamp.

**The tournament's day is the venue's (P25, 5 Dec 2026).** A tournament played away keeps the clock of the place it is
played. `Event.timeZone` is an IANA name, or `""` for the club's own (migration `A051_event_time_zone`); the secretary
says it on the event's settings, under More, "Played in another time zone?" (`setEventTimeZone`, staff only, refuses a
non-zone with `isTimeZone`). ONE resolver, `eventZone(event)` in `domain/club-clock.ts` (the event's zone when it is a
zone, else the club's, else `""`), read on the server as `zoneOfEvent(eventId)` / `state.timeZone` / `todayForEvent`;
a stored value that is not a zone falls through to the club's. Why: a tee time is a time AT THE VENUE (Rule 5.3a), so
a New York club playing in Scotland read a noon first tee as 07:00 (every group "not begun", a player movable out of a
group already out) and a west-coast club in Japan saw Saturday's round as "tomorrow" until about 08:00. A copy of an
event carries the zone (`CLONED_EVENT_FIELDS`): the same trip next year is at the same venue. Club-level things stay on the CLUB's zone: a club calendar's
header, an archive's "until", a course card's "checked on", the day a tournament was created.
`the-tournaments-day-is-the-venues.test.ts` refuses a file that reads `organization.timeZone` for an event-scoped
decision (its list holds the club-level readers, with reasons); `an-away-tournament-keeps-the-venues-clock.audit.test.ts`
holds the value with a club and a venue on different calendar days at any hour (Pago Pago and Kiritimati). Owed:
`club-events.ts` (:391, :524) and `registration.ts` (:94) still read the club's zone.

**`E2E_TZ` is how a test reaches the state production is always in.** `E2E_TZ=Pacific/Auckland`
puts the browser in Auckland (`playwright.config.ts`, and `e2e/coverage.ts` for a context a spec
makes itself) AND the seeded club (`scripts/seed-club.mjs` counts its dates from Auckland's
today), while the server stays where it is. Without it the walk cannot tell a server that asks
the club from one that asks itself. The audit test picks its zone by the hour — Kiritimati or
Pago Pago, whichever is on another calendar day right now — and reports the other direction as
SKIPPED rather than passed.

## Moved from CLAUDE.md (20 Nov 2026): The club's clock

A deadline is a DAY and a day belongs to a place. `Organization.timeZone` is an IANA name (or `""` = keep
the server's day). `src/lib/domain/club-clock.ts` is the rule: `clubToday(zone)`, `clubDay(zone)`; on the
server get the zone through `state.today` / `state.timeZone`, or `clubDayForEvent(eventId)`. The day helpers
(`todayIso`, `deadlinePassed`, `deadlineState`, `playerMayChange`, `registrationStatus`) must be TOLD the
day; never hand them `new Date()`. An INSTANT (timestamp, expiry, "3 minutes ago") is still the server's
clock; `clubDay(zone)` is NOT an instant — never compare it with a stored timestamp. **`E2E_TZ`**
(`E2E_TZ=Pacific/Auckland`) puts the browser AND the seeded club in another zone while the server stays
put — the only way a walk tells a server that asks the club from one that asks itself. Dates the app writes
go through `date-words.ts`; amounts typed in a club's language are read with `minorUnitsFrom` /
`decimalPoint` (see the index). Long form: `docs/claude/club-clock.md`, `docs/claude/dates-and-figures.md`.

