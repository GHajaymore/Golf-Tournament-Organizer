# Navigation: one "next", from set-up to Complete

> Added 2026-12-06 (navigation slice S1). Read this when your task touches: the lifecycle track, What's next, the status card, the Now press, Suspend play, the "Publish" words, or any screen that says what an event's next job is. Index: `CLAUDE.md`.

Ajay, 6 Dec 2026: "why do I have to find these issues when I have an expert team?" The track, What's next, the
status card and the buttons disagreed on one event. The team decided ONE function owns "next", and a sweep that
fails on any disagreement. This file is the model; the code is `src/lib/domain/event-next.ts`.

## The rule

`eventNext(input)` is pure (no directive, no clock, no I/O; every argument required). It takes the machine's
`TournamentStatus`, a set of facts, the club's day (`clubToday(zone)`, told, never read) and how the club writes a
day, and returns the phase, the stops, the one Now, the count, the one job, the lock line and whether Suspend play
is offered. Nothing in it re-judges a set-up step: the machine's `done`, `holds`, `missing`, its locks and its
`nextAction` are taken as they are. `services/event-next.ts` reads the rows (`eventNextFor`, request-cached;
`eventNextForMany`, batched).

Every surface READS it and works nothing out: the track, the folded strip, the Now press, What's next, the status
card, the chip, Suspend play. `next-has-one-owner.test.ts` refuses a second computation; `LEGACY_NEXT_READERS`
lists the files that still do, each with the slice that retires it, and may only shrink.

## Stored `live` means published

`Event.status` keeps `draft | live | completed`; there is no schema change. Stored `live` means PUBLISHED, not "being
played". What the secretary sees is derived, from the rounds and the club's day.

| Phase | When | Word |
| --- | --- | --- |
| `setting-up` | stored `draft`, a required stop before Publish is open | Setting up |
| `ready` | stored `draft`, every required stop before Publish is done | Ready to publish |
| `upcoming` | published, nothing played, the next round's day is after the club's today | Upcoming |
| `live` | published, and today is a day of play: an open round's set day, or a club day a score went in (`playDayOf`) | Live (· Suspended) |
| `between-rounds` | a round is played and golf is to come, and none of it is today; a round nobody closed offers Close Round N | Between rounds |
| `play-over` | the machine's play over, or every round's day has gone by and one is not closed ("Round 2 is still open", Close Round 2) | Play over |
| `results-final` | stored `completed`, a placing prize is not yet awarded | Results final |
| `complete` | stored `completed`, nothing left to award | Complete |

