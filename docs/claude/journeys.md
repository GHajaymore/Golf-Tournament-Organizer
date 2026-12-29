# Journeys: measured, and held by a ratchet

> Read this when your task touches a journey spec (`e2e/secretary-first-event.spec.ts`, `e2e/player-journey.spec.ts`), `e2e/journey.ts`, `e2e/journey-budgets.ts`, or when a `JOURNEY-BREACH` line turns CI red. Index: `CLAUDE.md`.

Ajay, 14 Nov 2026: "I am keep telling to simplify the things while setting up or as a player", and "but still provide the full richer experience and functionality". Asked five times since 5 Oct. So the journeys a club and a player walk are measured in CI on every pull request, and a change that makes one longer fails. This is work plan row 0b. The budgets are Fable's (`journey-budgets.md`, 14 Nov), reviewed by the Principal Engineer.

## The journeys

| | Name | Walk |
|---|---|---|
| J1 | `secretary-first-event` | Sign up as a club → first tournament, on the screen the code lands on → entry link, opened by somebody else |
| J2 | `secretary-playable-event` | J1's sign-up and create → eight members by CSV on Entries, where the create lands → date and catalogue course → the round → Publish to players on Tee times & draw (the draw on the screen goes out with it) → a member sees their tee time on Today. **The ten-minute promise is held here.** With the redesign shown: `secretary-playable-event@redesign` (below) |
| J3 | `secretary-copy-last-event` | Copy last event from the home with a new first day → Entries → the new link, opened |
| J4 | `player-member` | Signed in: Today → card → hole 1 → Board |
| J4b | `player-member-signed-out` | The app's link on a new browser → log in → Today → card → hole 1 → Board |
| J5 | `player-card-18` | A realistic 88 on one bar of signal (saves held 2 s), certified, then the final standing; 0 choosers |
| J6 | `player-guest` | The personal player link → Open my card → Today → card → hole 1 → Board |
| J7 | `guest-enters-by-poster` | The poster's QR (the sign-up link) → Enter as a guest → a name → Ask to play → the waiting screen. 2 presses, 10 characters; the design's "4 presses" counts the phone's own scan and open, which the counter records as a note (`e2e/guest-entry-the-guests-path.spec.ts`). Desk-counted until the first CI `JOURNEY` line confirms it |
| J8 | `secretary-standard-setup` | THE UNDER-TEN PROOF (U0, 8 Dec 2026; Ajay asked QA to prove a standard set-up takes under 10 clicks). An existing club, signed in, its members on file: Create tournament on Home → the club's roster on Entries, in one press → the standard tees on Event → Publish to players on Tee times & draw, which sends the Random draw on the screen. Customises nothing. `e2e/standard-setup-under-ten.spec.ts`, on the PR shards (desktop, phone, 320 px), WebKit in a round's iPhone layer, and the far zone and six countries in a round and the nightly. Counted twice (the walk, and a second counter in the page that must agree; a date's box is a press and a box) and the event it made is checked in the same test: every player timed, the standard tees and 95%, playing handicaps against the Rules worked by hand, the closing date, a score on the board, the locks and a ninth player answered in words. A low count on a wrong event fails. **Held per project** (`ceilingByProject`, QA gate of #1577): unmeasured until CI's first run prints its JOURNEY lines, then written with the run id and sha and held both ways. **The ≤9 goal is the claim gate's**, not a ceiling's: `standardSetupClaim()` quotes the most presses of any project, only when measured, at most 9 (`STANDARD_SETUP_CLAIM_PRESSES`) and with no known finding open (`STANDARD_SETUP_KNOWN`: none today; Q5, the closing date the old create left empty, is kept by the Save that gives the event its first day since 18 Dec; an exact expected-red that expires). With the redesign shown: `secretary-standard-setup@redesign`, the headline, target 5. Ceilings: redesign 5 at a desk and on a phone since Home draws the create and the roster goes in with one press (20 Dec 2026, desk-counted; 7 and 8 before it); the screens as they are 15 and 18 |
| J8b | `secretary-run-day` | THE RUN DAY, on today's screens (GPL item 2, 9 Dec 2026). A launched club medal, eight invented players, six cards already in: Open score entry → the last two paper cards typed in on the full card → back to the dashboard → Close Round 1 and its confirm. Target 7 presses, 2 screens. A card's 18 hole figures are counted apart (`JOURNEY-HOLES`), not as presses. `e2e/secretary-run-day.spec.ts` |
| J9 | `secretary-finish` | THE FINISH, on today's screens: Make results final and its confirm → Award prizes → the winner and the runner-up chosen; the event then reads finished. Target 4 presses, 2 screens, 0 returns. A step with nowhere to go (Award prizes arriving at no winner list, NAV-3) stops the walk and fails in a sentence naming the screen; it is never passed by leaving the step out. Same spec |

**J8b and J9 are UNMEASURED until CI's first run.** Their `ceilingByProject` is `null` (`e2e/journey-budgets.ts`): the run prints `JOURNEY` and `JOURNEY-UNMEASURED` lines per project, which are written there with the run id and sha, and from then on the ratchet holds both ways. The desk counts beside them (9 and 5) are reference only. The figures are the first measure on the screens as they are, so S5, NAV-2 and C4 arrive with a measured "before" and lower ceilings of their own. (J8 in the table above is the standard set-up; this walk is J8b so as not to rename it.)

**Through the redesign's create (R5, behind the Events switch).** `secretary-first-event@redesign` walks J1 through the one create (`src/components/create/CreateEvent.tsx`, three questions each already answered): the kind, the first day and the course are not pressed and the name is not typed, so it is 6 presses, 5 boxes and 112 characters over the same 3 screens, desk-counted until CI's first JOURNEY line confirms it (`e2e/journey-budgets.ts`). It is walked in build mode (`?stepper=1&build=1`) by opening the preview's address of `/choose` on the screen the sign-up landed on, which is the same path and so not a visit. J2's `@redesign` key is R10b's; `secretary-copy-last-event@redesign` is J3's own ceiling with the redesign shown (R5b).

**J2 through the redesign (R10b's key, 5 Dec 2026).** `secretary-playable-event@redesign` walks J2 with every new room shown: the one create (the day, Round 1 on it and how it is scored already answered), the members' file on Entries, the course from the catalogue on Event, then **Publish to players pressed on Tee times & draw** (no Home visit: while `home` is shown the dashboard's card draws no press), which saves the draw on the screen and sends it, and a member's tee time on Today. Rounds & formats is not visited (the create's round is already dated and played off handicap; the spec reads that from the rows). 12 presses, 5 screens over 5 visits, 7 boxes, 121 characters, against J2's 15 · 6 · 6 · 10 · 154; desk-counted until CI's first JOURNEY line confirms it. Moved by the menu, whose links carry `?stepper=1` alone while the keys are "building", so the spec reopens the screen a press landed on at its build address (`keepTheBuildPreview`): the same path, so neither a visit nor a press. The box is asserted to say that the draw on the screen is saved first and that Round 1's times go out.

**Publish to players in one press (S4, 12 Dec 2026).** Launching, "Save & publish" and "Publish the tee sheet" were three jobs and, on the plain walks, a trip to Home between them. Now the press and its confirm on Tee times & draw do all three (`e2e/publish-from-tee-times.ts`, the one helper every set-up walk presses it through). Ceilings came down in the same change: J2 19 → 16 (Home no longer visited: 7 screens → 6), J2@redesign 14 → 12, the standard set-up 20 → 17 at a desk and 25 → 21 on a phone (its one return gone), its redesign 12 → 10 and 15 → 13. Worked out from the measured figures; CI's JOURNEY lines confirm them.

**The whole roster in one press, Create tournament on Home, a single round already chosen (20 Dec 2026, row 5 of the journey decision of 18 Dec).** Three presses went. The whole roster goes into the field with one press on Entries, where it was Select all and then Add (`addWholeRosterToEvent`; who goes in is `planWholeRoster`, `src/lib/domain/roster-entry.ts`). Home has Create tournament: with nothing on at the club the redesign's one create is drawn there, otherwise it is a link to the form on Events. A single round is already chosen on the two older forms (`shapeToOpenOn`). Ceilings came down in the same change: the standard set-up 17 → 15 at a desk and 21 → 18 on a phone, its redesign 7 → 5 and 8 → 5 over three screens, J1 7 → 6, J2 16 → 15. The five are Create tournament, the roster, Tee times & draw, Publish to players and its confirm. A club that already has an event on makes its next one on Events, which is one press more.

**The stepper is on for good (10 Dec 2026).** The plain keys walk every journey with the track, the one-line strip and the lifecycle menu drawn, because there is no other version (`docs/navigation.md`). Their ceilings were not raised when the switch went: the next round re-measures them, and a press the stepper adds is a finding for the Golf Product Lead, never a new ceiling (A6 of the ruling).

**Event-first (Cut A, Ajay 15 Nov 2026).** No journey asks for the members list before the first event. A club is asked for it at the draw (the Tee sheet, when nobody has entered and the club's list is empty: Import members, or Add a player) and offered it on Entries ("Import members", in the "Add from the club roster" card). Whatever is added there lands on Members, so nothing is typed twice. A change that puts a members step back before the first event fails J1 and J2 over their ceilings.

**J1 and J2 on the new rooms, once they are on for everybody (UI/UX Lead, 28 Dec 2026).** The plain keys are walked at the address everybody has, so the day `CONSOLE_SCREENS` turns a room on they walk the new one. They are held there too, to the same presses: 6 for J1 and 15 for J2. J2 is one screen shorter, because the create makes Round 1 and says so before the press, so the walk goes from Event details straight to Tee times & draw; and one box shorter, because a one-day event is not asked its last day. Only those figures are written (`onTheNewRooms` in `journey-budgets.ts`), none above the ceiling beside it (`newRoomsCeiling`, held by `journey-counter.test.ts`). Which rooms a walk must meet is told by the switch (`faceDrawn`), never picked up from the page. Measured at a desk: J2 15 presses, 5 screens, 9 boxes, 154 characters, 92 s.

## What is counted (`e2e/journey.ts`)

| Figure | Meaning |
|---|---|
| screens | Distinct paths, reached by a full load or a client-side route change. Query and hash do not count. |
| visits | Paths in the order they were stood on. Where a walk begins on a page already open, that page writing its own address again before the first press (the router does, as it wakes) is not a visit. |
| returns | Visits minus screens: being sent back to a screen already left. |
| presses | Each press, including those a helper makes for the person. A helper counts through the walk (`verifyByCode(page, email, walk)`), never as a number written beside it. |
| boxes | Typed into, a date picked, a file chosen. |
| chars | Characters typed. The text is the journey spec's own, and its mark carries `projectTag` (5 characters), so the count is the same in every project. |
| seconds | At the panel's pace: 3 s reading before each press, 200 ms a character. The test's own waits (`walk.settle()`, at most 5 s) are off the clock. |

Each journey prints one machine-readable `JOURNEY {…}` line with its ceiling and target beside it. It then prints one `JOURNEY-STEP` line per step, giving the time, the screen and what was pressed. The persona panel reads these lines.

No press may depend on timing. Where the app moves on by itself (the card after a tap, the log-in to Today), the spec waits for it and fails with a sentence. It never presses something to help a slow run along.

## The ratchet (`e2e/journey-budgets.ts`)

Every journey has a **ceiling**: the measured figure for every count, and seconds where the panel set one. It also has a **target**: where the panel wants it, and the cut that gets it there. Targets are printed, never asserted.

**Over a ceiling fails.** The message names the journey, the figure, the ceiling and the file.

- Take the added step out.
- If it is truly needed, remove another step of the same kind elsewhere in the same journey. A trade within one figure passes (one press in, one press out).
- A trade across figures fails (one screen more for two presses fewer).
- A ceiling is raised only with a **named ruling** (who, when) written beside it in `journey-budgets.ts`.

**Under a ceiling fails too.** The counts are deterministic, so the ceiling is exactly the journey. The pull request that shortens a journey lowers its ceiling to the new figure in the same change. Otherwise a later change could put the step back unseen.

**Seconds fail only when over.** The counted steps did not grow, so the app or a wait got slower. Read the times on the `JOURNEY-STEP` lines to find which step, and make it faster. Seconds are never lowered: they move with the machine.

**A new journey** gets its ceiling from its first CI run. Until it has one, it fails, because nothing may be walked unheld.

## Traps met building it (14 Nov)

- **A press made by the spec is not the person's.** On `/choose`, "club" is already chosen from the sign-up, so the spec presses it only when the screen has not chosen it. J1 is 12 presses, not 13.
- **A press made because the machine was slow is not the person's either.** J4b's first run pressed the Today tab while `/choose` was still moving on to `/me` by itself.
- **The CSV import already gives each entry its tournament Account.** Account is unique on (event, address). A fixture that signs an imported member in makes only a User.
