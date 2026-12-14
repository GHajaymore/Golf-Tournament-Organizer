# One rule, one place

Ajay, 2026-10-13: "make sure the underlying pieces/modules are in line and built
as shareable vs every screen/function/round using different logic or their own
way", and "start from the basic and then move step by step up".

This is the worklist for that. It exists because of one evening: fixing the
strokes for tees of a higher par turned up **thirteen** places that each worked
out what a player plays off in a round, **nine** that built their handicap lists
from **five** different groups of players, **five** that worked out a flight's
tees, and **three** doors that set a player's tees without the organizer. The
browser tests found none of it, because every screen was right on its own terms.
Two screens answering one question differently is the class a screen test cannot
see.

## The method, for every rule

1. **One function holds the rule**, and takes what it needs as REQUIRED
   arguments, so the compiler lists every caller the day the rule grows.
2. **One test worked from the Rules of Golf**, by a route the code does not
   take, on the axis the fixtures have been missing.
3. **One sweep that refuses a second copy**, with a control proving it can see
   one.

A reader that is deliberately kept separate (the board's `loadEventState` beside
`roundCourseHandicaps`, pinned to each other by the `every-reader-*` tests) is
not a defect: it is the comparison that consolidation would take away. It is
listed so that the decision is visible, and it must be pinned to the RULES, not
only to its twin.

## The order: from the bottom up

Each layer is taken only when the one beneath it is in one place and proven.

| Step | Layer | The question | State |
|---|---|---|---|
| 1 | What people type | handicaps, scores, money, dates read one way everywhere | done 2026-10-13 for every typed figure; reading a STORED card moved to step 5. **Re-measured 2026-10-23**: sweeps green; a typed match margin no match can finish on was accepted (found by a property test, see step 6) |
| 2 | The field | who is in the tournament, and in this round | done 2026-10-14: the cut recorded and asked once; a player found by address one way; a round's cut settings read once; leaving the field asked once. **Re-measured 2026-10-23**: sweeps green; 2 new inline `status: "confirmed"` reads, the one spelling — consistent |
| 3 | The venue | which course, which card, which tees | done 2026-10-14: tees; a round's card built one way; the handicap record off the round's tees. One item measured unreachable and registered (a match countback's card). **Re-measured 2026-10-23**: sweeps green; no new card chain or tee resolver in the 18,384 lines added since |
| 4 | Handicap | course handicap, playing handicap, strokes per hole | done 2026-10-14: one chain for a round (a singles match from its cards fixed); the tee-name pipeline and the handicap record checked. **Re-measured 2026-10-23**: sweeps green; no hand-written allowance added; property-tested against the Rule in whole numbers |
| 5 | A card | gross, net, points, to par | done 2026-10-14: what a stroke can be asked one way; the loops and to-par measured consistent on that footing. **2026-10-23**: the strokes received over the holes played is one function (`strokesReceivedOnHolesPlayed`) — a new copy in the cup's card line and the low-net pot's own, folded |
| 6 | A round | finished or not, ranking, ties, a match result | done 2026-10-14: a match result a card of its length, over when decided; a confirmed result stays confirmed; every board places by countback, decided once; three dead twins deleted. **2026-10-23**: "is this match over" asked of `matchIsOver` everywhere (5 direct `.complete` reads folded, 2 of them writers; sweep added); a margin no match can finish on refused |
| 7 | Across rounds | cut, flights, brackets, season table | done 2026-10-14: the cut and its field (step 2), a round's name (a cut's refusal fixed), a knockout's draw (2026-10-12); the week sheet's stroke table is the board's (2026-10-21). **Re-measured 2026-10-23**: no index-derived round name, no second countback; property-tested (cut and ties, a draw of 1 to 256 in any order) |
| 8 | Money | pots, splits, who owes whom | **done 2026-10-23**: one divider (`splitExactly`), one settle, one pot size (`potCents`, 6 copies folded); one table of when each game pays (`SIDE_GAME_PAYS`); every game worked by hand from its own rules; no pot arithmetic outside the money module, and no payment that moves money (sweeps). The report's side-game line fixed |
| 9 | What screens say | two screens never give different answers | begun 2026-10-14 (`e2e/the-boards-agree.spec.ts`). **2026-10-23**: a player's place on the secretary's board, the public link, Today and both copies of the report, and their money on three screens (`every-screen-gives-a-player-one-answer.audit.test.ts`); a knockout's draw, finishing order and progress (`a-knockout-is-read-one-way.test.ts`). **2026-10-24**: a member's own season (`/me/season`) places them with the report's own reading of the public board (`reportStandings` in `services/event-report.ts`, which the report now calls too), held to the report's rows and the public link by `my-season-reads-the-boards.audit.test.ts` and `e2e/my-season.spec.ts`. **2026-11-04 (state machine PR 3)**: where a tournament is, what is next and why not yet — the dashboard's status card (`statusCardOf`), the setup rail, its footer and the checklist (`setupRailFor`, `statusChecklist`), the journey card, every screen's context-bar chip and Rounds & formats' "launched" — read `tournamentStatus(facts)`; `setupFlowFor` and `isUnstarted` deleted; `KNOWN_STRAYS` 17 → 13 (`the-tournament-is-asked-one-way.test.ts`), each panel asked together by `e2e/expect-tournament-says.ts`. **2026-11-06 (state machine PR 4)**: the actions ask it too — `launchTournament` and `setEventStatus` read `refusals.launch` and `statusRequestOf` (so the action refuses exactly what the button refuses, a knockout of one included), the eight doors into scoring read `refusals.play` through `playRefusedBecause` (`playRefusalFor` and its own four-table "has anybody played" deleted, D2), and closing a round reads `roundCloseCheck` (refused over a dispute, asked over an unsigned card, after the cut's refusal); `KNOWN_STRAYS` 11 → 10, and `the-actions-ask-the-machine.test.ts` keeps the retired readers out of the action files by name. **2026-11-06 (state machine PR 5a)**: the scoped locks begin — the ten lock sites in `actions/teams.ts` and `actions/setup-suggest.ts` ask their scope's lock (`refuseIfLocked(eventId, scope, what)`, reading `locksFor` from the setup-side facts) and RETURN the reason and way out instead of throwing (`assertUnlocked`); Teams & pairs draws the same lock (`scopeLockFor(…, "sides")`) in the one shared `ScopeLockBanner`, with `ScopeLockMark` padlocks; `KNOWN_STRAYS` 10 → 7, held by `the-scoped-locks-return.test.ts`. **2026-11-07 (state machine PR 5b)**: the scoped locks reach the rest of the app — the 28 sites in `actions/tournament.ts` ask their scope's lock and RETURN it (`assertUnlocked`, `lockedRefusal` and `isSetupLocked` deleted); every set-up screen draws `screenLocksFor(…, [scope])` in the one `ScopeLockBanner` (`SetupLockBanner` deleted); a refused press catches the screen up once, in `useAction` (`useCaughtUp`); the lock is read narrowly (`lockFactsFor` → `LockFacts`, held equal to the full facts' locks by `scoped-locks.test.ts` and `a-locked-scope-is-refused-in-words.audit.test.ts`); adding a round asks ONE rule for both doors (`addRoundLockOf`: refused only once completed — TD ruling); the blanket Unlock is replaced by the committee correction (`openCorrection` / `endCorrection`, one scope, a reason, until Done or the club's midnight, on the record as `committee-correction`; migration `A040`), and Launch, Complete and Reopen write `tournament-launched` / `tournament-completed` / `tournament-reopened`; the refusal knows its reader (`lockRefusalWords(lock, what, who)`: "Ask the Organizer to …"); `KNOWN_STRAYS` 7 → 0. **Panel review of 5b (must-fixes):** the one field rule honours the correction — `FieldFacts.correction` (required) and `partOf(change, family)` open exactly the changes whose refusal named the field or the flights, held by `field-change.test.ts` and `a-late-changes-after-launch.audit.test.ts` (a walk-in after the cutoff, through a correction); a redraw over cards is `redrawRefusal` (asked of the round's cards, before and instead of any lock — a flighted knockout's draw is open while live), never a correction; the record's opening line says until when, club time, a replaced correction gets its closing line, and a lapsed one gets none. **2026-11-28 (B115b PR B, the redraw rule):** `redrawRefusal` over `enteredCardCount` (a stroke, team or match card holding a stroke, or a tapped hole in `Match.holes`) now has FOUR askers, no private copy left: `generateCutRound`, `drawLeagueWeek` (before and inside its transaction, on `tx`), `generateTeamMatches` (the same two) and `autoDrawTeams`, the last three through `redrawRefusalFor` (`services/round-cards.ts`; `enteredCardCount` takes an optional `db`). Held by `a-redraw-is-refused-over-any-result.audit.test.ts` and `audit-guards.test.ts`. **2026-11-28 (B134)**: the re-check inside a redraw's transaction is ONE function too, `redrawRefusalUnderLock` (`services/round-cards.ts`), which locks the round's rows `FOR UPDATE` in a fixed order before it asks; `redrawRefusalFor` takes no transaction any more. Held by `a-redraw-and-a-tap-meet.audit.test.ts` (two connections) and `audit-guards.test.ts`. **2026-11-07 (state machine PR 6)**: the four screens that only say where a tournament is read it too — the secretary's home makes each tournament's own job the machine's `nextAction` WITH its refusal (`whatsNext`, so it never offers Complete over a card the dashboard refuses, and a knockout whose Final is decided reaches it, D3), and the player switcher's note, the public event page's phase and the Tournaments list's status word read the step through `tournamentStepsFor` / `stepOf` (`domain/tournament-step.ts`; D2, D5). `playOverOf`, `tournamentPhase` and `datesPassedUnlaunched` have no screen left (kept only as the shadow test's record until PR 9); the sweep's `READS_THE_STEP` wall refuses any second reader of the step on those files, with a control. **2026-11-07 (state machine PR 5c, J16)**: Rounds & formats' "Course day" timeline (`?view=timeline`, switch still OFF) reads it too — its chip is `stepOf`, its "Needs you" strip leads with the machine's `nextAction` refused in place (`RefusedAction`, the dashboard's component) and lists the steps that hold launch in setup order, each round's own needs and the launch dialog's warnings, and each round's chip is the round's own step and first need, all through `courseDayOf` (`domain/timeline-step.ts`). What a round still needs is ONE rule in the machine, `rounds[i].needs` (`roundNeedsOf`: the card from the launch gate's `missingCards`, now carrying `stageId`; a day only when there is more than one round, a league only its next week, J08; tee times only of rounds the dialog asks and once somebody has entered); its twin `roundNeeds` (D7) is deleted, and so is the chip's own date-against-today reading (D8). One draw rule (`owesDraw`) now serves the launch hold, the live "Generate Round N pairings" and the round's need. Test from the panel's tables, family by family and step by step: `timeline-step.test.ts`; sweep: `the-timeline-reads-the-machine.test.ts` (a WALL on the timeline's files: no lifecycle reader, pre-launch list, launch fact, stored status or date-against-today; planted controls); walk: `e2e/status-timeline.spec.ts` (`expectTournamentSays` with `timeline`). **2026-11-10 (B03, the lifecycle stepper; switch OFF, `?stepper=1`)**: the tournament's ONE button is one function, `tournamentJob` (`domain/needs-you-now.ts`) — the home's first line for that tournament (`whatsNext` of it alone), else the same jobs without the fortnight, else waiting, never Complete while golf is played — and the dashboard's status card (`cardPressOf`), the stepper (`lifecycleTrack(status, job)`, `domain/lifecycle-track.ts`) and What's next all read it; built once for the open tournament (`openTournamentJob`, `services/whats-next.ts`, which shares `roundJobFactsOf` with the home). Test: `lifecycle-track.test.ts` (a two-round medal phase by phase, every family at every stage, 1,000 generated tournaments: one current stop, held exactly when refused, the refusal word for word, and the three readers agree); sweep: the timeline's wall extended to the stepper's files (`STEPPER_FILES`); walk: `e2e/lifecycle-stepper.spec.ts`. **2026-11-10 (console structure, step 2; same switch)**: the console's menu follows the lifecycle — where the stepper is drawn, the event's sections ARE the track's phases (`lifecycleNav(navForRole(…), track)`, `nav-lifecycle.ts`): the stops, their order and their words come from the track (`phaseTitle`, which now also says **Lineups** for a cup and **This week** for a league), the stop it marks is the one holding the track's current step, and which screens a person sees is still `navForRole`'s one answer, only rearranged (grouped beneath the entry that will hold them once the screens merge; anything unplaced is listed under "More", never dropped). The sidebar and the phone's drawer draw one list (`NavSections`). Test: `nav-lifecycle.test.ts` (nothing lost for every role × 32 shapes × settings and every family at every stage; the stop words from the review's table; a track with other stops in another order is followed, so there is no second list; a planted control), `nav-sections-draw.test.tsx` (switch off: link for link as before); walk: `e2e/lifecycle-menu.spec.ts` **2026-11-29 (R11, the boards as views of the leaderboard; switch OFF)**: which boards an event has is ONE function, `boardViews(facts)` (`domain/board-views.ts`, no directive), and the menu's three questions (a knockout, a cup, a league) are ONE helper, `navFlagsOf(stageTypes)`; the bracket's read half is `BracketView` (loaded by `bracketViewFor`), the cup's `CupView`, the week's `WeekView` (`components/boards/`), each mounted by its old page AND by `/leaderboard?view=`, with `readOnly` always true on the board. Test: `board-views.test.ts` (the nine families, a knockout after qualifying, a planted duplicate), `board-views-mounted-once.test.ts` (every role and door, one of the old page and the view; one read-only bracket mount); walk: the four `@redesign` blocks on the leaderboard (`organizer-knockout`, `a-finished-cup-shows-its-points`, `league`, `the-boards-agree`). The dashboard adopted `navFlagsOf` in R10a; `(app)/layout.tsx` still asks the three questions inline and should adopt it in its next change. **Where the redesigned board is served**: its own route, `/leaderboard/views`, reached at `/leaderboard` by a `next.config.mjs` rewrite that is DERIVED from the one switch (`CONSOLE_SCREENS.leaderboard` through `scripts/leaderboard-rewrite.mjs`: both parameters while "building", the stepper's while "preview", none while "on"), so the plain page imports none of the redesign and weighs what it did (`the-plain-leaderboard-carries-no-redesign.test.ts`, which holds the rewrite to `mergesShown` for every state). Flipping the key needs no second edit. **2026-12-01 (B148, which rounds are rounds of matches)**: ONE function answers it from the stage alone, `playedAsMatches({ type, format })` (`domain/closing-words.ts`): `closingKind` (the scoring window and close section) and the status track's `StatusRound.kind` both call it, so an undrawn cup session, round robin, single match or knockout reads as matches before any fixture exists (arranged is not happened, and the kind is how it is played). Test: `round-kind-agrees.test.ts` (every family, drawn and not; the four undrawn kinds, a drawn round, a stroke round with and without match rows). **2026-12-04 (B150 D4, which board opens)**: ONE function, `defaultBoardIs(boardFactsOf(...))` (`domain/default-board-is.ts`, re-exported by `board-views.ts`), says whether the cup, the draw or the table opens; the plain default board (`leaderboard/default-board.tsx`) and the redesigned tabs (`leaderboard/views/page.tsx`) both ask it, so a straight knockout viewed on a picked stroke round opens the table and offers the draw as a tab. Test: `board-views.test.ts`; sweep: `the-default-board-is-asked-once.test.ts` (neither page names `isStraightKnockout` or `isKnockoutRound`, with a control); walk: `e2e/leaderboard-places-and-default.spec.ts`. **2026-12-05 (R10b, the launch dialog's three lists)**: what the dialog says is read from the machine by ONE reader, `launchListsOf` (`domain/launch-lists.ts`): list 1 is the scopes `locksFor` locks live and not now, list 2's tee-time line is `teeTimesFactsOf(rounds)` (published, or "not published yet" where a round asks for a sheet), list 3 is `launchRows(st.warnings)`, never a second filter; whether the Now press is drawn is `nowPressDrawn` (`now-press.ts`), and the layout hands the dialog only to the Organizer (`launch-in-shell.ts` went with `ShellLaunch`, navigation S2). The TD's list-3 lines are machine warnings, each in one place: a sheet saved and not published joins the one tee-sheet row (`teeSheetWarning`), a round's day gone by unlaunched sits beside `DATES_PASSED_UNLAUNCHED` (`roundDayPassedWarning`, on the club's day). Test: `launch-lists.test.ts`, `launch-check.test.ts`, `tournament-status.test.ts`; audit: `the-launch-lists-say-what-launch-does.audit.test.ts`; walk: `secretary-playable-event@redesign`. **2026-12-11 (ties are never split)**: where a drawn list of placed rows ends is ONE function, `wholePlaceCut` (`domain/whole-place-cut.ts`: the share card, the report's points bars and ladder), and who carries the leader's emphasis is ONE function beside it, `sharesFirstPlace` (the card's rows, the bars and `ladderLeaders` set a `lead` flag; the renderers read `r.lead` only); the small board's join asks `holdsPosition`. Test: `the-share-card-ends-on-a-whole-place.test.ts`, `report-graphics-never-split-a-tie.test.ts`, `leaders-never-split-a-tie.test.ts`; sweep: the first of these refuses a plain slice of placed rows and a renderer comparing against the first row, with a planted control; walk: `e2e/share-card-ties.spec.ts`. **2026-12-12 (S4, Publish to players)**: which saved tee sheets a publish sends, who a sheet leaves out and what the press says it did are ONE rule, `publishToPlayers` (`domain/publish-to-players.ts`); the dialog, the service (`publishToPlayersNow`) and the notices read it, and the words are `LAUNCH_WORDS` (`domain/launch-words.ts`). Test: `publish-to-players.test.ts`, `publish-to-players.audit.test.ts`, `launch-words-agree.test.ts`; walk: `e2e/publish-to-players.spec.ts`. |

Steps 3 and 4 were opened first only because the fault that prompted this was
found there. The work goes back to step 1 and climbs.

## Done so far

- **A number somebody typed** (step 1): `readDecimal` and `readWhole` in
  `domain/decimal-text.ts`, which say BLANK, a number, or UNREADABLE — never a
  silent 0 — and `readHandicapIndex` / `indexRefusal` in `domain/handicap-label.ts`
  for the one range a golfer's index can have (+10 to 54), the same in the box
  and on the server. The inventory counted 48 places reading a typed number their
own way; the change took out 40 lines holding one, on 21 screens, and the three
handicap readers became one (counted off the diff, not the inventory). The four
  actions that store an index refuse one outside the range. Money keeps its own
  reader (`minorUnitsFrom`) and dates their own (`date-words.ts`); both were
  already one. `a-typed-figure-is-read-one-way.test.ts` refuses `parseFloat`,
  `parseInt` and `Number(` anywhere on a screen except a list of lines nobody
  typed (a dropdown, a slider, a length off the stylesheet), each with its reason.
  What it found, live in production until it ships: clearing a casual round's
  handicap box made the player scratch; any number was stored as an index by
  four actions; an emptied price on the owner's screen saved the plan as free;
  a percent typed "12,5" in a shared cost read as 0; "7l.3" and "13O" in a
  course rating read as 7 and 13. **Not closed:** the owner's pricing screen has
  no browser test, so the emptied-price fix is held only by the sweep holding
  it to the shared reader, not by anything that presses Save.
  **One reader of typed DIGITS (2026-12-10):** `plainFigure` in `domain/decimal-text.ts`
  spells every script's decimal digits (Arabic-Indic, Persian, Thai, Devanagari,
  full-width: Unicode category Nd), the Arabic decimal and thousands marks, a true
  minus and the invisible direction marks as ASCII, and nothing else folds digits:
  `minorUnitsFrom` and `moneyBoxRefusal` call it first (money had no folding at
  all, so "5" with an Arabic nought read as 5.00 and was not refused). Held by
  `figures-are-read-in-every-language.test.ts` (the money reader calls it; no other
  file in `src` folds a script) and `a-typed-figure-is-read-one-way.test.ts`.
  **And one place that asks the platform for Latin digits and the Gregorian year:**
  `latinDigits` (`money-format.ts`) and `platformOptions` (`locale.ts`); the
  domain's other askers are a ratchet in `the-platform-writes-gregorian-latin.test.ts`
  (club-clock, figure-working, round-dates owed).
- **Whether a cut has been made** (step 2): `cutHasBeenMade` in
  `domain/cut-ready.ts`, reading `Stage.cutMadeAt` (migration
  `A000_stage_cut_made_at`), which `applyStrokeCut` writes the first time.
  Re-opening the round before does not unrecord it: `cutGaveOutCards` (what a
  clear gives back) and `cutsToMakeAgain` (what Complete waits for) ask the
  same file for a cut RECORDED, closed or not.
  A cut on a round robin's table into a medal is made by giving out the medal's
  cards, and since 12 Dec 2026 `generateCutRound` records it in the same column
  (`recordTableCut`, `services/cut-record.ts`; `forgetTableCutsFrom` takes it
  back when the round robin is drawn afresh or cleared whole), so its qualifiers
  are the medal's field for every reader too. Nobody closes a round robin to make
  its cut, so for that kind the round before need not be closed. The function is
  handed the event's stages and asks `cutFeederOf` which round it was taken out
  of; the events list and the round-code door, which had their own answer and
  none, ask it as well. A cut made AGAIN holds the place of a player who has
  since left (`madeTheCutAndLeft`), and whether a made cut still fits the scores
  is `cutOutOfStep` (said by `cutNowOf`).
  `a-round-robins-cut-is-the-medals-field.audit.test.ts`,
  `a-cut-made-again-keeps-its-places.audit.test.ts`.
  Four readers inferred it from "the round holds a card" and part of them from
  "the round before is closed": the player app, the dashboard's field size, the
  missed-cut list, the no-card list and the shared costs' field now ask the one
  function. What it found: a card started in round 2 before round 1 closed made
  itself the whole field ("1 of 1"), the round's pots waited for that one card,
  and the player — if the cut then left them out — came through it anyway,
  ranked. The first cut now takes such a card out and lists its holes in Recent
  changes; a re-made cut keeps a card somebody was told to play.
  `a-cut-is-made-once-for-every-reader.audit.test.ts`; 8 of 11 breaks caught on
  the first try, and the two the fixture could not see made it stronger.
- **Who is in a round a cut was made into** (step 2, 13 Dec 2026): `cutFieldOf` in
  `domain/cut-field.ts`, at the moment `"made"` or `"recorded"`. Nine readers wrote
  "whoever holds a card for it" out again, and the published sheet, the printed kit
  and the list of partners had no rule at all. A round of matches was nobody's field until
  its draw was read too (`cutIsMadeByTheDraw`). `EventState.cutField`, `roundFieldFor`,
  `sheetFieldFor` and `sheetCutRefusal` ask it.
  `who-is-in-a-cut-round-is-asked-one-way.test.ts` refuses a second copy.
- **Which press draws a round, and how a round of sides is written** (steps 2 and 7,
  13 Dec 2026): `drawControlsOf` (`domain/draw-sections.ts`) and `drawSideMatches`
  (`services/draw-sides.ts`). Two presses drew one round of pairs, and the second drew
  its players as singles.
- **Why no cut can be made into a round** (step 2, 13 Dec 2026): `cutCannotBeMade` in
  `domain/cut-ready.ts`, asked where a cut is offered, set and made.
- **The flights a round was played in** (step 7, 13 Dec 2026): `flightsPlayedIn` and
  `flightsAsOf` in `domain/flights-then.ts`, off the round's own matches. A round robin's
  board asks for the round being played, not the one picked (`knockouts-and-leagues.md`).
- **Who a round is still waiting on** (steps 2 and 8): `roundFieldFor` in
  `services/round-field.ts`. The skins pot kept a second, coarser rule and
  waited for a player marked out that week, one a cut had left behind and a
  conceded match, beside a birdie pot that had paid. The derived pots, the
  round's own card and the skins pot ask the one function now (11 Dec 2026).
  `pots-wait-for-a-dispute.audit.test.ts`.
- **Which round is being played, on a day that has several** (steps 7 and 9):
  `domain/current-round.ts` (13 Dec 2026, F-SAMEDAY-36). Two questions, kept
  apart. THE FIELD'S round (`roundTheFieldIsOn`) is the desk's, the boards' and
  the standings': from the last round of the day that more than half its field has
  started, the first not finished (closed, or every card in, every match over, and
  not while the cut into the next waits to be made); the last only once all are. A
  no-show holds nobody. A PLAYER'S round (`ownRoundOfTheDay`, asked by
  `services/me.ts` alone) is by his own card, match or tee time (his side's card
  only where the side keeps one), and any round of today's that is his to play
  opens when he presses for it (`cardRoundFor`). My card, Today, Money's side
  games, Rules and his Score entry all ask it. Score entry names the round in its
  address, so a save never moves the desk to the next one.
  `currentDatedRoundIndex` took the last round dated today, so a 36-hole day
  opened on Round 2 everywhere and Round 1's scores went on its card; the cup's
  session picker and the clash check each had their own answer. Every screen reads
  `boardStage` / `activeStage`. `domain/__tests__/current-round.test.ts` works the
  cases by hand, `two-rounds-on-one-day.audit.test.ts` asks real rows, and
  `the-current-round-is-asked-in-one-place.test.ts` refuses a second copy.
