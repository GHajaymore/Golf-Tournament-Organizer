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


## Clock helpers are never given `undefined` for the locale (S5, 11 Dec 2026)

`formatClock(at, undefined, ...)` asks the DEVICE for its language, the same fault as `toLocaleTimeString()`. The pace panel, the guest waiting card and the suspend-play banner did it, and the last two drew the phone's zone as well. Each now takes the club's locale (`formattingForEvent(...).locale`) and zone (`zoneOfEvent`) from its server half; where there is no club (the new-sign-in email) it passes `DEFAULT_LOCALE`. `no-hardcoded-locale.test.ts` refuses the spelling; `the-three-clocks-ask-the-club.test.tsx` renders each from a club far from the machine.

## The event's days move its rounds (12 Dec 2026)

An event's first and last day, and a round's `playedOn`, are calendar days in the club's place. Moving an event moved neither its sentence (`Event.dates`, sent by the browser) nor its rounds, so after a rain-out every phone still said the old day. Both Saves now go through `eventDaysToSave`: the sentence is written from the stored days, and the rounds move by the same whole number of days (`addDays`, never milliseconds) when the WHOLE event moved (both its days, by the same number), all of them sat inside the old days and none has a result or is closed. One day changed alone (a first day put right, a day added or taken off) moves no round. A league's weeks are never moved, the whole season moved or not (`leagueOf`): each has its own day, and its own day for sign-up to close. A round left outside is named beside the press. The event and its rounds are written in ONE transaction (`keep`), and the field gets ONE notice however many rounds moved (`roundsMovedNotice`).

## A free plan's deletion day is the club's day (P1, Golf Product Lead, 22 Dec 2026)

A Par tournament first played on the club's day D is there for the whole of D+13 and is deleted at the club's midnight that begins D+14; completed on the club's day C, it is kept through the whole of C+15 and deleted on C+16, the day its home names ("Completed and read-only. Deleted on …"). Both instants are `clubDayBegins(zone, day)` (`club-clock.ts`), the club's own midnight: never fourteen or fifteen times 24 hours, and never midnight in London. A clock stamped before the cure (mid-day) is read by `parDeletionBegins` as the start of the club's NEXT day, by the sweep and by every sentence that names the day, so the two cannot disagree and the cure only ever keeps a tournament longer.

A casual round's expiry is still an INSTANT (`expiryFrom`): its day runs from the later of set-up and the last score that reached the club (`scoreReachedTheRound`, `services/casual-day.ts`, asked by every scoring door).