**Complete is a state, never a stop and never a button.** **Upcoming lasts until the club's own day:** it never says
"Live", never offers Suspend play (nor does any day that is not a day of play), and its job is a quiet wait ("Round 1 tees off Sat 12 Dec · nothing to do until
then"), the round's tee sheet if the second write of Publish failed, or, when a later round has no date, "Set Round N’s day"
(a link to that round on Rounds & formats; a round's day stays open after publishing until completion).

## The stops (`STOP_ORDER`, one table)

Set up: Event details, Rounds & formats, Entries (the closing date is the hinge: the draw waits for it), Flights
(optional; required for a flighted knockout), Prizes & side games (optional), Tee times & draw, **Publish to players**
(the last set-up stop, ONE press: the tournament goes live and every saved tee sheet goes out with it, except one where a player has no group, S4). A cup has its teams in place of the draw
(lineups are the day's work); a league has teams only when the machine asks them. Play: one stop per round the
machine lists. Finish: Make results final, then Winners & money (drawn only when something was offered).

Optional stops stay DRAWN, labelled Optional / Not used. The count shows both figures: "Set up · 5 of 5 done · 2
optional". A finished optional stop reads "Done · optional" (`stopWord`, `domain/lifecycle-words.ts`), so the stops that
say neither word are the ones the figure counts. A stop under a lock never reads To do: an optional one reads Not used, a required one Locked. A room's
label is `screenName(href)`, never typed in the rule.

Decided by the Golf Product Lead (6 Dec): "Check cards" sits INSIDE each round's close (a Round 1 NR or DQ is settled
before the cut), so it is not a stop; "Scores for handicap" is reserved, not drawn; the rename "Launch" to "Publish to
players" ships only with the one press (S4).

## The job, in order

1. Interrupts name their own stop: a dispute, approvals waiting, strokes owed, the guests' morning, a cup lineup.
2. Otherwise the first required stop not done, in `STOP_ORDER`.
3. At Complete, the quiet share line inside its window, else nothing (Reopen sits under More).

## The sweep

`one-answer-in-every-state.test.ts`: 4 families x 8 phases (31 cells). Part (a) holds `eventNext` to A1 to A7; part
(b) holds each surface as drawn TODAY to the same answer, and is `it.fails` while red (`RED_TODAY`). A slice that
wires a surface repoints its adapter, deletes its cells from `RED_TODAY` and lowers `EXPECTED_RED`; it is 0 by S6.

## Not built yet, said plainly

`teesChosen` (GP-2) is `null` until N9's fact exists; the cup lineup interrupt takes a `lineup` fact the service does
not read yet; `share` (#1401) is passed by S3. Check cards (`RoundEnding`) and Scores for handicap come after
Sat 12 Dec.

## On for good, one version (10 Dec 2026)

The Golf Product Lead's ruling, under Ajay's "no need to keep two different versions": the track, the strip and the lifecycle menu are
drawn for EVERY event, and there is no switch. `LIFECYCLE_STEPPER_ON` and `stepperShown` are deleted; the layout asks `eventNextFor` and
draws `trackFrom` whenever an event is open (a casual round has no track). The old set-up rail ("3 of 6 done") and the "How a tournament
runs" card are deleted: the track is the one count. Links are plain; only `?stepper=1&build=1` remains, the key for rooms still
"building" (`console-merges.ts`: a room is "building" or "on", never in production while building). Every room has ONE name, in the menu,
on its stop, as its page title and in the browser tab (`one-name-per-room.test.ts`): Home, Event details, Rounds & formats, Entries,
Flights, Prizes & side games, Tee times & draw, Results, Events, Seasons & honours. The Finish stop for paying out is named
**Winners & money** and lands on `/prizes#winners` (`WINNERS_DOOR`) with no redirect hop while that room is building. On a strip
narrower than 300px that holds a press, the strip's phase chip stands aside (the event bar says the phase), so the press keeps its words
at 320 (`the-folded-strip-fits-at-320.test.ts`).

## What S2 wired (the track, the strip and the Now press)

The track is a PROJECTION: `trackFrom(next, status)` (`lifecycle-track.ts`) arranges `eventNext` and decides nothing. It has three
**groups** (Set up, Play, Finish: what the stepper draws, with the count over the Now's group) and the menu's four **phases** (Set up, Tee
times, Play, Results: `lifecycleNav` is unchanged, and a stop's place is a function of its key, `menuPhaseOf`). `stepperOpenOn` is the event
home only; every other room, Event details included, gets ONE line of 48px at most (WA-28 part 1), with one exception: below 360px, when the phase chip and a long press cannot share a row, the strip takes a second row (96px at most, the chip above, the press a 48px target below). The phase is never hidden and the press is never cut. At 360px and wider it is always one line. The event bar is one line beside it
on a phone while the stepper is drawn (`.ecb-meta` hidden). A stop that is Not used, Locked, or this very room is not a link. Groups wrap on
a phone and every stop is at least 24px wide at 320 (B189, `stepper-stops-reach-24px-at-320.test.tsx`; it replaced #1362).

**One Now press** (`components/next/NowPress.tsx`) replaces `ShellLaunch`: it draws `job.door`, once per page, inside the stepper.
`nowPressDrawn` (`domain/now-press.ts`) says when: never for a quiet wait, never a link to the room it is in, never Make results final or
Reopen results (their dialogs are the status card's until S3 lifts them), and on the event home only for publishing while the new Home is
shown (the card holds every other button). It is disabled, with the archive's sentence, on a read-only archive. Its words for publishing
are the machine's (`nextAction.label`, "Publish to players", S4).
**An assistant reads an Organizer's job without its button** (14 Dec 2026): `shutTo` (`domain/shut-doors.ts`) asks the role, by the rule the
screen's own door asks (`SCREEN_ACCESS`), which of the track's addresses refuse this person. The press, the way out of a refused job and a
stop on the track are then words and not links. So are the rows of Home's two set-up lists, the event's ("Still to set up") and the club's
("Setting up your club"), by the same question (`doorsShutTo`). `nobody-is-sent-to-a-door-that-refuses-them.test.tsx`.

**Suspend play** is told the phase, not the machine's step: the layout passes `playStepFor(next)`, so Upcoming never offers it and
`play-status.ts` is untouched. The stepper words are `STATE_WORD`: Done, Now, To do, Optional, Not used, Locked, and "Needs you" for a refused Now.

Left for S3: the event home's `h1` ("<name> · <phase>", which the spec draws inside the stepper but the page owns), the status card's
buttons, What's next. While a round is being played nothing names the press: it says "It can be closed once the last match is finished"
(B139; only where the round has the tick that closes it, `closingTickShown`), and "Close Round 2" appears only as the job itself, once every card is in or every match is finished (18 Dec 2026).

**Four rules the two one-answer specs made plain (18 Dec 2026).** (1) While entries are open the job is a wait, and its one button is
the quiet **See entries**; Publish stays beside it as the second. (2) Where the track on Home holds Publish, the status card says the same
job in words; it is never silent. (3) A league's week and a cup's session are not asked for a tee sheet nobody saved
(`nextSheet.saved`); a saved sheet players cannot see is owed everywhere. (4) A week is a Week and a session a Session on every surface
(`roundOrWeekLabel`). Held by `the-state-says-one-thing.test.ts`.

## The desktop frame (RD-15, 14 Dec 2026)

Once any room is shown (`mergesShown`) and in a window over 820px, on EVERY organizer screen, the sidebar, the event bar and the strip
are replaced by ONE top bar (the club: its rooms, the guide, More) and ONE rail (the event: its name and phase, the Now, and every room in
the track's order). `shellNav` (`lib/nav-shell.ts`, server only) lays the track over the menu: a stop and the room it is done in are one
row, so the rail is the menu and the progress track at once and decides nothing. Every entry of `lifecycleNav` is in it exactly once
(`nav-shell.test.ts`). A locked or Not used row is still a link, because the rail is also the menu: its word says it is fixed, and the room says why. A Locked, Not used or Optional row is the word alone; To do, Needs you and Done keep their line.

- **Where it is drawn: everywhere, by exclusion** (the review of 14 Dec). The frame is the console's, not a room's, so a half-switched
  app never swaps whole frames from page to page. The top bar is on every organizer screen (`/print`, `/series`, `/guide` too) and the
  rail wherever an event is open; with no event the bar stands alone. Only a casual round (one screen) and a player keep the old sidebar,
  and any address named in `KEEPS_SIDEBAR` (`lib/shell-here.ts`, empty, address to reason: it only shrinks, and RD-36 deletes it with the
  sidebar). The browser asks the address (`shell/ConsoleFrame`, the layout is not drawn again between screens).
  `the-frame-says-it-once.test.tsx` draws the frame at EVERY page under `src/app/(app)`. While every room is "building" nobody has a
  frame, and no page is sent its script (`ConsoleFrameLazy`; its style sheet comes with every console page, see `docs/claude/design.md`,
  "A part loaded late brings no style sheet"). `/account` is outside the console layout and is not part of it.
- **Said once.** `shell.css` takes away what the frame says: the event bar, the strip and, on Home, the stepper's head, track and "Every
  step". The Home box keeps the Now and its press. The rail's own Now block stands aside on Home and in a room with a foot of its own
  **while that room is shown** (`docksShown`, `lib/domain/console-merges.ts`, worked by the layout from the rooms this request shows and handed
  to the frame; `roomSaysNext`, `lib/shell-here.ts`, asks it of the address, whole). A room switched off is drawn in its old look with no Dock, so the
  frame's Now says it there: each room's switch can be undone by itself (28 Dec 2026). **A room that gains a Dock names its address on its own line
  in `ROOMS` (`docks`)**; `the-frame-says-it-once.test.tsx` refuses a room that does not, and walks every combination of rooms that can ship, on the
  desktop and the phone), and on the club's own screens (Members, Courses, Seasons & honours, Club settings, the guide, More), where the rail keeps its rows and marks and asks for nothing. The Now offers Publish to players only when it can be pressed; a refused one is said on its row and on Home. The rail's head (the event, what is next) stays while the rooms scroll (a window 640px tall or more). `nowOn` (`domain/now-press.ts`) decides what the Now offers, for the strip, the Home box and the rail alike.
- **One place for notices**: the top of the page, under the bar. The suspended band sticks under it (`--sh-bar-height`).
- **Its colours** are the club's theme and the card's roles, given under `#club-theme .sh-frame`; `data-look="card"` stays the rooms' own.
- The club's own rooms with no event open (RD-17) are not changed by it. The phone has a frame of its own, below.

## The phone's frame (RD-16, 14 Dec 2026)

Where the desktop's frame is drawn, a window of 820px and under has one top bar and one foot in place of the lockup bar, the event bar, the
strip, the tab bar and the drawer. `phoneNav` (`lib/nav-phone.ts`, server only) is handed `shellNav`'s answer and only says which of its rows
stand at the thumb, so there is ONE list of rooms and doors: tabs and sheet together hold every room of the frame exactly once, and no
row is a room the person may not open (`nav-phone.test.ts`, every role, shape, family and stage).

- **The top bar**: one level up (a room's is Home; Home's and a club screen's is Events), the event with its phase and dates, which an
  Organizer presses to open another event. On the club's screens it names the club and no event.
- **The tabs**: Home, two rooms for where the event is, and More. The part is the track's own (`count.group`), except that a day of play is
  Play whatever the Now asks for (`tabGroupOf`). Set up: Entries, Tee times (a knockout's "The draw", a cup's Team cup, a league's Teams).
  Play: Score entry, Leaderboard (a knockout's Bracket, a cup's Team cup; a league's are This week and Score entry). Finish: Results,
  Winners. A room the person has not got is passed over for the next. With no event open, or the open one deleted elsewhere (`clubOnly`), they are the club's first rooms.
  This week and the Bracket are views of the new board and keep a row of their own (`nav-lifecycle.ts`, `stays`); which of two doors on one
  address is marked is `doorHere`'s answer, and which screens are the club's is `clubScreens`' (`lib/shell-here.ts`), for both frames.
- **The Now line**: one row over the tabs, and the row is the press. It is `RailNow` with `line`, so it offers what the rail and the strip
  offer (`nowOn`), and it is drawn only where there is something to press: not on Home, not in a room with a dock, not on the club's screens,
  not on a wait, and never a door that refuses the person reading it.
- **More** is a native dialog from the bottom of the window. Opening it adds one entry to the history, so the phone's Back shuts it; Escape,
  the cross and a press outside take the entry off again; a room opened from it takes its place. The stops that are no room of their own (a
  round, Publish, Make results final) are not in it: Home's track lists them, and the Now line presses a round's job or Publish when it is
  next. Make results final is pressed on Home. The second press of a double one on More does nothing: it would land on Sign out.
- **The dock** of a room stands on the tabs (`--r-tabs`, set by `phone.css`), and the old strip is hidden wherever the foot is drawn, so a
  room that has a dock has one thing that says what is next.
- **Off, nothing changes**: while every room is "building" the old bar, strip, tabs and drawer are drawn as they were, and no page is sent
  this frame's script (`PhoneFrameLazy`). Its style sheet is sent, and draws nothing until the frame is there.

## Wired in S3 (6 Dec 2026): What's next, the status card press and the home head

- **What's next** is one line per EVENT, `whatsNext({ events })` in `domain/needs-you-now.ts`, each line `nextLineOf` of that event's
  `eventNext(...).job` (never worked out there). A wait is a quiet line with no button. The OPEN event is not drawn (its job is its
  home's head and status card, so no line links to the page it is on). A complete event has no line, bar `share` (B32, absorbed):
  `resultsReadyShare(completedOn, today)` hands `eventNext` its `share` fact for seven club days.
- **A press door** (Publish to players, Make results final) on another event's line enters that event at `/dashboard?job=publish|final`
  and the status card opens that dialog on arrival (`LifecycleBar` `openJob`). Where the new Home is shown Publish is its Dock's, so the
  Dock opens the one Publish box and the card opens none (`HomeDock` `open`; both take the word off with `takeJobOffAddress`). `isJobScreen` is the one guard for every place a line may
  enter an event at (a room, `?round=`, `?job=publish|final`, a `#place`); it is what `enterTournament` asks.
  Since K7 piece H4 the same holds for Make results final: on the new Home the Dock presses its own on arrival (`?job=final`) and the
  status card, which presses no status move there, leaves the word on the address for it. Reopen and "End this event early…" are under
  More at the foot of Home's card (`HomeMore`), and what else waits is the card's own rows ("Also waiting", `HomeAlso`).
- **The status card's press** is `pressOf(eventNext.job, status.nextAction)` (`domain/next-press.ts`): a press door is the machine's own
  move in the machine's own words (Publish to players), a room is a link in the job's words, a wait is its line.
  **A draft with an interrupt pending** (entries awaiting approval, strokes owed): the interrupt's door is the ONE press ("Approve entries",
  "Give strokes"); Publish stays one press away as the SECONDARY offer (`eventNext.launchOffered`, the stepper's `LaunchOffer`), never
  the primary. `eventNext` owns "offer Publish": `job.door = press publish` means Publish IS the one press, `launchOffered` means it is
  offered beside an earlier job, and `pressOf` never draws Publish over an interrupt (Golf Product Lead ruling, 6 Dec 2026). The guests'
  morning ("Guests arriving today?") belongs to a published event: a draft raises none. The refusal to publish with nobody confirmed also
  names approving the entries waiting, so it never sends a secretary with entries waiting to add players.
  Between rounds the board's round is the one just closed, so its cards are not "play under way" (the next round's tee sheet is the job).
  A completed event keeps its quiet Reopen. The lock line is `eventNext.lockLine`, not "Setup locked".
- **The home's head** is "<event name> · <phaseWord>".
- Still the old way until S2 and S6: the track, the context bar's chip (the card's chip is the machine's, which `expectTournamentSays`
  holds equal to the bar's), `tournamentJob` and `openTournamentJob` (deprecated, kept for their legacy readers).