- **A player found by address** (step 2): `byAddress(email)` in
  `domain/my-entry.ts`, spread into the query. 27 player queries in 23 files
  wrote the match out for themselves — the "me" readers the inventory named
  and twenty more it had not — and most had no refusal for an empty address,
  which matches every entry made without one: one person would be handed every
  address-less player's card, match and money. Not live (sessions carry a real
  address), and nothing stopped it. For an empty address the piece is a
  condition no row meets, so there is nothing for a caller to forget.
  `my-entries-are-asked-one-way.test.ts` refuses another;
  `an-empty-address-is-nobody.audit.test.ts` proves it on real rows against the
  old query, which finds both address-less players.
- **A round's cut settings, and the cut a round is played for** (step 2):
  `cutRuleOf` is the one reading of `cutScope` / `cutMode` / `cutCount` /
  `cutPercent` (four copies became one; `a-cut-rule-is-read-once.test.ts`), and
  `cutAfterRound` is the cut made AFTER a round. The sweep for a fifth copy
  found the rules sheet reading them for itself, off the round being played —
  which is the cut INTO it: no cut printed while round 1 was played, a cut
  promised once round 2 had begun, and no "in each flight" or "and ties".
  `e2e/the-cut-a-round-is-played-for.spec.ts` reads it as the organizer and a
  player, in its own throwaway medal with round 1 in play.
- **A tie for the last place at a cut line** (J31, 2026-11-06): `cutLineOutcome`
  in `domain/cut.ts` is the one rule — "ties", a play-off or a countback then a
  draw, chosen per cut (`Stage.cutTies`) and settled by the committee
  (`Stage.cutTieDecisions`). A stroke cut asks it of the board (`cutLineRows`,
  `strokeCutOutcome` is the same function); a round robin's cut asks it of the
  table (`roundRobinCutOutcome`), which `generateCutRound` draws with and the
  board lights with. Its words differ by what the line is drawn through
  (`CutLineKind`, a REQUIRED argument of `cutTieRuleWords`). Worked from the
  Rules in `a-tie-at-a-round-robin-cut.test.ts`, swept in `matrix.test.ts`,
  property-tested against a pencil in `properties-round-robin-cut-tie.test.ts`.
  WHICH ROUND a cut is taken out of is `cutFeederOf` in `domain/cut-ready.ts`
  (2026-11-07): the stroke round just before it (cards), or the LAST round robin
  before it by position (the table `generateCutRound` cuts on) — never simply
  the round beside it. The tie card (`roundRobinCutOf`), the record of a
  play-off (`settleCutTie` → `roundRobinCutAfter`) and the board ask it; swept
  shape by shape in `matrix.test.ts`, and round robin → medal → cut round on
  real rows in `a-round-robin-cut-past-a-medal.audit.test.ts`. The rules sheet
  (`cutAfterRound`), the round's card summary, and the board's "advancing"
  and the dashboard's cut card (`currentRoundCutOf`) ask `cutDecidedBy`, its
  reverse: a cut belongs to the round that DECIDES it, naming the round it
  feeds when that is not the next one, and a cut no engine makes is shown
  nowhere. `cutLineKindOf` is private to `cut-ready.ts`;
  `one-reading-of-a-cut.test.ts` refuses a round read off its neighbour by
  index and then asked for its cut, with only the card cut's own readings
  (adjacent by definition) listed, each by reason. WHAT a cut is taken on —
  card or table — is `cutFeederOf`'s `kind` and never the tournament's Scoring
  (`event.format`, `isStroke`), which neither engine reads; the board read it
  twice (round train-1107-3) and lit nobody, or entry order, where the cut
  would take somebody else. Before any result a round robin's cut lights
  nobody under either Scoring. The same test refuses `isStroke` /
  `event.format` in every place that decides who goes through; on real rows in
  `a-cut-is-lit-whatever-the-scoring.audit.test.ts`.
- **Leaving the field** (step 2): three inline copies of "withdrawn or
  disqualified" ask `hasLeftTheField` / `LEFT_THE_FIELD`;
  `left-the-field-is-asked-one-way.test.ts` refuses a fourth. Places that say
  something different to each (which way back there is) are a different
  question and were left.
- **When a late entrant may be placed in a flight** (B152-a, 29 Nov 2026):
  `placementWindow(facts)` in `domain/field-change.ts`, with REQUIRED
  `FieldFacts.rounds`; the Golf Pro's line is "a counting round has finished
  without him", never "a round has scores". `fieldChangeAllowed` asks it for
  `place-in-flight` and `add-to-flight` in a prize division, the Entries row,
  the Flights flag and the busy-add words (`addSignup`) read the same verdict,
  and `late-placement-ruling.test.ts` is worked from the ruling by another
  route. B152-b: the same window answers "place for the remaining rounds"
  (`place-remaining`) and the late ENTRY with no published sheet
  (`lateEntryClosed`); who holds no total after a closed round is
  `noReturnRound` (`domain/stroke-agg.ts`), the one decision the standings'
  sink and the matrix both ask. B152-c (QA ruling of 30 Nov 2026): a Stableford
  the Committee made ONE COMPETITION is asked the same, for a round with no
  card at all (a short card stays ranked; a season, or an event never asked,
  keeps its table); the answer is the stored `Event.standingsOver` ("" /
  "competition" / "season"), read by ONE function, `everyRoundCounts`
  (`domain/league-of.ts`), asked of the cadence only to PREFILL the form
  (`standingsOverFor`, `domain/standings-over.ts`), never of the kind word
  (`play-kind.ts`); a row it unranks prints no overall total
  (`holdsNoOverallTotal`, `domain/ranked-score.ts`, one reader for every
  board and the report). `leagueOf` still answers locks and late joining. The
  placement's question names the player's OWN missed rounds
  (`closedRoundsMissedBy`, `services/field-change.ts`), judged by the sink's
  own per-round test (`returnedRound` in `domain/stroke-agg.ts`, which
  `noReturnRound` asks too, through `closedRoundsNotReturned` in
  `domain/rounds-returned.ts`; B161 F-h), so a short stroke card is a round
  not returned on Entries exactly as on the board. What a placement discards is `resultsTheRepairDiscards` (`regroup.ts`),
  not the event-wide scored count (that still asks a MOVE).
- **A round's card, and the tees of a member's differential** (step 3):
  `roundCard(stage, event, venue)` in `course-resolution.ts` is the one chain
  from a round to its card — nine readers wrote it out
  (`a-rounds-card-is-built-one-way.test.ts`). The handicap record now walks the
  round's tees as the board does (`teeForPlay`); it had rated a round played
  away off the home course's tees, 22.0 where the Rule gives 13.4
  (`a-differential-is-from-the-tees-of-the-round.audit.test.ts`). Live
  2026-10-14.
- **A side's playing handicap** (step 4, 2026-11-04): `sideHandicapFromPartners`
  in `services/teams.ts` — Appendix C of the partners who play
  (`partnersWhoPlay`), each at the exact figure, with `withdrawn` REQUIRED of
  every partner. Three pricers called `sidePlayingHandicap` for themselves, and
  the stored match (`recomputeTeamMatch`) left out the `partnersWhoPlay` step the
  Teams screen and the league table took: a scramble of three with a partner
  withdrawn was a three (30/20/10) in the filed match and a two (35/15) on the
  screen beside it — B received two strokes where the Rule gives five.
  `a-withdrawn-partner-is-not-in-the-stored-match.test.ts` works it in whole
  numbers and sweeps for any other call of `sidePlayingHandicap` (with a
  control); its `.audit` twin files the match on real rows.
  **2026-12-13: and the strokes for tees of a higher par** where the side shares a
  ball, the average of its partners' (`sideParStrokes`), each with `parStrokes` REQUIRED.
  **2026-12-08: and off the tees the MATCH was played from.** `teamsForStage`
  takes the match as a REQUIRED last argument (null where no one match is
  priced) and hands it to `roundCourseHandicaps`, the chain the stored result
  walks; a reader of several matches asks `teamsByMatch`, keyed by the match.
  The tap card and Score entry priced a match that named its own set off the
  round's: 13 strokes on the card, 11 in the result
  (`a-match-on-its-own-tees.audit.test.ts`; the `matrix.test.ts` cell "a side
  match on its own tees"). The league table reads the cards again for its points
  and asks `leagueFixtureVenue` (`services/league.ts`, 12 Dec 2026): the fixture's
  own tees, or the week's for a season completed before that day, whose table stands
  (`a-league-fixture-on-its-own-tees.audit.test.ts`).
- **Where one match was played, and its result with it** (13 Dec 2026): `moveMatchTo` in `services/match-from-cards.ts` is the one writer of a match's own course, set and nine once it exists, reached by `putMatchAt` in `actions/courses.ts` (Score entry's Played at, and the venue prompt). It works the saved cards again on the new card before it writes, leaves a result given by hand alone, and refuses a net move to a course that cannot place a stroke. `matchVenueRefusal` asks what a card save asks: the completed lock, and for a player the sink `assertOwnMatch`. The event's own course list is the one other write that can take a course off a match (`setEventCourses`): it refuses, in words, a course a round or a match was PLAYED on (`keepsItsCourse` in `services/course-played.ts`, under the Event lock; `a-course-played-on-stays-on-the-event.test.ts`), so it only ever clears the course of something not yet played.
- **The card a match is on, and whether it gives strokes at all** (13 Dec 2026): `matchPlayCard` in
  `services/course-resolution.ts` (the match's course, the round's, the tournament's, then the match's nine) and
  `playsOffInMatch` in `domain/match-entry.ts` (nought in a gross round). Singles asked both and sides neither: a gross
  foursomes of two level cards was stored as lost by 14 holes, and one at its own course had that course's handicaps on
  the round's holes. The stored result, the league, Score entry and the cup's card lines ask `matchPlayCard`; the
  stored result, the league, Score entry and the printed card ask the basis. So does paper: `matchesOnPaper`
  (`services/print-matches.ts`) is the one place a match is priced and dealt for the result slips, the cup match cards and the
  signs, match by match, off `matchPlayCard`, `matchHandicapFor` and `teamsByMatch`
  (`a-match-elsewhere-is-printed-on-its-own-card.test.ts`; on rows, `print-kit-paper-equals-screen.audit.test.ts`).
  Every reader hands the resolver the event ROW with `COURSE_REF`: net singles copied its fields out, lost the list of
  venues, and refused a card at a tournament played on its one venue (`a-rounds-card-is-built-one-way.test.ts`).
- **Which matches move with their round** (13 Dec 2026): `matchesFollowingTheRound` in `domain/venue.ts`. A casual round's
  home moves too (`casualHomeAfter`, the same file): the old course left on the event priced a new one with no tees.
- **A side's name** (2026-11-06): `sideNamesOf(eventId, teamIds)` in
  `services/side-names.ts` — a team match (four-ball, foursomes, a cup's) leaves
  `playerAId`/`playerBId` empty, and its sides are named by the team's own name
  (a pair's names). Five readers wrote the lookup out (match card, casual
  summary, `/me/match`, `/play`, and the day's result line, which did not and
  said "Side A beat Side B" on `/me/board`). `a-side-is-named-once.test.ts`
  refuses a sixth, with a control; `a-team-match-result-names-its-sides.audit.test.ts`
  files the matches on real rows.
- **What a stroke can be** (step 5): `isStroke` in `domain/score-payload.ts`,
  a whole number from 1 to `MAX_STROKES_PER_HOLE`; every writer of a card asks
  it, and `a-stroke-is-one-test.test.ts` refuses the range written by hand (a
  file of cards had it twice with its own 30). **Checked and consistent** (step
  5), on that footing: the card loops that call a hole played when `s != null`
  and the ones that want `s > 0` cannot disagree, because no stored card holds
  a 0 — 28,395 cards measured, read-only, on 2026-10-14, and nothing but 1..30
  or empty in any of them. The eight to-par sums are each "strokes minus par
  over the holes played" and agree on that footing; they were left as they
  are rather than rewritten on a difference that cannot arise. The low-net pot's
  net is the board's: `state.strokeHandicapFor` off `roundCard`, gross less the
  rounded strokes received over the holes played.
- **Checked and consistent** (step 3): the map of each player's flight tees is
  built four times, all four the same one line (a flight's id to its tees, then
  each player through their flight); which tees WIN is `teeIdFor`'s alone.
  **Measured and registered** (step 3): a halved match's toughest-holes
  countback reads the tournament's card in all three readers; no tournament
  uses that countback, so nothing can show it — see `docs/deferred-register.md`.
  **Done 2026-11-06 (J26)**: one function, `matchCountbackIndex`, through
  `countbackCardsFor`; four readers (the cut in `regroup.ts` was the fourth);
  sweep `the-countback-card-is-the-match-venue.test.ts`.
- **Checked and consistent** (step 2): "confirmed" is spelled one way in
  every query that asks for the field (`status: "confirmed"`), and the two
  readers of "who contested the last round" — the round-robin cut and the
  board's highlight of it — count the same round's matches.
- **Checked and right as written** (step 2): `player-access.ts`'s
  `status: { not: "withdrawn" }` asks who still needs an address's sign-in, and
  a disqualified player keeps theirs on purpose (they can still owe or be
  owed); `roster-link.ts`'s `live` keeps a disqualified member out of "add",
  because they are reinstated through the disqualification, not by a second
  entry. Both look like the spelling `left-the-field.ts` warns about, and both
  answer a different question. Do not "fix" them.

- **What a match played at its own course or tees is priced from, once its round has frozen** (13 Dec 2026, A065): `playersInMatch(players, rowOf, match)` in `domain/round-handicap.ts`, all three required. The round's frozen INDEX at the match's course; the round's frozen figure everywhere else. Asked by every pricer of a match; `a-match-elsewhere-is-priced-one-way.test.ts` sweeps for one that does not, and `match-strokes-between-sides-by-hand.test.ts` works it by hand.
- **Playing handicap in a round** (step 4): `roundPlayingHandicap`, required
  third argument; `tees-of-a-higher-par-get-their-strokes.test.ts` refuses the
  bare allowance anywhere a round is priced. Thirteen places, one function.
  **And since 2026-10-14 one CHAIN**: `playingHandicapInRound(round, row,
  member)` in `round-allowance.ts` (with `playingHandicapPartsInRound` for a
  screen that lists the parts) is the round's figure, its allowance and the
  strokes for the pars, in that order; ten callers, and
  `a-round-is-priced-one-way.test.ts` refuses `roundPlayingHandicap` anywhere
  else but the spread inside a team card. It had been written out nine times,
  and the ninth — the stored result of a singles match decided from its two
  cards — had the first step alone: a woman off the par-72 reds was shown a
  stroke against a man off the par-71 whites, on the scorer's screen and her
  own, and her 1-up win was stored as a half
  (`stored-results-give-the-strokes-for-the-pars.audit.test.ts`). The guide had
  said all along that a match gives the strokes. `roundHandicapOf`, left with no
  callers, is deleted.
- **The field for the lowest par** (steps 2 and 4): `roundCourseHandicaps`
  requires `field`; `confirmedField(eventId)` supplies it. Nine readers, one
  field.
- **Which tees a player plays** (step 3): `teeIdFor` with the ladies' rung as a
  required argument; every reader of a round selects `FIELD_PLAYER`.
  `the-organizer-decides-the-tees.test.ts` allows one write of a player's tees in
  the whole app.
- **Which approved cards feed a club handicap** (step 4, GPL row 16, 2026-12-08):
  `feedsClubHandicap({ format, scoringBasis, entryStatus, country })` in `domain/handicap-feed.ts`,
  all four arguments required (the basis since 9 Dec: a legacy "stableford" basis on
  a Stroke Play round is a points round, asked of `isStablefordRound` as the boards
  ask it). Stroke Play, Stableford and Modified Stableford
  feed; a disqualified entry does not; a blank hole is net double bogey on a
  Stableford card and refuses a Stroke Play card. Asked once, in
  `memberHandicapRecord`; `one-handicap-feed.test.ts` refuses a second reader of
  the record's arithmetic and a second copy of the feeding set, with a control;
  `matrix-handicap-feed.test.ts` sweeps format x standing x country. Until then
  all sixteen formats fed it, a scramble included. Net double bogey itself (the cap,
  a blank Stableford hole, the recorded pick-up; a plus player's stroke given back
  since S9) is `netDoubleBogey` in `domain/handicap-record.ts`, and
  `net-double-bogey-is-one-rule.test.ts` refuses a second `par + 2 + strokes`, with a control.
- **Which card a hole is capped on for handicap** (the Golf Pro's ruling, 2026-12-11): `handicapCardFor(round, tee,
  courseId, nine, holes)` in `services/handicap-card.ts`, the par and stroke index of the tees the player PLAYED
  (Rule 3.1b), the round's where the set has none. It composes `teeCard` (the par rule), `dealtIndex` (whose index)
  and `applyNine`, and works nothing out itself. Asked once, in `memberHandicapRecord`, the one reader of the cap;
  a competition is scored on `roundCard` and does not ask it.
- **Whether a hole was picked up** (A063, 11 Dec 2026): `holePickedUp` in
  `domain/pick-up-mark.ts`, every argument required: the scorer's mark decides, and the
  figure only where nothing was said. `pickedUpHoles` asks it for skins and the club
  handicap record; `marksAfterWrite` is the one answer to what a write does to
  the marks (the card writer and the import). Until then six readers compared a hole with
  the pick-up figure. `a-pick-up-is-read-from-its-mark.test.ts` refuses another, with a
  control. On a screen the figure and the mark are one value, `KeptHole` in
  `domain/phone-card.ts`, and `cardPickUps` is the screens' way to ask.
- **Which pick-ups a card publishes** (12 Dec 2026): `saidPickedUp` in `domain/card-points.ts`, only the
  holes somebody SAID were picked up. The card on a screen, the board's gross, the report, best gross and
  best net, and the low gross and low net pots ask it. A card from before the mark cannot say whether a 7
  was holed, and hiding a real gross is the greater harm: read from the figure, 30 of the seeded club's
  Stableford rows had none. Only skins and the handicap record read an unsaid figure, as those cards were
  settled; `a-pick-up-is-read-from-its-mark.test.ts` names them and refuses a third.
- **A card's gross total, or none** (golf ruling 6, 12 Dec 2026): `cardGrossTotal` in
  `domain/card-gross.ts`. A gross total is a stroke play score, which needs every hole holed
  out (Rule 3.3c), so a card with a pick-up has points and no gross total. Asked today by
  a side's card on the phone, and by the board, the report and best gross through
  `hasAStrokeTotal` (`domain/stroke-total.ts`), and by the low gross and low net pots
  (`lowScoreWinners`). Since 13 Dec 2026 the running Gross on a card being kept asks it too
  (`PlayerCard`, `PlayCardStep`, `ScorecardTable`, `StrokePlayEntry`), so the phone and the
  board agree (`a-picked-up-hole-leaves-the-card-no-gross.test.tsx`).
- **What a person typed in a score box** (C0, 12 Dec 2026): `readTypedScore` in
  `domain/score-payload.ts`, with the memory of what was typed since the box was opened in
  `components/useTypedScore.ts`. The score pad's one box and every box of the full card ask
  it. The full card read the box for itself until then, so a 3 typed over a held 2 was saved as 23.
- **What a hole not holed out is worth** (12 Dec 2026): `pickedUpPoints` and `blankHolePoints`
  in `domain/stroke.ts`; which Stableford table a round is on, `pointsTableOf` in
  `domain/card-points.ts`; whether a side's card takes a pick-up, `sideTakesPickUps` in
  `domain/team-entry.ts`.
- **What a figure says about itself** (step 9, 2026-10-24): `lib/domain/figure-working.ts`
  words every "why" a screen opens — a stroke dot (`strokesOnHole`, which the
  player's card now allocates its dots WITH, so it left the `holeStrokesReceived`
  debt list), a card's totals and net (`cardFigures`, `cardWorking`, one call for
  the scorecard and the strip above the hole), a playing handicap from the
  round's parts (`strokeHandicapPartsFor`, of which `strokeHandicapFor` is the
  `.playing`), Stableford points through the per-hole tables `cardPoints` adds,
  and a board's tie from `countbackBetween` — the decision the rank pass places
  by, of which `countbackCompare` is the `.order`. `every-figure-explains-itself.test.tsx`
  reads each sentence back and holds it to the figure on the rendered screen and
  to the Rule, and refuses a Rule's citation written anywhere else.
- **Deleted, with no callers**: `courseHandicapForPlayer` (a fourth course-handicap
  pipeline) and the tee matcher with its module.

## The re-measure of 2026-10-23 (`docs/foundation-pass-2026-10-23.md`)

Thirty-six merges had landed since step 9 was begun — the tournament report,
the cup's stroke-card keeping, a match's own page, side-game work. Every sweep
above was run again (all green, on 12,640 unit tests), and the 18,384 lines of
source added since 2026-10-14 were scanned for sixteen shapes of a second copy:
an allowance by hand, a round figure by hand, a stroke allocation, a ranking
sort, a place numbering, an inline field, a left-the-field spelling, a round
named by its index, a platform date, a match's `.complete`, a card chain by
hand, a money split, a stored card parsed, a to-par by hand, a countback, a
typed number. What was found, each read by hand before it was counted:

| Shape | Found | Done |
|---|---|---|
| `resolveMatch(...).complete` read directly | 5 (2 writers: the team and singles match rebuilt from cards) | folded into `matchIsOver`; `a-match-is-over-is-asked-one-way.test.ts` |
| strokes received over the holes played, looped by hand | 2 (the cup's card line, the low-net pot) | `strokesReceivedOnHolesPlayed`; the low-net pot leaves the allocation debt list |
| a pot multiplied out by hand | 6 (one of them wrong: the report) | `potCents`; `money-is-worked-out-in-one-place.test.ts` |
| a countback worded twice (`tie-words.ts`, the Stages screen) | 2 | left: two questions (a match's tiebreak, a stroke card's countback), each read off its own rule |
| an inline `status: "confirmed"` | 2 | left: the one spelling (step 2) |
| are entries open: the sign-up link joined with the dates by hand (`acceptingEntries && registrationOpen`) | 5 (the intake, the member's list, the public form, the report's coming-up line, the Entries screen) | `entriesOpen` in `registration.ts`; `entries-open-is-asked-once.test.ts` (2026-11-05, the entries cleanup) |
| birdies counted again (the report's highlights) | 1 | left: a highlight counts birdies exactly; the pot counts one under or better, by its own rule |
| how many sign-ups an entry link takes in a window (a fixed sixty refused a 64-player field's 61st, round G583-1) | 1 (the public form's flood cap) | `entryLinkBudget` in `domain/rate-limit.ts`, asked through `entryLinkBudgetFor`; the limiter requires it for `register-token`; `entry-link-budget.test.ts` (2026-11-10) |
| a question to the browser's push machinery (`pushManager`, `serviceWorker.ready` / `getRegistration`) asked bare: in WebKit without `PushManager` it never settled, `/choose` hung and Sign out never landed (round G636-1) | 4 (the sign-out release, the sign-out form's endpoint field, the alerts toggle's check, its Turn on and Turn off) | `src/lib/push-client.ts`: `pushSupported` first, every wait `withinLimit` (1.5 s; subscribe 20 s); `push-is-asked-in-one-place.test.ts` (2026-11-14) |
| a round's due day: a knockout dated only by its play-by dates was "unscheduled" to one reader and dated to another (design 2.1) | every `roundIsScheduled(...)` call | `roundDueDay` in `knockout-play-by.ts`, always the second argument; `one-due-day.test.ts` and `a-knockout-dated-by-play-by-is-scheduled.audit.test.ts` (#1192, 2026-11-21; QA checks the row at the R1b gate) |
| what mark a set-up field wears (Required before launch, Required, Default) | one function, before any screen draws it | `markOf` in `domain/setup-field.ts`, drawn by `SetupField` (R1a, #1193); `required-is-what-launch-refuses.test.ts` holds it to what launch refuses |
| a round's "2 of 3 set": the count of its course, format and date, against what the machine asks of it | one function, before any screen draws it | `roundRing` and `roundRingWords` in `domain/round-ring.ts`, over `StatusRound.asked` (the machine's list, named `asked` because `asks` is an action's question); `round-ring.test.ts` walks every family set up, launched and completed, and `the-timeline-reads-the-machine.test.ts` refuses a `.needs` read or a literal denominator in the round's head (R1b) |
| the address of a redesigned screen while it is only previewed (`?stepper=1`, `&build=1`) | 2: `keepPreview` (the menu's and the stepper's links) and `consoleUrl` (specs) | `consoleUrl(href, "preview")` in `console-url.ts`; `keepPreview` deleted; a link already previewing is not doubled; `console-url.test.ts` (R1b) |
| the menu's scope word over the event's four stops ("This event"), and whether it may read like the club's heading or a kind's word | one constant, before any screen draws it | `EVENT_SCOPE_WORD` in `domain/event-words.ts`, used by `EVENT_SCOPE` in `nav-lifecycle.ts`; `the-scope-word.test.ts` holds it to one literal and to never reading like the club's heading (W) |
| what the course library draws (the club's courses, its home course, the card-reading entitlement, the `?course=` check) for a club with or without an event, and where a person was sent from (`?from=`) | one function each, before either screen draws it | `courseLibraryFor` in `services/course-library-view.ts` (read by Tournament details and the club's Courses screen; `eventPick` says which picks an event's courses) and `cameFromPath` in `domain/came-from.ts` (only a console address, never the link's own text); `the-courses-screen.test.ts` (R2) |
| which tees a course is played from once the club has said, and when to ask again | one pure rule before any screen reads it | `standardTeesFor` in `domain/standard-tees.ts` (the save asks the same reasons, `standingTeeRefusal`); rows read and written only in `services/standing-tees.ts`; `standard-tees.test.tsx` sweeps for a second reader (RD-04) |
| may this event be published, and if not, what is missing: the tees nobody chose | none, then one fact inside the one gate | `teesOwedFact` in `domain/launch-check.ts` says which rounds owe tees and on which screen, putting each player through `teeIdFor`; `launchRefusal` is still the one gate every publishing door asks, and `teesWayOut` in `domain/tournament-status.ts` the one way out; worked by hand in `tees-owed.test.ts`, every door pressed in `publish-needs-tees.audit.test.ts` (RD-39) |
| what a new event holds before anybody opens it (its round, day, closing date, course and tees), as the create says it and as it is stored | one draft, before the writer stores it | `createDraft` in `domain/create-answers.ts`: the rows read it (`create-rows.ts`) and `createEventFromAnswers` stores it; a set of tees it cannot store is refused by `createTeesRefusal`, asked by the screen and, before anything is written, by the server; `the-create-stores-its-answers.audit.test.ts` (RD-06) |
| where an event is played: one course, more than one, the players arrange their own, or not yet said | one function, before Event draws it | `whereOf` in `domain/event-where.ts`, which asks `courseModeOf` for the open answer and never reads `courseMode` itself; unit-tested by hand in `event-where.test.ts` (R3); each line of Event details saves itself (the days always through `setTournamentDates`, which outlives the lock), held by `event-screen.test.tsx` |
| what each line of Event details says (its answer, its source, its standard), which lines are fixed and why, and the press in the dock | one pure module, before the screen draws it | `eventRows`, `eventLocks` and `eventDock` in `domain/event-rows.ts`, read by the page from what is stored and from the machine; the tees' words are the create's own (`teesLine`) and the standard is what the create stores for that kind (`standardSettings`, over `draftFromAnswers`); worked by hand in `event-rows.test.ts` (RD-07) |
| which screen draws and saves the board's visibility, the links and the Round Codes (the Share card), and which settings a press writes, while Home is redesigned (R10a) | one boolean for where it is drawn, one writer per block of settings | `shareHere` in `components/event/event-save-plan.ts` (the Event card stops drawing the share block when Home is shown; the club's settings page always draws it) and `blockSave(form, "share")`, which sends only that block's keys; `ShareCard` (`components/home/`) mounted once by the dashboard; held by `a-block-is-saved-by-the-screen-that-draws-it.test.ts`, `event-blocks-are-mounted-once.test.tsx`, `event-save-plan.test.ts`, and the `@redesign` block in `e2e/dashboard-day.spec.ts` |
| what an event's helpers list and a member's history draw, and where, while Club settings and Members are redesigned; which preview a request is in | one component each, mounted once by one boolean (`shown.has("clubSettings")`, `shown.has("members")`); one reader of the preview | `EventHelpers` and `MemberHistory` in `components/club/` (no directive, decide no role: the pages ask `canAccessScreen(viewRole, "access")` for the event and `organizationAccess` for the club); `memberHistoryHref` and `previewModeOf` in `console-url.ts` (the history's one address, built for `MemberHistory` and the roster's name link) and `keepingPreview` in `services/screens-shown.ts`; `the-club-settings-screen.test.ts` (R7) |
| which tabs Messages has, who is given Announcements, and where the notices are drawn, while Messages is redesigned (R13) | one function for the tabs (asked the role the person is viewing as, never a second role list) and one boolean for the place, mounted once | `messageTabsFor` and `announcementsPlace` in `domain/messages-tabs.ts` (no directive); `AnnouncementsPanel` mounted only by `messages/page.tsx` and `announcements/page.tsx`, each behind `announcementsPlace`; `ScreenTabs` in `components/setup/`; `messages-tabs.test.ts`, `announcements-mounted-once.test.ts` |
| what a Nassau leg says, on the board and in the file (who won it, by what, "Waiting" or "Not given") | one function, before either draws it | `legWords` in `domain/nassau.ts`, `completed` required; the board and the Nassau CSV both call it, and `legIsOpen` says "in play" only of a leg still being played (2026-12-13; `what-a-file-or-a-message-says-is-what-the-board-says.test.ts`) |
| a CSV the app hands out: quoting, the formula guard, the line ends | one function, before any download writes it | `csvDocument` in `domain/csv-export.ts`; both downloads use it and `audit-guards.test.ts` requires it (2026-12-13) |
| who leads a picture, and the names printed for a tie (the share card, the report's bars and ladder) | one function over the placed rows, by place | `leadersByPlace` in `domain/report-graphics.ts`; `a-picture-names-every-leader-and-every-tied-hole.test.ts` (2026-12-13) |

And a property test (step 6) found a typed margin accepted that no match can
finish on. The detail, and the mutation scores, are in the pass's own note.

## The inventory

A read-only sweep on 2026-10-13. Paths are under `src/`. Counts were confirmed
by reading the code, not taken from a search; "no guard found" means none was
found by searching for the rule's function names. Line numbers are as of that
day and will drift: search for the expression.

## By layer (Ajay's bottom-up order)

### 1 What people type
- Money: `minorUnitsFrom` (domain/money-format.ts:202) via `useMoney().parse` / `stakeMinorUnits`. Outside it: components/PrizesClient.tsx:94, 159 `parseFloat` on prize amounts.
- Handicap index, THREE readers: `parseHandicapInput` registration-intake.ts:143 (refuses out of range); `parseHandicap` quick-match.ts:641 (clamps, gives 0); CasualRoundPanel.tsx:250-256 inline (no range check). Whole strokes: `parseStrokesInput` handicap-label.ts:73.
- Course rating: `parseFloat(decimalPoint(x)) || 0` three times (TeeEditor.tsx:100, 121; VenuePrompt.tsx:238); slope and par `parseInt(...) || 0` (TeeEditor.tsx:101-102, 120-122; VenuePrompt.tsx:239-240). Accept trailing junk.
- ScoringClient.tsx:90 `parseFloat(raw)` (points settings).
- Reading a stored card: 42 inline `JSON.parse(x.strokes|holes)` in 22 files (expenses.ts 7, entry/page.tsx 5, tournament.ts 4, actions/tournament.ts 4); some throw, some give []. No shared reader (`parseHoles` tournament.ts:179 is private).

### 2 The field
- `confirmedField` services/handicaps.ts:409 (new); `state.confirmed` tournament.ts:1115; `hasLeftTheField` domain/left-the-field.ts; `myPlayerIds` services/me.ts:62; `strokeCutField` stroke-cut.ts:212; `survivors`/`fieldEnteringRound` domain/cut.ts.
- ~42 bare inline `where: { eventId, status: "confirmed" }` (66 status reads in all).
- Inline twins of `myPlayerIds`: dashboard/page.tsx:630; entry/page.tsx:72; game-access.ts:109; player-prizes.ts:33; availability.ts:185; actions/skins.ts:426.
- Left the field inline: tournament.ts:1234; tournament-result.ts:315; expenses.ts:1170. The spelling left-the-field.ts calls wrong is still at player-access.ts:63 (`status: { not: "withdrawn" }`) and domain/roster-link.ts:110.
- Field of a round after a cut, SIX versions with different conditions: stroke-cut.ts:212-223; tournament.ts:2188-2198; tournament.ts:1660; tournament.ts:2847; expenses.ts:493-496; club-events.ts:300-318.
- "Who contested the last round": regroup.ts:590-598 and tournament.ts:2507-2512.
- Cut rule object built four ways: cut-ready.ts:9 `cutRuleOf`; cut.ts:239; cut.ts:307; regroup.ts:613-620.
- **Who may change the field, and when** (day-of field changes PR A, 2026-11-06): ONE function, `fieldChangeAllowed(facts, change)` in `domain/field-change.ts`, fed from `tournamentFactsFor` through `fieldFactsOf` (family from `tournamentFamily`, the first round with a result). The server's door is `fieldRefusal` (`services/field-change.ts`), returned, never thrown; the Entries screen draws from `fieldDoors` / `fieldBanner` of the same facts. Callers: `addSignup`, `addMembersToEvent`, `removeSignup`, `removeSignups`, `approveSignup`, `reinstateWithdrawn`, `placeInFlight`, `movePlayerToGroup` (through `intoFlight`), `updateSignup`, `importCsvSignups`, and the roster screen's add. Replaced four spellings in those actions (inline `configurationLocked`, `assertUnlocked`, `lockedRefusal`, the bare confirmed-draw read). Test from the desk's practice: `field-change.test.ts` (9 families × 8 stages × 9 changes); sweep: `audit-guards.test.ts` "every field action asks the one field rule", with a control. The state machine's PR 5 makes `locks.field` its body; callers do not change. **2026-11-08 (state machine PR 7a, J12 field and flights rows)**: the same function holds the upstream-change rules by family — the J12 column is `fieldStepOf` (derived from the facts, never handed in), the scope is returned with every verdict, and a taken change carries its warning (`warn`: `"unplaced"`, the J04 flag "Sam is in the field but in no flight. Put them in one."; `"matches-drawn"`, a round robin's re-draw). Stroke and Stableford take a late entrant with the flag; a round robin only with a flight (`add-to-flight`, the add form's Flight, required); a knockout refuses once drawn — launched, or its first result in (`knockoutHasResults`, the one reading the flights lock also asks) — with a reserve as the way out (`reserve`, the waiting list on purpose). The waiting list's promotion asks the rule's `add` too (`promoteFromWaitlist`), so the queue never moves somebody in where the desk could not. The flag's words are `unplacedWords`, drawn on Entries and Flights. Test from the panel's table: `field-change.test.ts` (9 families × 10 stages × 11 changes) and the matrix cells "an upstream edit to the field, every family × every step" (`matrix.test.ts`, sizes from one, three knockout flights); walk: `e2e/field-changes-after-the-draw.spec.ts` and `e2e/day-of-field-changes.spec.ts`. **2026-11-15 (state machine PR 9b)**: the lock this rule and the machine's `locksOf` both ask is ONE predicate, `setupLockedByLaunch(status, family)` in `domain/tournament-status.ts` — launched, and not a casual round (proposal 8.2, "Casual: locks none") — where it was `configurationLocked` (launched and not unlocked by the blanket flag). The flag is no longer read or written (its column is dropped after launch, 9d); a casual round was open only because `createMatch` wrote it, and is open now by the rule. Test from the panel's table: `scoped-locks.test.ts` "the 8.2 table by hand" (nine families × four steps × nine scopes, each cell a literal); sweep: `one-definition-of-launched.test.ts` (no second casual clause beside a launched test, every caller passes both arguments, with a control); and the wall's class A names the flag nowhere but the column's two files (`retired-readers.ts`, `GONE_WITH_THE_COLUMN`).
  - **PR B (2026-11-06)** adds the change kind `place-in-group` (the tee sheet's `placeInTeeGroup`, open until completed; the room in a group is `placeInGroup` in `domain/tee-sheet.ts`, four at most) and the LATE-ENTRY CUTOFF: `lateEntryClosed(facts)` — closed at Round 1's last PUBLISHED tee time on its day by the club's wall clock (`clubWallClock`, compared as a wall-clock time on the same day, never an instant with a day), or at the first card where there is no published sheet. `fieldFactsOf(f, clock)` takes the clock as a REQUIRED argument; `fieldFactsFor` reads both from one instant. `add`, `approve` and `place-in-flight` ask the same window. The tee time is parsed by `minutesOfTeeTime` (`domain/tee-sheet.ts`), the one reader of a sheet's written time.
- **What a change to a round would invalidate** (J12, state machine PR 7b, 2026-11-08 — the rounds-and-format rows of section 3): ONE function, `roundChangeAllowed(facts, ask)` in `domain/round-change.ts`, beside the field's rule rather than inside it because its step is the ROUND's ("after scores in that round") and the field's is the tournament's. `roundStepOf` derives the step from the round's own facts (`roundChangeFactsOf`, a slice of `tournamentFactsFor`): completed · a result · a draw (pairings or a saved tee sheet) · none — launch is not a step. The changes: `allowance` (the allowance, the split and the basis), `round-tees` (a round's course and tees), `field-tees` (the tournament's, a flight's, a player's — every round, `acrossRounds`), `format` (with the format it would become, REQUIRED), `holes` (format-like, 8 Nov), `delete`, `day`. A round a cut has been made OUT of (`cutsMadeAfter` in `domain/cut-ready.ts`, built on `cutHasBeenMade`, a REQUIRED argument of `roundChangeFactsOf` and `acrossRounds`) refuses its allowance, basis and tees after scores, the way out the cut's own undo (reopen the round). A round whose results are MATCHES (`filesMatches`, both halves of `roundIsStroke`) refuses a term change after scores — a decided match is never worked out again. The server's door is `services/round-change.ts`: `beforeTermChange` (the allowance, split and basis: refused, asked with the Golf Pro's `rescoreWords`, or taken) and `afterTermChange` (read again through `roundHandicapsFor`, off the frozen exact figure; log `round.recomputed` with `handicapMoves` by player id), and `roundRefusal` / `acrossRoundsRefusal`. A tee or course change after scores on a round of cards is REFUSED, never re-frozen (option C, 8 Nov: the index a round was frozen with is not stored; follow-up `RoundHandicap.frozenIndex` + `frozenTeeId`). The Rounds screen draws `roundDoors`; Score entry draws its Tees and Played at from `roundRefusals` (`roundRefusalsFor`, the very map `roundRefusal` reads the action's answer out of), and Tournament details' Played from, Flights' Tees for each flight (`FlightBoard`, `FlightTeeSelect`) and Entries' Tees for one player are drawn with `acrossRoundsRefusal` — the call `setEventDefaultTee`, `setFlightTee` and `setPlayerTee` refuse with, a REQUIRED prop on each — so none is offered and then refused (round G594-1, 10 Nov; `e2e/tees-shut-once-frozen.spec.ts`). Thirteen actions ask it (`round-changes-ask-the-rounds-rule.test.ts`); the matrix holds every format × stage type × step × field size, and the recompute against the Rules by hand (`matrix.test.ts`, "an upstream edit to a round"; "an allowance changed after play").
- **May the tee sheet be changed now** (J12, state machine PR 7c, 2026-11-12 — the tee-sheet row of section 3, lock scope `teeSheet`): ONE function, `teeSheetChangeAllowed(facts, ask)` in `domain/tee-sheet-change.ts`; its step is the ROUND's (completed · scores in it · a saved sheet · none, from `RoundFacts`, with `teeSheetPublished` a REQUIRED fact). Open at every step, a PUBLISHED sheet says what players were told (`teeSheetWarnWords`, the count is `teeTimeNotices`' own diff), a round with scores keeps its started groups by the per-group locks (`slotLocks`; a whole re-draw must keep them, `startedGroupsRefusal`) and later rounds are their own, and ONLY a completed tournament refuses, with Reopen as the way out. Its server door is `teeSheetVerdictFor` (`services/tee-sheet-change.ts`), asked by `saveTeeSheet`, `setTeeSheetPublished`, `placeInTeeGroup`, `moveInTeeSheet` and `replaceInTeeSheet` in place of the field rule's `place-in-group` (still a field change kind, but no tee-sheet action asks it); the Teams screen draws its controls from `teeSheetDoorsFor`. Tests: the table (`tee-sheet-change.test.ts`), the matrix cell "an upstream edit to the tee sheet", the audit (`tee-sheet-change.audit.test.ts`, every action refused at the server when completed, byte-identical rows) and the sweep that refuses a sheet writer that skips the door, with controls (`tee-sheet-writers-ask-the-rule.test.ts`). Recent changes: `tee-sheet.changed`, by count, no name.
- **Member or guest** (the no-email player identity, PR 1, 2026-11-07; Ajay: members may enter without an email, a guest — "Guest (not a club member)" — needs none). Stored as `Player.standing` (A039, no backfill). ONE module, `domain/entry-standing.ts`: `entryStanding(entry)` reads a stored entry ("" = before A039 = member; anything unknown = member, never the guest that later work anonymises), `readStanding` checks what a caller sent, `defaultStanding({ written, email, handicapId, rosterMatch })` is Ajay's CSV default with every input required, and the words (`standingHint`, `STANDING_CHOICE`, the preview's) live beside it. ONE reading of an entry list, `planCsvSignups` (`domain/csv-signups.ts`), for both `previewCsvSignups` and `importCsvSignups`, so the preview cannot promise what the import does not do. Doors: `addSignup` (the organizer's choice), `importCsvSignups` (the preview's switches, re-read by `readChoices`), `addMembersToEvent` (the roster: member). An entry without an email no longer gets refused at any organizer door: `codesOnForAnEntryWithoutEmail` (`services/round-codes.ts`) turns Round Codes on beside email instead, one place for all three. Tests: `entry-standing.test.ts` (Ajay's table row by row, the club's `ORG_GUEST_ROLES` word); sweep: `standing-is-asked-one-way.test.ts` refuses member-or-guest worked out from an email anywhere else, with a control for each banned shape.
- **Who is DNS, and where it shows** (PR B): withdrawn, no hole on any card, in a launched tournament — `didNotStartStandings` in `loadEventState`. ONE reader adds them: `resultsSheetRows(state)` (organizer Leaderboard, Reports and its CSV), beneath WD and above DQ; `standingRows` (the live boards) never does. The words are `unrankedNote` ("DNS — did not start"), `exportStatus` ("DNS") and `resultsLegend`.

- **Which entries are this viewer's to play, and who the viewer is** (J39/J40 PR 1, 2026-11-13): an account or a guest's player link. ONE function, `myPlayerIdsFor(who, eventId)` in `services/me.ts` (an account by `myPlayerIds`; a guest by its pass's entry, only in its own event, only while confirmed — `mayPlayThroughLink`); ONE viewer, `playerViewSwitch` / `requirePlayerViewer` (`player-viewer.ts`, `page-helpers.ts`), resolved per event; ONE live-pass rule, `passRefusal` (`domain/player-link.ts`, told the club's day). Held by `a-guest-acts-only-through-its-list.test.ts` and `a-guest-reaches-only-its-entry.audit.test.ts`.
- **Who somebody is in messaging and notices, and who acts** (J39/J40 PR 2, 2026-11-14). ONE who-key: an account's lower-cased email, or `guest:<playerId>` (`guestWhoKey`, `domain/messaging.ts`); ONE answer to which keys reach an entry, `whoKeysForEntry`; ONE resolver of who acts for a messaging target, `messagingContextFor` (`messaging-viewer.ts`, built on PR 1's `guestActorFor` precedence, so the screen and the save cannot disagree); ONE place a person sits, `membershipFor(viewer, eventId)`; ONE sender, `sendPushTo(whoKeys)` (`services/push.ts`), whose routing (`routesFor`: a guest's row only while `livePass` holds at its version) the notices-off count `noticesOffAmong` shares; ONE rule for whether a moved round is news, `roundMovedNotice` (`domain/round-moved.ts`); ONE reader of whose direct messages are off, `directMessagesOff` (`services/messaging.ts`, both records: `Member` by email, `PlayerPass` for a guest), asked by the endpoint and the picker alike (#1133 review PE-2; `direct-messages-off-is-one-rule.test.ts` refuses a second filter on the switch). Held by `a-guest-is-messaged-by-key`, `a-guest-push-dies-with-its-link`, `round-moved-tells-the-field` (audit), `a-who-key-never-comes-from-the-caller` and `old-messaging-field-names-are-gone`.
- **Which door a typed code opens** (plan row 4c, simplicity cut 1, 2026-11-17). ONE door, `openAnyCode(input, client)` in `services/code-door.ts`, pressed by every code box (`openCode` / `openCodeForm` in `actions/code-box.ts`; /play's box and /p's): the code's SHAPE is read from the whole input by `codeShapeOf` (`domain/code-shape.ts`: 8 round symbols, or 12 Crockford), the guess budget is chosen by that shape in `guessGate` (never by the box: nothing exported takes one), and each shape has ONE lookup (`lookupEight`, the only redemption reader of `Stage.accessCode`; `passForCode`). Every failure says `CODE_WORDS.opensNothing`, every code throttle `CODE_WORDS.tooMany`. The round's second step (`claimPlayerSlot`) asks the same gate and lookup. Both shapes take the same gate steps from one lane table (`LANES`): the client's budget (one shared bucket where no address can be read), the platform alarm, the slow pace while it stands; the eight's figures are `eight-char-alarm` 300 an hour and `eight-char-slow` 12 per 15 minutes (`eight-character-codes-share-one-bucket.test.ts`). A sign's address is built by `roundCodeLink` only, and a link code's alphabet, length, reader and input cap (`MAX_CODE_INPUT`, 64) live in `link-code-format.ts` only (`one-door-for-a-typed-code.test.ts`). Held by `one-door-for-a-typed-code.test.ts` (no second reader, no box, no per-kind sentence, no truncation), `code-shape.test.ts` (a property over personal codes), `one-code-door.audit.test.ts` and `e2e/one-code-box.spec.ts`.
- **Who gets a player link slip** (J39/J40 PR 3, 2026-11-14). ONE function, `slipsFor(entries, { today, lastDay, onlyNew })` in `domain/player-link-slips.ts`: a confirmed guest whose link is not turned off and still opens on the club's day — asked of `passRefusal`, never a second copy of the live-pass rule. The Print kit's counts (`slipSummary`) and the print action (`printSlips`) both ask it, so the button cannot promise a number the sheet does not print. "Out of date" is `slipOutOfDate` (`slipPrintedVersion < version`), read by the panel and by "Only new slips" alike. Held by `player-link-slips.test.ts`, `player-link-slips.audit.test.ts` and `a-player-link-is-never-on-a-shared-print.test.ts`.
- **Whether the guest button is open, and what a guest's approval needs** (J39/J40 PR 3B, 2026-11-20). ONE judgement of "are entries open on the link", `entriesOpen` told the club's day, asked through `judgeEntries` (`services/registration.ts`) by the member page, the closed-link page (`closedRegistrationFor`), the typed entry code (`entryLinkIsOpen`) and the morning reminder (`entriesClosedFact`); ONE answer to the guest button, `guestEntryRefusal` (`services/guest-entry.ts`); ONE rule for the committee's figure, `figureRefusal(scoringBases, name, hasFigure)` (`domain/committee-figure.ts`, shared with Replace's guest branch), with `figurePayload` at the boundary; ONE minting of the entry code, `ensureRegistrationCode`, which draws clear of both `Stage.accessCode` and `Event.registrationCode` (the three round-code minters check the second table too). Held by `entry-code-lookup-has-one-caller.test.ts`, `registration-code-lifecycle.audit.test.ts`, `a-self-entered-guest-is-approved-as-a-guest.audit.test.ts` and `guest-figure-payload.test.ts`.

### 3 The venue (course, card, tees)
- Tees: `teeIdFor` is the only resolver. Round's tee bypassing `teeForPlay`: handicap-record.ts:198, 207 pass `event.defaultTeeId` raw. Flight-tee map built FOUR times (five before `courseHandicapForPlayer` was deleted on 2026-10-13): handicaps.ts (canonical `flightTeeByPlayer`); handicaps.ts in `handicapsForRound`; tournament.ts:1224 (documented separate); handicap-record.ts:150.
- Card: chain `cardForStage(courseForRound(venue, event) ?? resolveCourse(event), stage)` hand-assembled at foursomes/page.tsx:238; actions/tournament.ts:3261, 5444; expenses.ts:845; league.ts:154; skins-pot.ts:254-270; tournament-result.ts:62-65; round-card.ts:43; handicap-record.ts:172.
- Event-level stroke index for match tiebreaks: tournament.ts:1335; regroup.ts:517 (documented); week-view.ts:239 (documented); head-to-head.ts:76 (no documented exemption). **Folded 2026-11-06 (J26)**: each match's own card, `matchCountbackIndex` in course-resolution.ts via `countbackCardsFor`; no reader holds the tournament's index for a match (`the-countback-card-is-the-match-venue.test.ts`).

### 4 Handicap
- Course-handicap conversion, FOUR pipelines: `courseHandicapMap` (boards, pots, sides; carries 6.2b); `handicapsForRound` -> `explainHandicap` handicaps.ts:146 (tee name / "rated" at entry/page.tsx:531, me/card/page.tsx:409, `teeNamesForRound`); `courseHandicapForPlayer` (had no callers; DELETED 2026-10-13); handicap-record.ts:227. The last three give no 6.2b strokes.
- Playing handicap in a round: five readers pinned by every-reader-*.audit tests (deliberately unmerged). Since 2026-10-14 their ARITHMETIC is one function, `playingHandicapInRound`; what each reader hands it (which tees, which field, which row) is still its own and still pinned by those tests. Because they now agree by construction, the function is pinned to the Rules by hand in `a-round-is-priced-one-way.test.ts`.
- Deferred register: a singles net match is derived with no allowance while its screens apply one. CLOSED 2026-10-14 — and it was the strokes for the pars that differed, not the allowance; one chain now (`playingHandicapInRound`).
- **Who needs strokes from the committee** (lane N, PR A, 2026-11-14): a round scored net, a player with no handicap index, and nothing given (`override`) or frozen for them. ONE rule, `needsCommitteeFigure` in `domain/committee-figure.ts`, every argument required; ONE list, `playersNeedingFigure` / `needsStrokesFor` in `services/committee-figure.ts`, which the band on Rounds & formats, the launch warning, What's next, the setup rail's to-do, the notes on Entries and Teams & pairs, and Replace (`candidateWhy`, folded from #1141) all read. Its words are built once beside it, with `SINK_LIVE` (false until PR B stops the pricing chain scoring such a player from a stored index 0); `scoredAsScratch`, beside it, names a player the first card froze at that scratch figure, whose way on is the staff correction `correctRoundStrokes` a required argument of each builder. The sweep that refuses a second copy is `no-index-is-asked-in-one-place.test.ts` (a "no index" question within six lines of a "net" question, outside the rule's file; with a control). Pinned to the Rules in `committee-figure.test.ts` (18 strokes at 95%: 1710 hundredths, 17) and against real rows in `no-index-in-a-net-round.audit.test.ts`. Still a second answer until PR B: the pricing chain itself (`resolveRoundHandicap`'s `member ?? 0`) does not ask.

### 5 A card
- Per-hole formulas are single (`stablefordPointsForHole`, `modifiedStablefordForHole`, `holeStrokesReceived`). But the LOOP over a card is written six times: `computeStrokeCard` stroke.ts:115; `aggregateStroke` stroke-agg.ts:176; `cardPoints` card-points.ts:19; points-standings.ts:221-236; expenses.ts:1018-1027 with derived-games.ts:131 (low-net pot); team.ts:106-127, 265-276. They disagree on a played hole: `s == null` (stroke.ts:167; points-standings.ts:227) vs `s <= 0` (stroke-agg.ts:221; card-points.ts).
- A card written WHOLE over a newer one (2026-11-09): ONE rule, `overwritesUnseen` in `domain/pending-card.ts` (content revisions, `cardRevision`, at the round's length; the same card twice is not a conflict). The stroke card asked it inline in `scorecard-write.ts`; the console's match card (`saveMatchHoles`) did not ask at all, and a hole-1 save replayed after a committee sign-off undid it (round G571-4, WebKit). Both ask the one function now (`a-stale-match-save-undoes-nothing.audit.test.ts`); the match card names every card the server might hold after patchy signal (the acknowledged one, those with no answer, the one before the tap) and `overwritesUnseenFromAll` asks `overwritesUnseen` of each. CORRECTION, same day (CI run 42627107451's traces): the G571-4 replay was not the console's card but the TAP card (`MatchKeeper`, which a cup session's Score entry draws) — its copy kept on the phone, left there because the page was left before the save's answer came back, taken up and sent whole by the reloaded card after the sign-off, through `keepMyMatchHoles` with no starting card. Two rules close it: `recoveredMatchCard` (a recovered copy is sent only when it adds holes and changes none the server drew; forgotten when the server holds all of it; forgotten and said on a disagreement) and `unanchoredMatchSave` (a save naming no starting card may not change a signed-off result; the same card twice is taken without a write). Still unconditional over a result NOT signed off: `keepMyMatchHoles`, and the match stroke card (`saveMatchScorecard`).
- What a phone does with the card the club holds (2026-12-11): ONE rule, `takeInStored` in `domain/card-write.ts` (a hole only the club changed is taken, a hole only the phone changed is kept, both changed: the club's stands and is named), applied by ONE hook, `useClubCard` (`components/useClubCard.ts`), for a partner's card (`GroupScoring`) and a player's own, by round code (`PlayCardStep`) or signed in (`PlayerCard`, since 13 Dec 2026): the first send, the retry, Try saving again, Certify and a copy found on the phone. It moves what the phone has READ only together with what it SHOWS; moved alone, the next save put the old figure back over the committee's correction. `keptHolesOver` asks it too. The match card (`match-card-base.ts`) carries its read with each queued card instead and shares `adoptStored`. The last card a phone had stored is kept for the tab (`landedKey`): a page loaded again can be drawn before a save that has just landed, and the hole in the way is then this phone's own, taken in and said as that, never put to the player as somebody else's change (F-CARD-1). A copy found on the phone goes through `foundOnThePhone` (12 Dec 2026), which is `keptHolesOver` and never loses a hole to the next one scored. Tests: `an-own-card-loses-no-hole-to-a-reload.test.tsx`, `a-hole-found-on-the-phone-stays-on-the-card.test.tsx`, `a-round-code-phone-keeps-the-committees-correction.test.tsx`, `a-partners-hole-is-never-lost.test.tsx`, `card-write.test.ts` (all 64 ways one hole can stand).
- A card saved from an older screen, at every door (2026-12-12): the rule is `writeWhatChanged`, and each table has ONE writer that asks it: `writeScorecard`, `writeMatchSideCard`, and for a side's card `writeTeamCard` (`services/team-card-write.ts`; the console, the signed-in player and the round code; a hole is its strokes or "P", picked up). Where two people scored one hole the two cards put to a person come from `twoAnswers` (`domain/card-write.ts`): they differ only on the holes both changed. A match worked from its cards is worked again if a card lands meanwhile (`untilTheCardsStandStill`). What is typed on Score entry and not saved is kept by ONE rule, `domain/kept-typing.ts`, through ONE hook, `useKeptTyping`; it is never sent by itself. The file imports read each row's card as they write it, and a blank in the file leaves the saved score (`blanksKeepSaved`, `domain/score-import.ts`, 13 Dec 2026). Who won each hole, TAPPED on a phone, is the same rule through its own writer, `writeTappedHoles` (`services/tapped-holes-write.ts`; the round code and the player app), and `MatchKeeper` holds its holes and its read as one, as `MatchStrokeKeeper` does (C2). Tests: `a-stale-team-card-overwrites-nothing.audit.test.ts`, `two-phones-one-match.audit.test.ts`, `two-phones-tap-one-match.test.tsx`, `typed-scores-survive.test.tsx`, `kept-typing.test.ts`.
- Which round's card, and which match (13 Dec 2026, H9): My card shows ONE answer, `cardRoundFor` (`domain/my-card-round.ts`): on its day of play at the club, the last card begun until it is signed; otherwise the player's own round, with the earlier card named over it (`earlierCard`, which Today asks too); or the round pressed for, and with several rounds today that is any of them, each named over the card. My match opens by `matchToOpen` (`domain/my-match-open.ts`) and is then named in the address. Every component that keeps scores in state is keyed by ITSELF on its round, player or match (`the-next-round-opens-its-own-card.test.tsx` sweeps them), and the server refuses a save or a signature for a card drawn in another round (`drawnForAnother`, `domain/card-drawn-for.ts`). A Final result over holes nobody here has seen is `resultOver` (`domain/result-over-holes.ts`), at every door that writes one; the same result typed again over a concession that door takes off is written, never "already there". What a casual card sends and what it has read are taken at one moment (`StrokePlayEntry`, `TeamEntryClient`), and the last tap goes when the screen is left (`usePendingCard`).
- To-par: EIGHT places, no shared function: stroke.ts:198; stroke-agg.ts:225 + tournament.ts:2208; stroke-countback.ts:249; team.ts:172; team.ts:285; PlayerCard.tsx:222-237; ScorecardTable.tsx:349-363, 569; HoleByHoleCard.tsx:271-281 (`== null`, so a 0 counts).

### 6 A round
- **Money's two halves, and where a field's games are offered** (R8a, 23 Nov 2026): every money control is in exactly ONE part, offer (before play, Prizes & side games) or settle (after the result, Winners & money), by the action it presses (`moneyPartOf`, `domain/money-parts.ts`, not `partOf` which is the field rule's and not the arithmetic file `money-layout.ts`); an action that asks the `money` lock must be in the offer. A field's pots and contests have ONE home, `fieldGamesHome({ casual })`: Prizes for a tournament, `/group-games` for a casual round, asked by both pages (`money-parts.test.ts`, with controls). The sink (`gameNets`) and `stakeFor` are untouched.
- **Which screen draws a money control, which half of the prize table, and where the groups' games are** (R8b, 23 Nov 2026): once Winners & money is shown each control is drawn on ONE screen (`moneyScreenOf`: the offer and each pot's or contest's own card on Prizes & side games, the winners, the kitty and settling up on Winners & money, a player's request and shared cost on `/me/money`); the prize table's halves are `prizeTableHalf(screen, moneyShown)` (`PrizesClient`'s `part`), the settle half is ONE component read through ONE loader (`SettleHalf`, `settleHalfFor`), the groups' games ONE body (`GroupGames`) mounted by `groupGamesMovedTo(role, casual, shown)` (the `MOVES` row, through `relocate`), and the field a winner is picked from is `prizeFieldFor` (`money-parts.test.ts`, with controls; `the-new-money-page-reports-nothing-live.audit.test.ts` asks the page's loader on a live round). No figure is worked out on either page: the sink (`gameNets`) and `stakeFor` are untouched.
- **Rounds & formats, drawn once** (R4, 22 Nov 2026): the controls live in `components/rounds/` and BOTH the old screen and the redesigned one mount them (`useRoundCtx` holds their state), so a rule is written once: `Stage.scoreInput` has ONE writer, `writeScoreInput` in `RoundScoreInput.tsx` (`one-writer-of-score-input.test.ts`, with a control); a round's default day is `defaultRoundDays` (`domain/round-dates.ts`); the tee a round inherits at a course is `inheritedRoundTee` (`domain/inherited-tee.ts`, not in the arithmetic file `handicap.ts`); the citation of a default allowance is `allowanceSource` (`round-allowance.ts`). The redesigned screen computes none of a ring, a chip, a mark or a lock: the page reads them from the machine (`roundRing`, `courseDayOf`, `markOf`, `screenLocksFor`) and hands them down.
- **Best Ball's figure, per side** (S7, PE review 9 Dec 2026): ONE table, `bestBallAllowance(sideSize, countBest, headToHead)` in `round-allowance.ts`; ONE way a sheet says it, `teamAllowanceShort` (the printed card and the event report); ONE answer to which sides a round is played in, `sidesOfRound`; `sideAllowance` a REQUIRED field of the round's row, built for the whole event by `eventRoundHandicapRows`. Worked by hand in `matrix-best-ball-allowance.test.ts` and `best-ball-one-figure-on-every-screen.test.ts`; `round-allowance.test.ts` refuses a second copy of the table (with a control).
- **Whether a Best Ball round keeps the figure it began at** (GPL ruling 9, PE review of #1701, 9 Dec 2026): ONE question, `roundKeepsTheFigureItBeganAt(atChange, rows)` in `round-allowance.ts` — a round frozen before the per-side figure, or a round of an event under way when it landed (`Stage.bestBallAtChange`, marked once by A061). The loaders, the freeze, a joiner and the rules sheet ask it; the notice and the presses are `domain/` and `services/best-ball-at-change.ts`. Worked by hand in `best-ball-event-under-way-keeps-its-figure.test.ts`; `round-allowance.test.ts` refuses a second answer (`roundFrozenBeforeSideAllowance(` or the mark read anywhere else, with a control).
- **Where a round's draw is made, and where the cup's settings are** (R4d, 23 Nov 2026): `roundDrawHref` (`domain/round-draw-door.ts`) asks `drawSections(...).built` BEFORE `relocate`, so a round Tee times & draw does not build (a match or knockout round) keeps its draw and third place on Rounds & formats; when R9b or R9c builds a family the link moves with no edit. The cup's points to win and holder are ONE `CupTile`: on Rounds & formats while it is shown (`CupSettings`), on the cup page otherwise (`CupLineup`'s required `settingsHere`, set from `screensShownFor`). A sentence that explains a setting is ONE `InfoOrFace` (`components/setup/InfoOrFace.tsx`): on the face of today's screen, behind an ⓘ on the new one (`RoundCtx.redesign`). Mounted-once tests: `rounds-screen.render.test.tsx`.
- Finished: ~14 named predicates + ~30 inline. `resolveMatch(...).complete` read without `matchIsOver` (an empty [] card reads complete and halved): domain/standings.ts:108-120, 295; tournament.ts:2566, 3534; single-match.ts:76-79; tournament-result.ts:161-163; finish-order.ts:38; actions/tournament.ts:2356, 2962, 3382; ScoreEntryClient.tsx:274, 490.
  **Measured 2026-10-14**: 0 of 6,528 stored matches hold `[]`, and every creator writes a card of blanks, so those readers cannot meet one in what is stored. Two WRITERS could store one, and did not clean what they were sent: `saveMatchHoles` (an empty list read as finished, scored and queued for sign-off; `["A"]` as an eighteen-hole match won 1 up; a hole that is not a result stored) and a file of hole-by-hole results (an empty row stored as `[]` and stamped scored). Both now clean to the round's length and ask `matchIsOver` (`a-match-result-is-a-card-of-its-length.audit.test.ts`). And the round-code door asked "every hole filled", so a match won 5&4 could not be handed in whole and was never stamped scored; it asks `matchIsOver` now, and its screen `matchIsOverAfter` (`play-score-entry.audit.test.ts`, `render.test.tsx`). **Not covered by any test**: the round-code screen's hold-back of a decided card under whole-round entry (a break of it was NOT CAUGHT); a regression costs a player a few taps, or the Final result box, and not a result.
- "Any stroke": `> 0` at cut-ready.ts:126; stroke-cut.ts:180; round-cards.ts:112 vs `!= null` at expenses.ts:513, 557; skins-pot.ts:291, 545; domain/skins-pot.ts:103; points-standings.ts:152; playing-history.ts:113.
- "Card full": scorecard-write.ts:97; actions/tournament.ts:2798; PlayerCard.tsx:208; PlayCardStep.tsx; tournament-switcher.ts:91; actions/play.ts:229.
- "Round official", two spellings: `closedAt != null` (leaderboard/page.tsx:233; me.ts:492, 634; expenses.ts:823, 1963; week-view.ts:484) vs `closedAt || event.status === "completed"` (expenses.ts:543, 1994; tournament-result.ts:263, 279, 355).
  **Checked and consistent** (2026-10-14): completing a tournament closes every open playing round, nothing else writes "completed", and 0 open rounds in 135 completed tournaments (read-only). The two spellings agree on everything stored.
- Ranking: ~12 orderings, 4 numbering routines, no shared comparator. Individual stroke: tournament.ts:2271-2362 inline comparator + rank pass (twin `rankByCountback` has no callers but its test). Modified Stableford points-standings.ts:254 inline. Team teams.ts:555 (no countback). Prize pickers prizes/page.tsx:99-105 inline sort on raw gross/net, no countback. TWO exported functions both named `compareOnBasis` (stroke-countback.ts:256 relative to par; week-basis.ts:179 raw). Place numbers come from components via `placesByValue` with each caller's own rule.
  **Done for the stroke board and the prize pickers** (2026-10-14): the board's sort and rank pass take the basis (`orderOn`), and the pickers ask it for gross and for net (`strokeStandingsOn`), so a tie for Best gross in a net medal goes to countback on the gross cards rather than to T1 (`a-gross-prize-tie-goes-to-countback.audit.test.ts`). **And the team boards and Modified Stableford** (2026-10-14): six readers numbered team sides on the figure alone, and the team sort broke a net tie on GROSS; the Modified Stableford board broke a points tie on the lower gross while its three readers shared on points. Both now order level rows by countback on their own card and decide the place where the rows are built (`TeamStanding.place`, `ModStablefordRow.place`); every board, sheet, export and Today screen prints it (`a-side-is-placed-by-countback.audit.test.ts`, `a-points-board-is-placed-by-countback.audit.test.ts`, sweep `a-side-is-placed-once.test.ts`). Still their own, on purpose: skins (a tie in skins is shared) and a pairs' season total, neither of which has one card to count back on. **A league's season table was on that list until 2026-10-21, on a false premise**: a stroke or points season DOES have a card to count back on — the board counts back on the last round, as a multi-round competition is decided — and the week sheet was building its own table besides (see layer 7).
  **And a match-play table's ties** (2026-11-07): the players' table (`rankPlayers`) and the league of clubs (`orderClubs`) each applied head-to-head their own way — a pair's own meeting for the shared place, an intransitive sort for the clubs — so a head-to-head cycle was placed in entry order on one and in `Array.sort`'s order on the other. Both now place a level group through `domain/level-places.ts` (the mini-league among only the tied, re-asked of any part still level; a cycle goes on down the chain; still level shares). Worked by hand in every entry order and swept for a second copy (`a-head-to-head-cycle-shares-the-place.test.ts`); the matrix and the cut's audit carry the cycle.
- **Which rules an event's boards are read by** (Golf Pro ruling 1, 12 Dec 2026): a completed event keeps the places it was published on. ONE date, `BOARD_RULES_FROM` (`domain/rule-dates.ts`, where all six corrected rules share one line, `RULES_CORRECTED_ON`, 12 Dec 2026; `rule-dates.test.ts`), and ONE question, `boardRulesFor(event)` (`domain/board-rules.ts`), asked of `Event.completedAt` and never of `createdAt`. Each rule below holds its old arithmetic beside the new and takes the answer as a required argument: `roundsOfTheCompetition` (a round rained off is not a round of the competition), `placesOnCountback`, `sideHasNoScore` and `ballsAHoleNeeds` (a side's hole counts with as many balls in as the round counts), `hasAStrokeTotal` (a Stableford card with a pick-up has no gross), `netCountbackMethodOn` (one-ball sides by fractions) and `pairTotals`. Tests: `board-rules.test.ts`, `matrix.test.ts`, `the-board-and-the-cut-say-the-same.audit.test.ts`.
- **When a cut may be made, and between which rounds** (ruling 7, 12 Dec 2026): `tableCutWaits` (a cut falls on a finished round) and `cutChangesCompetitors` (players into players, sides into sides) in `domain/cut-ready.ts`, asked by the set-up control and by the press. Which round it is taken out of stays `cutFeederOf`'s: a medal before a medal is cut on its cards, never on a round robin's table behind it.
- **Who conceded a match** (12 Dec 2026): `sideThatConceded(match)` in `domain/match.ts`, asked before the holes are resolved.
- **What a score writes over a concession** (14 Dec 2026): `scoreOverConcession` in `services/tapped-holes-write.ts`, at every door that saves a hole, a stroke card, a file of holes or a corrected venue. The concession and its day stand until the card is WON (`concessionRefusal`, the question a concession is refused by), and never go in a cup. Only a typed result takes one off outright (`clearsConcession`: `applyMatchResult`, `savePlayMatchResult`, a file of results). Every such write asks that `forfeitedBy` is still what it read. `a-concession-stands-until-the-card-is-won.test.ts` presses each door and sweeps for a second way.
- **A disputed result on the board** (2026-11-04, sprint 2 part B): the final result skipped a disputed card inline
  (`c.status !== "disputed"`) and the live board — console and public — ranked it, so one stroke round named two
  winners (proved on real rows, `a-disputed-result-stays-off-the-board.audit.test.ts`). ONE rule now, `heldFromBoard`
  in `domain/board-hold.ts` (`cardsOnBoard`, `onBoard` for a match: read as not yet played), asked by every standings
  reader — the live state, the day's result, a league week, skins / modified Stableford / Nassau, the report's cards,
  a cup's points, team match boards, interclub league points. The review queue and the finish gate still COUNT a
  dispute. Sweep `board-hold-is-one-rule.test.ts` refuses the inline exclusion in any service, with a control.
- **Who may enter a round's scores, and who keeps the card** (2026-11-04): `Stage.scoreKeeping` (group | each |
  organizer) and `Stage.endCheck` are read only through `roundScoring` (`domain/round-scoring.ts`); a player's gate is
  `playerEntryRefusal(settings, stage)` — the tournament's "staff" setting wins, then a round kept from paper cards —
  and `canEnterScores(settings, "player")`, which asked the tournament alone, is refused by
  `every-score-gate-asks-the-round.test.ts` (no exception since phase 2, 2026-11-05: `app/play/page.tsx` asks it too). One scorer per group
  is `mayKeep` (`domain/group-keeping.ts`) behind `keeperGate` (`services/group-keeping.ts`), asked by the round-code
  saves and the signed-in player's saves alike; membership of a match is `isInMatch` (`services/match-membership.ts`),
  which replaced three copies. Every new round spreads `scoringDefaults(shape)` (`every-stage-create-says-its-scoring.test.ts`).
  **Which group** is `groupKeyFor` alone: the published tee sheet's group, else the player's one match, else — on a
  CASUAL round only — the whole round; otherwise NO group (null) and each player keeps their own card (2026-11-05: a
  tournament medal with no published sheet had made the field one group, so the first save kept every card). The
  round card's warning reads the same sheets through `groupsArePublished`; the /play words are `keeping-words.ts`.
- Match "confirmed or auto-confirmed": actions/tournament.ts:2556, 3628, 3581; match-filter.ts:39; ScoreEntryClient.tsx:2051; beside `effectiveScoreStatus`.
  **Done** (2026-10-14): `disputeMatch` read the stored column, so a player could dispute a result that had auto-confirmed; it reads `effectiveScoreStatus` now, as `clearMatch` does (`an-auto-confirmed-result-is-not-disputed-by-a-player.audit.test.ts`), and `auto-confirmed-is-never-stored.test.ts` refuses the column being compared with that word. The rest are handed the effective status already.

### 7 Across rounds
- See the cut-field six versions (layer 2) and cut rule four builders.
- Round label: `roundLabel`; index-derived outside the guard's pattern: week-view.ts:602, 619; availability.ts:289; cup.ts:91, 314 (two copies); regroup.ts:567; EntryModes.tsx:397.
  **Checked** (2026-10-14): the week, availability and voice numbers count the list they are about. Fixed: a cut's refusal numbered the round among round robins only ("Round 1" for the board's Round 2); the cup's session name was written twice.
- The table after a round, two builders: the board (`loadEventState(eventId, throughStageId)`, what the cut is made on) and the week sheet's stroke season table, which summed each player's cards and ranked the totals.
  **Done** (2026-10-21): the week sheet asks the board through `standingsThroughRound` (`services/standings-through.ts`) — only the players the board gives a place, the board's place and the board's figure (`strokeRankingBasis`). Before it, the seeded Club Championship's "standings after round 2" were led by the twelve who missed the cut, on one round's gross, and a stroke league member who skipped a week went top for it. Pinned from Rule 3.3a on a cut, a no-show, a missed closed week, a missed open week and a live round (`week-table-holds-only-a-place.audit.test.ts`); the sweep `a-stroke-table-across-rounds-is-the-board.test.ts` lists every caller of `aggregateStroke` with the one round it sums. A match league's table is untouched: it was already the board's chain (`chainRoundStandings`).

### 8 Money
- `splitExactly` is the only divider; `settle`, `gameNets` single. Inline: MoneyClient.tsx:142 (preview label). Low-net pot computes its OWN net (expenses.ts:1018-1027 + derived-games.ts:131 `gross - Math.round(c.strokesReceived)`) rather than the board's.
  **Done 2026-10-23**: `potCents` sizes every pot (six copies folded); `SIDE_GAME_PAYS` (money-layout.ts) is the one table of when each game's amount may be reported, read by `gameNets` and `saveSideGame`; the low-net pot's strokes through `strokesReceivedOnHolesPlayed`. Sweeps: `money-is-worked-out-in-one-place.test.ts` (no pot arithmetic outside the money module — the preview label is its one listed exemption; one split and one settle; only billing imports a payment provider; nothing makes a transfer, payout, charge or payment link). By hand: `side-games-by-their-own-rules.test.ts`. As properties: `properties-money.test.ts`.
- **Where a named contest stands** (11 Dec 2026): `contestState` (money-layout.ts) is the one rule: open, leading, won or nobody won. `contestStatesFor` (services/expenses.ts) is the one reader of the rows; the ledger, both money screens, the organizer's card, a player's stake still at play and the report ask it. By hand: `matrix-money-finality.test.ts`; real rows: `an-unwon-contest-settles-at-the-close.audit.test.ts`; the sweep that refuses a second count: `money-is-worked-out-in-one-place.test.ts`.

### A tournament's name (2026-11-01)
- **One name in play per club** (Ajay: "what if they run same tournament twice a year?"). The rule is `domain/tournament-name.ts`: `holdsItsName` (draft, registration, ready, live; never a casual round), `nameKey` (case, spaces), `nameClash`, `freeName` (the year, then "(2)"), `nameTakenRefusal` (the words). Asked through `tournamentNameRefusal` (`services/tournament-name.ts`, every argument required) at the four doors: `createTournament` (the one writer of a new tournament since 2 Nov, which both `createEvent` and the setup questionnaire's `createEventFromAnswers` call), `cloneEvent`, `saveEvent` (rename) and `setEventStatus` (reopen), each writing through `withNameBackstop`, which turns the database's index (A036) into the same words. A lapsed club's archive keeps its status and so keeps its name, which is why unarchiving needs no door.
- **Creating a tournament** (2 Nov, the setup questionnaire): one writer, `createTournament` in `actions/tournament.ts` — the club-first gate, the plan's limits, the name, the course (home or chosen), the rounds, the event's scoring and the round codes. "Create tournament" (`createEvent`, a template) and "Set up with a few questions" (`createEventFromAnswers`, `domain/setup-questions.ts`'s draft) only decide WHAT is made. A tee's card is resolved by `teeViewsOf` (`services/handicaps.ts`) for the questionnaire's scorecard check and for `teesForEvent` alike, and a card is marked checked only by `markCourseCardChecked`. Held by `a-tournament-name-is-checked-one-way.test.ts` (both doors reach `createTournament`).
- Two of one name on a list are told apart by `tellApart` (dates the club's way, "created …" without dates, "#2" for twins of one club on one date): `/tournaments`, `/choose` and both **Start from** pickers. It replaced `/tournaments`' own `name.trim().toLowerCase()` count.
- Pinned by hand in `a-tournament-name-is-checked-one-way.test.ts`, which also sweeps for a tournament name normalised by hand, a file creating a tournament without the backstop, and a door that skips the call (each with a control); against real rows in `one-name-in-play-per-club.audit.test.ts`; as the secretary in `e2e/one-name-in-play.spec.ts`. Mutation: deleting `holdsItsName` from `nameClash` turned 4 unit and 3 audit tests red. Removing a door's own check leaves the audit green while the index exists (the backstop refuses in the same words) — the door sweep is what sees it.

### A round's day (2026-11-06)
- **One rule**: `roundDayOf(playedOn, startOn)` in `domain/round-dates.ts` — the round's own `playedOn`, else the tournament's `startOn`, else "". Read by `lastTeeFor` (`services/field-change.ts`, the late-entry cutoff) and `daysToFirstRoundFrom` (`domain/promotion.ts`, the promotion email's reply line), and by `playingRoundDays` beside it, which answers it for every round of an event at once: only the FIRST playing round is lent the tournament's first day, a later undated round has none. `playingRoundDays` is what Home's job (`services/event-next.ts`) and `services/whats-next.ts` are told, so an event dated in Event details is asked to publish its tee sheet (12 Dec 2026); only of a round a tee sheet is the question of (`asksTeeSheet`, `stage-types.ts`, which the machine's `teeSheetSaved` reads too).
- **Known divergence, left alone**: `services/club-events.ts` (`startOn: event.startOn || roundDaysOf(stages)[0]`) reads the other way round — the tournament's date first, then the earliest dated round — because it files a tournament under a season; it is not asking when one round is played.

### Is play suspended, for the screen in front of this person (2026-11-14)
- **One rule**: `playStatusForScreen(screen)` in `services/play-status-screen.ts` — the KIND of screen (`"player"`: the member's session; `"play"`: the round code's play session) chooses which of the caller's own cookies names the event, never an argument naming one. Asked by the banner `/play` draws, the siren on `/play` and `/play/board`, and the siren's poll `currentPlayStatus` (whose `screen` from the client can only choose between the caller's two cookies, `playScreenOf`). `SuspensionAlarm` takes `screen` as a REQUIRED prop, so a new screen that mounts the siren says which round it is for.
- **Known divergence, left alone**: the player layout's banner reads its own `gateEvent` (the session's event), which `playStatusForScreen("player")` reads too. J39/J40's guest link (#1125, #1132) moves the player app to `getPlayerViewer`; when it lands, the `"player"` branch here asks the viewer, so the layout and the poll stay one answer.
- Held by `the-siren-reaches-a-round-code.test.ts` (the screens ask it; the poll asks nothing else) and `.audit.test.ts` (against real rows: a round-code phone with no email; a phone holding a member's session and another club's code; a reissued code; a forged screen); as a code holder in `e2e/play-suspended.spec.ts`.

- **Where the committee can stop play** (14 Nov, simplicity cut 2): `consoleOffersPlayStop({ viewRole, step, suspended, casualRound })` in `domain/play-status.ts`, drawn once by the console's shell (`ConsolePlayStatus`). Held by `suspend-play-is-in-the-console-shell.test.ts` (one mount, with a control), `play-can-be-suspended.audit.test.ts` (the machine's real step) and `e2e/play-suspended.spec.ts` (2 presses from the tee sheet on a phone).

### Dead twins of live rules
All four deleted: `courseHandicapForPlayer` (2026-10-13), and `rankByCountback`, `seasonPosition`, `isMatchStarted` (2026-10-14).

**Checked** (2026-10-14): a stored card is parsed at 20 places in 11 files; every one but two guards against a corrupt row, every writer writes only a clean list (`isStroke`, swept), and none of 28,395 stored cards is unreadable. Left as they are.

## Most worth consolidating (most visible to a member first)
1. Card totals and to-par (8 versions, two "played" tests).
2. Low-net pot's own net vs the board's net (money).
3. Position ordering with no shared comparator; prizes page sorts without countback.
4. Field of a cut round (6 versions).
5. `.complete` read without `matchIsOver`.
6. Course-handicap pipelines without 6.2b and the raw `event.defaultTeeId` (handicap-record.ts, handicaps.ts).
7. Inline confirmed-field query (~42) and left-the-field spellings.
8. "Any stroke" and "round official" spellings.
9. Typed handicap and rating readers.
10. Hand-assembled card chain and stored-card parsing (42 JSON.parse sites).
| which sections a round's draw screen (Tee times & draw) has, which one says "Needs you", and which families are built yet | one function, before the screen draws it | `drawSections` and `needsYouSection` in `domain/draw-sections.ts` (a round takes no flights; since R9c every family but casual is built; where the knockout's flights, play-off for third and play-by dates and a cup session's lineup are drawn is `knockoutSetupOf`, `knockoutSetupPlace` and `cupLineupPlace` beside it, asked by the Bracket and Team cup pages too); `draw-sections.test.ts` (R9a, R9b, R9c), `the-knockout-and-cup-setup-is-mounted-once.test.ts` |
| which draw controls a round has ("Generate matches" for a round of sides, "Draw Round n's matches" for a round drawn from the one before), and on which screen the generator is drawn | one function each, before either page draws it | `drawControlsOf` and `matchGeneratorPlace` in `domain/draw-sections.ts`; `TeamMatchesControl` is mounted by `TeamsClient` (REQUIRED `matchesHere`) and the Tee times page only, `the-match-generator-is-mounted-once.test.tsx` (R9b) |
| on which screen an interclub league's "Draw this week" is drawn (B110) | one function, before either page draws it | `leagueDrawPlace` and `drawControlsOf(...).leagueWeek` in `domain/draw-sections.ts`; `LeagueDraw` is mounted by `LeagueSection` (REQUIRED `drawMoved`) and the Tee times page only, `the-league-week-draw-is-mounted-once.test.ts` |
| "where does this player go?": which of the field's names is on which published group, and the row or the way on that answers it | one function, before the box draws it | `findAPlayer` in `domain/find-a-player.ts` (a row opens its round at its group, `#group-<n>`, the anchor `FoursomeMaker` draws); `find-a-player.test.ts` (R9a) |
| what a league match pays when a pair is not there (conceded, did not turn up, never put up), and which pairs win for want of opponents | one function each, before a table, a meeting or the draw says it | `forfeitPoints` (`unopposedPoints` is it) in `domain/league-meeting.ts`; `unopposedPairs` in `domain/league-draw.ts`, read off the rows, with what the win pays, by `unopposedThisWeek` (both tables, `nominatePair` and `withdrawPair` ask it); what a mark means is `absenceOf`, what it writes `absenceWritten`, in `domain/absent-pair.ts`; `a-league-season-worked-by-hand.test.ts`, `a-pair-that-did-not-turn-up.test.ts` |
| a scope's lock read for work a LIVE tournament does all season (adding a round, drawing a league week): refused only once COMPLETED | one function, before the action or the screen asks | `completionLockOf` in `domain/tournament-status.ts` (`addRoundLockOf` is it, for `rounds`); asked by `refuseIfCompleted` / `completionLockFor` in `services/tournament-status.ts`; `drawLeagueWeek` asks `sides` through it (B115), `scoped-locks.test.ts`, `the-scoped-locks-return.test.ts`, `league-draw-is-refused-when-completed.audit.test.ts` |
| what a hole's score is called and how it is marked (ring, box, word) | one function, before any mark or word is drawn | `scoreKind` and `scoreWord` in `domain/score-payload.ts`; `scoreMark`, the report's `scoreShape` and `StrokePad`'s words are projections; the read-only `ScoreCell` says value, word, shots and net to a screen reader; `score-kind.test.ts`, `marks-have-words.test.tsx`, `one-mark-rule.test.ts` |
| whose score is next on a card kept for several (who is lit when a hole opens and after a press, when the group moves on, when a hole is finished, a signed card never lit) | one function each, before the card moves | `nextPlace`, `firstToScore` and `holeComplete` in `domain/card-cursor.ts`, asked by `HoleByHoleCard` for every screen that keeps a card (C2b, 11 Dec 2026); the keys are the one `StrokePad`, the double-tap window the one `useAdvanceSettle`; `card-cursor.test.ts`, `group-score-pad.test.tsx` (real presses, real gaps) |
| the par a set of tees is stored with, whether its Course Rating fits that par, and what a missing stroke index is (N-F3, N-S5, N-S2b) | one function each, before any door writes a card or a tee | `teeParToStore` (`domain/tee-par.ts`), `teeCheck` with `importedTee` and `teeNote` (`domain/venue.ts`), `clubCardToStore` and `cardBoxes` (`domain/club-course-card.ts`); asked by `saveTee`, `nameMatchVenue`, `importCourseFromDirectory`, `saveClubCourse`, `saveCustomCourse`. Held by `a-tees-par-comes-from-its-card`, `one-tee-rule-at-every-door` and `a-blank-index-is-never-hole-order` (unit and audit) |
| what an event’s next job is: the track’s Now, What’s next’s line, the status card’s press, the Now button, the count, the chip, Suspend play (EX-ORP, navigation S1) | one function, before any surface draws it | `eventNext` in `domain/event-next.ts` (stops in `STOP_ORDER`, acts in `ACT_WORDS`, the phases in `PHASE_WORDS`; read from rows by `services/event-next.ts`); `event-next.test.ts`, `one-answer-in-every-state.test.ts` (4 families x 8 phases, today’s surfaces `it.fails` until each slice wires them), `next-has-one-owner.test.ts` (`LEGACY_NEXT_READERS` only shrinks); model in `docs/navigation.md` |
| whether golf is being played today, and what each round is called today (N-LIVE, N-NOTCLOSED; GPL ruling, 11 Dec 2026) | one function, told the CLUB’s day, before the machine answers anything | `playDayOf` in `domain/play-day.ts` (the event’s phase, each round’s `RoundToday`, "Round 2 is still open"); `tournamentStatus` asks it once and carries it as `status.play` and `rounds[i].today`. The day a score went in is written and read by `services/score-day.ts` only (one audit line per round per club day). `play-day.test.ts`, `one-answer-in-every-state.test.ts`, `a-round-nobody-closed-is-not-live.audit.test.ts` |
| the word an event’s status says, so "Live" is said only on a day of play (GPL ruling, 11 Dec 2026) | one function per AUDIENCE, both told the event’s one phase (`eventNext(...).phase`), never a stored status or a date | organizer places (Events list, event bar with no track, Rounds timeline, the status card) `cardTagOf` in `domain/next-press.ts` (`listWordOf`, `barStatusOf`); public places (the board chip, `/me/season`, the event page’s kicker) `boardWordOf` in `domain/board-word.ts`, the phase carried in the cached board (`LiveBoardView.phase`); `one-answer-in-every-state.test.ts` (a cell per place per state, and the sweep that refuses a second copy) |
| how a typed help question is matched to a topic (filler words ignored, ranked by the words held, never empty when a strong word matches) | one function, before either search calls it (the wiring is a later row: `searchHelp` in `player-help.ts` and `searchGuide` in `guide-search.ts` will both call it; today each keeps its own) | `matchHelp` in `help-match.ts` (row 11, 9 Dec 2026); `help-match.test.ts` (real player questions, a nonsense control) |
| which event a press is for: the one its screen shows, refused when another is open in the browser (two tabs, an event deleted elsewhere; 12 Dec 2026) | one function, before any organizer action that writes reads its session | `sessionOnScreen` / `sessionOrRefusal` in `services/shown-event.ts`. The shells write the event they drew (`data-shown-event`), `instrumentation-client.ts` sends it on every server action (`x-shown-event`; `none` from a page with no event on it, which is refused), and no caller passes it. A request that does not say is a tab opened before the rule and is let through (`screenShows`): the header is a comparison, never the authority. A screen with a catch of its own says the refusal through `pressFailure`. `every-press-says-its-event.test.ts` reads every action and fails for one that neither asks nor says why it cannot land on another event |
| the event's first and last day: what each box does to the other, what is refused, the sentence every screen reads, and which rounds move with the event (12 Dec 2026) | one module, before a screen draws the boxes or a Save keeps them | `domain/event-days.ts`, held by `useEventDays` (Event, Event details) and kept by `eventDaysToSave` in `services/event-days.ts` (`saveEvent`, `setTournamentDates`); `Event.dates` is written from the stored days on the server, never taken from a browser; `event-days.test.ts` |
| which holes of a card are its toughest, and whether it can say (a stroke index missing, used twice or outside 1 to 18 cannot) | one function, before a level match or a level table reads them | `toughestHoles` and `toughestHolesUnknown` in `domain/match-tiebreak.ts` over `onceEach` (`domain/tee-index.ts`); read by `breakMatchTie` and `holesDiffOn` (`standings.ts`), warned of by `toughestHolesUnknownIn`; `matrix-toughest-holes-on-the-card-played.test.ts` (12 Dec 2026) |
| the order of nine holes, 1 to 9 | ranked once, from the club's own figures, before a stroke is dealt | `rankNine` in `domain/hole-number.ts` (`rankStrokeIndex` in `stroke.ts` is the same function); a card that IS a nine goes through `storedNineStrokeIndex` in `applyNine`, which ranks an order and repairs nothing; `matrix-stored-nine.test.ts` (12 Dec 2026) |
| who has a team cup once its results are final, and what is said of the sessions nobody played (N-CUPFIN, 12 Dec 2026) | one function, before any reader asks | `settleCup` in `domain/cup.ts`, read through `cupBoard(...).settlement` (the board, the team page, the television, the report and its card, honours, season places, and `refusals.complete` / `asks.complete` by the `cupSettles` fact); `matrix-cup-cut-short.test.ts`, `a-cup-cut-short-is-settled.audit.test.ts` |
| whether a press may change a team cup's lineup, and whether anything is recorded in one of its matches (H10, 14 Dec 2026) | one file, before the press and again under the event's lock | `services/cup-lineup.ts`: `cupPairsRefusal` (Teams & pairs), `cupMoveRefusal` (Team cup, Flights, Entries, a cut round that keeps its flights), `cupLineupHoldsFlights` (flights made again, field limit, a cut that re-forms them), `announceRefusal`, `leftInLineup` (Withdraw, Disqualify), `changeCupFormat`, `changeRoundHoles` (every round's holes, not only a cup's), and `lineupMatches(...).begun`, the one reader of "has it begun"; the words in `domain/cup-lineup.ts`; `the-cup-lineup-has-one-door.test.tsx`, `every-door-that-changes-a-lineup.audit.test.ts` |
| a handicap index and whether it is a nine-hole one: 22 writes of a player or a member, four of which stored the figure without its kind (H13 5 to 7, H17 F5, 13 Dec 2026) | one function, told the kind, before any row is written | `storedIndex` in `domain/stored-index.ts` (`heldIndex` copies one whole, `kindOfFigure` settles a figure nobody said the kind of, `eighteenHoleFigure` is what an 18-hole box offers and what players are put in order by, `inEighteens` the same for a whole field, `askedInEighteens` what a change is compared on); `an-index-is-stored-with-its-kind.test.ts` (the sweep), `matrix-nine-hole-index-every-door.test.ts`, `e2e/a-nine-hole-index-is-doubled-once.spec.ts` |
| which rounds make the overall result, on what basis, and which stand alone (H5 F1, F2, F5; rulings of 13 Dec 2026) | one function, before any board adds two rounds | `overallRounds` in `domain/overall-rounds.ts`, put on the state by `loadEventState` (`state.overallRounds`, `overallTable`, and `tableOfRound` for one round in its own unit); it is told which rounds are over and played (`facts`, required), so a round rained off never decides, and a cut into a final scored another way makes the final the total. Its words are `totalNote`, `roundNotices` and `ownRoundHeading` beside it. Which table a screen opens on is `withBoardRound`: the stand-alone round in play, else the overall. The live board, the television, the organizer's boards, the phone, the week sheet, the report, the prize places, honours, the result file and the season points read those; `the-overall-is-asked-in-one-place.test.ts` refuses a second copy, `totals-over-several-rounds.test.ts` and the cells in `matrix.test.ts` are worked by hand (13 Dec 2026) |
| which pairs have a total over the rounds, and why one has none (H5 F3) | one function, before a table, a card or the report names a winning pair | `eventPairTotals` in `services/pair-totals.ts` over `domain/pair-totals.ts` (a pair is its players, by id; `noTotal` is the reason beside it); `a-pair-keeps-its-own-total.test.ts` (13 Dec 2026) |
| how much of one round's points goes into the next, as the rules sheet prints it (H5 F8) | one function, before either rules page says it | `carryAfterRound` in `lib/format-chain.ts`: the share is kept on the round it goes INTO, and the sheet is the round it comes OUT of (13 Dec 2026) |
| whether this person is shown the standings (14 Dec 2026) | one function and one list, before a screen or a payload carries a place, a leader or a pot the standings settle | `canSeeLeaderboard` with `STANDINGS_SCREENS` beside it in `lib/tournament-settings.ts`; asked by `requireScreen`, the menu (`navForRole`), `meFor` (`standing.held`), the voice answer, the cup card on Today, the report (`reportAudienceFor`, and `reportFor` at the sink) and the money (`money-shown.ts`). One sentence where they would be: `STANDINGS_HELD`. `a-private-board-is-private-everywhere.test.ts` sweeps every screen; `.audit.test.ts` reads real rows |
| what money a viewer is shown: which games, whose balances, which winners | one door, told who is looking, before a screen reads the money | `moneyShownTo`, `roundMoneyShownTo` and `gamesShownTo` in `services/money-shown.ts` over `seesPot` (`domain/pot-audience.ts`) and `ranksTheBoard` (`domain/derived-games.ts`); no screen reads `moneyFor` or `roundMoneyFor` itself (14 Dec 2026) |
| what ends when somebody stops being club staff, and who organizes an event left with nobody | one function, in the same transaction as the club seat | `endStaffAccess` in `services/access.ts`, asked by removing, making a Member and leaving; its words in `domain/staff-leaving.ts`; `leaving-a-club-ends-every-event-seat.audit.test.ts` (14 Dec 2026) |
| who is in the field, for a press or a conversation | one function: a confirmed entry at the address, whatever its letters' case | `myPlayerIds` in `services/me.ts`; asked by messages, side games, contests, a side's card and confirming or disputing a match (`playsInMatch`); a round code asks the same of its player on every request (`getPlaySession`); `in-the-field-is-one-answer.audit.test.ts` (14 Dec 2026) |
