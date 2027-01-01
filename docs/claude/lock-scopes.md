# The lock scopes: which action asks which, and what money locks

State machine PR L (20 Nov 2026), after 9b. The machine knows nine scopes (`LOCK_SCOPES`, `src/lib/domain/tournament-status.ts`):
`details`, `rounds`, `field`, `flights`, `draw`, `sides`, `cup`, `money`, `teeSheet`. A banner that says "Locked" over a control
that still writes is worse than no banner, so **each scope is asked by something**, and
`src/lib/__tests__/every-lock-scope-is-asked.test.ts` is the sweep that says so (with controls). A scope added to the machine
with no asker is red the day it lands.

| Scope | Locked when | Asked by |
| --- | --- | --- |
| `details`, `rounds`, `field`, `flights`, `sides` | launch (way out: the committee correction), completion (Reopen) | `refuseIfLocked(eventId, scope, what)` in `actions/tournament.ts`, `teams.ts`, `setup-suggest.ts` — listed in `the-scoped-locks-return.test.ts` |
| `draw` | a flighted knockout: results, completion | `refuseIfLocked(eventId, "draw", "change the flights")` inside `flightsOpenForChange` in `actions/tournament.ts`, which every flight action calls (PR L2: it keeps only the "arranged in flights" precondition and the state load; WHEN the draw is shut is the machine's, the same answer the Bracket banner draws) |
| `teeSheet` | completion only (Reopen) | `teeSheetVerdictFor` (the one rule `teeSheetChangeAllowed`); `scoped-locks.test.ts` holds `locksFor(f).teeSheet.locked` to `!teeSheetChangeAllowed(…).ok` over every family, status, step and change. Hiding a shown sheet is also refused once the round has scores or a group has started (`shownSheetStays`, asked by `hideSheet` under the Event lock): no scope, and no committee correction, opens it |
| `cup` | launch (the committee correction), completion (Reopen) | `createCupTeams`, `renameCupTeam`, `setCupPlayerTeam` |
| `sides`, read COMPLETION-ONLY (B115) | completion only (Reopen) — **never at launch**: a live league is drawn every week | `drawLeagueWeek` asks `refuseIfCompleted(eventId, "sides", "draw a league week")`, through `completionLockOf` (the reader `addRoundLockOf` is too); a first draw and a redraw, season week or play-off alike. Scores on a week stay refused by their own sentence. **B124:** the delete and every create are ONE transaction (a reader never sees a half-drawn week), the event row is locked `FOR UPDATE` and completion is read again inside it (`refuseIfCompletedFresh`, uncached) so a completion that lands after the first check refuses the draw and writes nothing, and the payload is parsed first (`cleanLeagueDrawRequest`, `league-draw-payload.ts`; `replace` must be exactly `true`). The screens (Tee times & draw, Teams & pairs) draw `completionLockFor` as `LeagueDraw`'s `locked`. Not `refuseIfLocked(…, "sides")`: that would refuse a live league. **B115b (PR A):** the same completion-only reading now covers ALL SIX league writes (the sixth, `markAbsentPair`, "record a pair that did not turn up", since 14 Dec 2026): `nominatePair` ("nominate a pair"), `withdrawPair` ("withdraw a pair"), `setLeagueSettings` ("change the league's settings") and `setPlayoffHoleWinner` ("record a play-off result") each call `refuseIfCompleted(eventId, "sides", what)` directly (never through a league-local wrapper), after the role and the payload (`league-payload.ts`: strings only, at most two player ids, a reason of 3 to 200 characters) and before any row is read or written. **A league's Teams page reads the sides lock completion-only** (`completionLockFor`, when `isLeaguePointsSystem`): its banner, its side cards and its League section take that ONE value (`LeagueSection` has a required `lock` prop; `PairBuilder`, `LeagueSettings` and `PlayoffDecision` take `locked`), so a live league shows no "is live" banner and a completed one shows "Locked because the tournament is completed." with Reopen. **A league's sides have one door, the League section:** `createTeam`, `deleteTeam`, `addTeamMember` and `removeTeamMember` refuse a league (`leagueRefusal`, `LEAGUE_SIDES_REFUSAL`, asked before the lock) because they skipped the club-roster rule, and the side cards are drawn read-only. Every other tournament keeps the blanket `sides` lock. |
| `money` | completion only (Reopen) — **never at launch** | the OFFER-side actions below |

## A completed event closes EVERY result writer, not only the stroke (data audit, 6 Dec 2026, items 4 and 5)

`refuseScoreWriteIfCompleted(eventId, what)` (`services/tournament-status.ts`, the `rounds` scope read COMPLETION-ONLY; #1485 made it, this reuses it and writes no second lock) is the ONE check for a result. Beyond the score writers it is asked by: a knockout's `setBracketWinner`, `setBracketResult`, `recordTieResult`, `undoTieResult`, `recordWinnerWithoutAMatch` and `takeBackWinnerWithoutAMatch` (a flight that holds one player), `approveBracketReport`, `rejectBracketReport`, `reportBracketResult`, and "Check the draw" (`checkTheDraw`) (the final's champion can no longer be tapped away, which reopened the draw); the sign-off `disputeMatch`, `reopenMatch`, `confirmMatch`, `confirmMatches`, `disputeScorecard`, `approveScorecard`, `approveRound`, `reopenScorecard` and the round-code `confirmPlayMatch`, `disputePlayMatch`, `disputePlayCard`; `disqualifyPlayer` and `reinstatePlayer` (a ruling after the close goes through Reopen, on the record); `setRoundHandicapOverride` and `applyRoundHandicapToRest`. A press whose action returned nothing now returns `{ ok, error }` so the screen says it where the press was. **The way back is Reopen. The money LEDGER never asks it** (`setPrizeWinner`, `setContestWinners`, settling up: they are done after the result is final).

**Suspend play and Resume play ask it too** (28 Dec 2026): a final result has no play to stop. Both write only where the row is not
completed (`writtenUnlessCompleted`, `actions/play-status.ts`), so a completion landing under the press refuses it as well, and with no
lock to wait for. Audit: `play-can-be-suspended.audit.test.ts`.

**The class sweep** is `every-score-writer-asks-the-completed-lock.test.ts`: it reads every exported action in `src/app/actions` through `readSource` and finds the ones that write a result table (Match, MatchScorecard, TeamScorecard, Scorecard, BracketWinner, BracketReport, LeaguePlayoffHole, RoundHandicap, `Player.status`, the play-off for first on `Event.firstPlacePlayoffs`, or the card and knockout sinks). Each must ask a completed check BEFORE its first write, or sit in `EXEMPT` with the fact that makes it not a result write (its own lock, or an entry rather than a result). The next writer is red the day it lands. Audit: `a-completed-event-changes-no-result.audit.test.ts`. One writer does not refuse: a corrected course card (`writeScoringCard`, H13-2) reaches every tournament on the course, so it asks for each, leaves the matches of a completed or archived one as they were and names it on the Courses screen.

## The cup (TD, Q5)

The cup's **teams** — making them, a team's name, who is on it — are the `cup` scope and lock by launch. Points to win and the
holder are how the cup is decided, so `setCupSettings` asks `rounds`. **The lineup and the points are the day's work** and stay
open: `nameCupSession`, `addCupMatch`, `publishCupLineup`, `hideCupLineup`, `removeCupMatch`, `addCupPoint`, `awardCupPoint`,
`removeCupPoint`, `saveReportRecap`. A captain replacing a player on the morning goes through the field rule
(`field-change.ts`), not through an open cup scope.

**No lock is what protects the lineup** (H10, 14 Dec 2026). A cup's pairs are sides, its teams are flights and its sessions are
rounds, so three other scopes reach it, and a committee correction opens each of them. What a correction may never open is asked
beside the scope, of the lineup itself (`services/cup-lineup.ts`): `cupPairsRefusal` (the five presses of Teams & pairs, asked
BEFORE the `sides` lock, whose way out is not theirs), `cupMoveRefusal` (a player in a lineup stays on his team),
`cupLineupHoldsFlights` (the flights are not made again under one). "The lineup has one door" in
`docs/claude/knockouts-and-leagues.md`.

## A late entrant's placement in a prize division (B152-a, 29 Nov 2026)

Placing an unplaced player in a stroke or Stableford flight is the **`field`** scope (`partOf`), asked through the one field
rule (`fieldRefusal` in `intoFlight`, with the change the door names), not `refuseIfLocked`. Its window is
`placementWindow`: open while Round 1 is in play (a first card closes nothing). **B152-b (29 Nov 2026):** once a round is
closed and another is left, "Choose a flight" is shut and the other press is `place-remaining` ("Place for the remaining
rounds", stroke play and Stableford; in Stableford whether he is ranked on the weeks he plays is the Committee's answer, `Event.standingsOver`): the same `field` scope, asked through the same rule, and
NO committee correction opens a closed round to placement (asked before the correction check, like the made cut). With every
round closed, or the only round closed, and after a made cut, nobody is placed at all. Round 1's last published tee time,
or a later round with scores while Round 1 is open, stay correctable. The late ENTRY with no published sheet asks the same
window (`lateEntryClosed`), so an entry and its flight never disagree (the Golf Pro's Q2). No new database lock: the
stroke placement writes one column (`Player.groupId`, no transaction); a Round Robin placement keeps `lockEventFirst`
inside `repairPlayerPairings` (B140). Accepted race: a round closed or a cut made between the door and the write leaves
the player placed; the standings stay right because places and money are the sink's, never the door's.

## One competition or a season (B152-c, 30 Nov 2026)

`setStandingsOver` (the saved answer, changed on Rounds) is the **`rounds`** scope like the points and who qualifies: refused at launch, a
committee correction on the rounds opens it, and the screen says in words that a closed round’s board re-ranks. `addStage` stores
the answer the form showed (or the cadence’s, `standingsOverFor`) and is not behind the lock (adding is additive). A league table or a
weekly sign-up is a season: `standingsOverRefusal` refuses "competition" where the press was. Migration `A049_a_standings_over_choice`
(the redesign’s R4b-2 is A050, below).

## A Best Ball round's count follows its allowance out of the launch lock (Golf Product Lead ruling, 10 Dec 2026)

How many scores count is a `rounds` term held from launch (`setStageCountBest`, "change how many scores count"), **except on a
Best Ball round**, where the count IS the allowance (Appendix C prices the shape: how many balls a side has and how many count).
The allowance left the launch lock in J12 PR 7b because launch invalidates no allowance, so a Best Ball count asks only what the
allowance asks: `refuseIfCompleted(eventId, "rounds", "change how many scores count")` (the scope still asked, completion-only:
"Locked because the tournament is completed. Reopen it on the dashboard to change how many scores count.", "Ask the Organizer to
reopen it…" to an assistant), then the rounds rule (`beforeTermChange`, kind `allowance`: recorded matches, a cut made out of it),
then its own finished-round sentence and the confirm that re-prices every ball. No committee correction is named, and an
assistant may change it as they may the allowance. Every other format (a Four-Ball, for one) keeps the launch lock and its
sentence, "Locked because the tournament is live. Make a committee correction to change how many scores count." One switch,
`countIsTheAllowance` (`domain/best-ball-count-change.ts`), decides for the action and for the Rounds screen, which draws the
Best Ball count by the allowance's door (open under the "is live" banner; the banner's second line says so) and every other
count by the lock. Held by `the-scoped-locks-return.test.ts` (the branch, before any write; the screen), on real rows by
`best-ball-count-change-reprices.audit.test.ts` (launched, no correction: Organizer, assistant, no cards, the Four-Ball control,
completion), and in the browser by `e2e/round-changes-after-scores.spec.ts`; the Four-Ball's refusal stays in
`e2e/locked-sides-refuse-in-words.spec.ts`.

**"Re-work this side's allowance" takes the same door (F-1515-2, 11 Dec 2026).** `reworkSideAllowance` (`actions/teams.ts`)
changes one Best Ball side's allowance in one round, so it asks what the count asks: staff (an assistant too),
`refuseIfCompleted(eventId, "rounds", "re-work a side’s allowance")` (never the `sides` lock: nobody joins or leaves, and `sides`
locks at launch, which would shut the press on the day it is needed), a finished round refused (`reworkFinishedRefusal`: untick
it first), then the rounds rule (`beforeTermChange`, kind `allowance`), asked once with the side's own cards. Completion and
the finished round are asked again inside the write, under the event's lock (`reworkSide`, B124's pattern). The team row draws
the press only where all of these would let it through (`sideReworkLinesFor`). Held by
`rework-side-asks-the-allowance-door.test.ts` (the order, before the write), on real rows by
`rework-side-allowance.audit.test.ts`, and in the browser by `e2e/round-changes-after-scores.spec.ts`.

## Money (Ajay, 19 Nov 2026)

At **completion** what was OFFERED locks, and Reopen unlocks it (`REOPEN_WAY_OUT`; a committee correction cannot open it).
The **ledger never locks**: settling up happens after the result is final. An award goes back to "confirm again" when what it was
declared from is reopened (the tournament, a round, a match, a card, a knockout result): `takeBackAwards` (`services/confirm-again.ts`)
clears the champion and every prize a score can decide, with one line each on the record, and never a stake or a settlement. A prize measured on the course and a
contest's winner go back on one ruling only, their own winner's disqualification (G3, `docs/claude/money.md`). So does a result that moves with nothing reopened (G4): a staff correction on a closed round
(`takeBackAwardsIfChanged`, which compares the round before and after, so an unchanged save takes nothing back), a concession, and a score sent from a player’s round code, whose round is open while a knockout decided in its Final has had its prizes given (the player is never told his score was not saved: what could not be taken back goes on the record). The award and the write that moves it are one transaction (`takeBackAwardsWith`): both happen or neither does. The only player of a flight recorded as its winner asks again the prizes for 1st that somebody else holds, and no others (`takeBackFirstPrizes`). Nothing about money locks at launch. TourneyHQ still
only records money and never moves it (hard rule 7).

**What a round's prizes stand on** (27 Dec 2026, rows N6 and M4) is one snapshot, `resultsUnderAwards`: its cards, its matches, the card it
is scored on as resolved (`scoringCardOf`, pars and stroke index) and what each scoring player plays off in it (the round's stored handicap
rows). So two corrections that move a net result with no stroke moving take the prizes back as a corrected stroke does: a course card
corrected and re-scored (`writeScoringCard` asks every scored round the new card reaches, a match moved or not, with "the course card was
corrected") and a committee's strokes corrected (`correctRoundStrokes`, "a player’s strokes for the round were corrected"). The test is
"did anything the prize stood on change", never "did the winner change" (golf ruling of 27 Dec 2026, no. 4): a name, a yardage, a figure
saved as it was, "Keep those results as they were", a completed or archived tournament and a round with no prize given take nothing back.
Two answers are compared in one place, `sameResultsUnderAwards` (28 Dec 2026): a player the round had not frozen before the save is no
change when a card's save freezes him, because the freeze writes down what he was already playing off, so a card saved again as it was
in a round scored before its handicaps were stored takes nothing back; the committee's own figure is compared whether he was frozen or
not. And a round holding matches only is scored on no card (`scoringCardOf` answers ""): a match is stored hole by hole and stands until
it is worked again, so one that could not be worked just now, or that was tapped, keeps its prize, and the prize goes back when it moves.
Both read what the prizes stood on BEHIND the lock an award waits for (the Event row: `FOR UPDATE` for the card, `FOR KEY SHARE` for the
strokes), so an award given while the correction was reading is seen. Only a player with a score in the round has their handicap row in the
snapshot of a round of individual cards: the first card of a round freezes every confirmed player, which is no correction.

**Three doors beside those two (K3's one correction pass, 28 Dec 2026; the words are the Golf Product Lead's).**
- **A round's scores cleared** (`clearRoundScores`): where anything was cleared, a selection or the whole round, `takeBackAwards` runs on
  the clear's own transaction, under the Event lock it takes first, with "scores in the round were cleared". A prize measured on the
  course stays, and no prize given writes nothing.
- **An entry's handicap on a casual round** (`updateSignup`): a casual round lets the figure it froze go when the host corrects a handicap.
  Once the round has a winner (`scoredAwardsStand`: a prize a score decides has a winner, or a champion is on the board) a different
  figure is refused in words (`ROUND_HAS_A_WINNER`) and nothing is written; a name, or the same figure, is saved and the frozen figure
  stays. The question, the entry's write and the un-freeze are one small transaction behind the Event lock, so an award landing at the
  same moment waits and is then given on the figures it reads. A tournament's round is untouched: its frozen row is never rewritten.
- **Which rounds a corrected card lists** (`roundsToWork`): a round with no match in it is listed only where its tournament is neither
  completed nor a casual round, told apart by one read. A completed tournament is still named by the save, and one completed after
  the list was made is caught there too.

| Side | Action | Why |
| --- | --- | --- |
| offer (asks `money`) | `addPrize`, `updatePrize`, `removePrize`, `applyPrizeStructure` | the prize table |
| offer | `setOnePrizePerPlayer`, `setPrizeCounts` | the one-prize rule |
| offer, beside the flight's own lock | `renameGroup`, `renameFlight`, `renameCupTeam` | the words of a prize on offer, so `money` is asked only where a prize line takes the new name (`renameFlightAndPrizes`, `services/prize-lines-follow-a-flight.ts`), and again inside the write |
| offer | `addContest`, `removeContest` | a contest's definition |
| offer | `saveSkinsPot`, `removeSkinsPot` | a pot's definition and stake; a start asks `money` as "start a skins game", a change as "change a skins game" |
| offer | `saveSideGame`, `removeSideGame` | a side game's definition and stake; a start asks `money` as "start a side game", a change as "change a side game" |
| offer | `setEventMoneyMode`, `setPotEntryMode` | the money mode, how a pot is entered |
| ledger (no lock) | `setPrizeWinner` | awarding a prize is done once the result is final |
| ledger | `setContestEntrants`, `requestContestEntry`, `confirmContestEntry`, `setContestWinners` | who is in, who has paid, who won |
| both | `setSkinsEntrants` | changing the entrants of a pot that exists is the ledger's; starting a pot by naming its entrants is the offer's (asks `money` only when no pot exists) |
| ledger | `requestSkinsEntry`, `confirmSkinsEntry` | the same, for skins |
| ledger | `setSideGameEntrants`, `requestSideGameEntry`, `confirmSideGameEntry`, `setPotExcluded` | the same, for side games |
| ledger | `addFundLine`, `removeFundLine` | the kitty |
| ledger | `addExpense`, `updateExpense`, `removeExpense`, `recordSettlement`, `removeSettlement` | expenses and settling up |
| ledger | `setExpenseEntry` | who may write a cost down (costs are added after the day) |
| not a tournament's | `setOrgMoneyMode` | the club's default; a tournament that chose its own is not touched |
| neither | `setContestSponsor`, `renameBet` | a thank-you and a label; never money |

`entry fee as set up` is `saveEntryTerms` / `saveEvent`, which already lock (`field`, `details`) at launch and at completion.
`every-lock-scope-is-asked.test.ts` classifies every exported action of these files, so a new one cannot arrive without a side.

**The order a press of the two game doors is judged in** (piece D, 23 Dec 2026). `saveSideGame` and `saveSkinsPot` take ONE press,
`{ saw }` (a stake changed, with what the box showed) or `{ start: { playerIds } }` (a game started with its players), read by
`gamePressOf` (`domain/game-press.ts`). Inside `requirePotAccess(stageId, groupKey, { first })`: who is pressing, the event, the
round and the archive; then the `first` hook, which asks the lock and refuses an unclear press; then, for a player, the name and
whose it is. No game is read before the lock, so the lock's verb follows the PRESS, never whether a game stands: `{ start }` says
"start…", and `{ saw }` or an unclear press says "change…". So a completed tournament answers with
the lock's words before any word about the press or the name. The answer carries `lock` and, when a start meets a game that
already stands, `where` (`{ says, href }`: Winners & money, or Side games).

## A closed round and a signed-off result are not scopes, they are the sink's (B128, 27 Nov 2026)

`Stage.closedAt` is not one of the nine scopes and `setRoundClosed` sits outside `assertUnlocked` on purpose. What it shuts is a
PLAYER's write, and every player write of a match's holes or result asks ONE function whether it may: `mayWriteMatch`
(`services/match-membership.ts`; the signed-in doors reach it through `assertOwnMatch`). It refuses a closed round
(`roundClosedRefusal`, the one sentence `ROUND_CLOSED_REFUSAL` that `assertRoundOpen` also throws) and a `confirmed` result
(`SIGNED_OFF_MATCH_REFUSAL`), read fresh from the rows. A team medal card has no match, so `saveTeamScorecard` asks
`roundClosedRefusal` itself for a player. Staff never reach it: the committee corrects, or reopens. The tap card and the
offline replay say it where the press was (the queue keeps the copy on the phone and reports "Not sent: …"). Held by
`a-closed-round-takes-no-taps.audit.test.ts` (each path against real rows), `every-player-match-write-asks-the-sink.test.ts`
(a new writer that skips the sink is red) and `e2e/closed-round-refuses-a-tap.spec.ts`.

**Since 18 Dec 2026** it also refuses a result in DISPUTE (`DISPUTED_MATCH_REFUSAL`) and one that has confirmed itself after a
day where players approve (the signed-off sentence), read through `effectiveScoreStatus`: a phone's late resend put both back
to pending. A dispute is settled as before, by staff on Score entry, Confirm or Reopen, and by the other side's Confirm where
players approve. Let off: a casual round (`reviewsScores`), and a concession more than a day old, which a late hole leaves
standing until the card is won or the organizer enters a result over it. A concession in dispute is refused, for the committee to settle.
In a browser it is the spec's second test, on an OPEN round: on a closed one the close answers first and this is never asked.

## A redraw and a tap at the same moment (B134, 28 Nov 2026)

`drawLeagueWeek`, `generateTeamMatches` and `autoDrawTeams` re-ask the redraw rule inside their transaction through ONE function,
`redrawRefusalUnderLock` (`services/round-cards.ts`), which first locks `FOR UPDATE`, in this order, **Event, Team (the round's sides),
Match, MatchScorecard, TeamScorecard**, each `ORDER BY id`, with `SET LOCAL lock_timeout = '3s'`. A hole tap takes no lock and gains no
statement: its `UPDATE "Match"` already takes that row's lock. A side's card takes the Event in share and then holds the Match before its own row
(since 23 Dec 2026, the section on n13 below). So a tap in flight is waited for and seen (the redraw is refused in words), and one
arriving later waits and finds its row gone (told, never silently lost). Keep the order: another order can deadlock two redraws. The premise is that every other writer is ONE statement; a new writer
that locks Match and then Team or Event in a multi-statement transaction breaks it (a deadlock or lock timeout is told as
`REDRAW_BUSY_REFUSAL`, not lost). Held by `a-redraw-and-a-tap-meet.audit.test.ts`.

**B140 (28 Nov 2026): the other multi-statement staff transactions follow the same order.** Event is the first lock, through the one
helper `lockEventFirst(tx, eventId)` (`services/round-cards.ts`, which `redrawRefusalUnderLock` also calls): `setEventCourses`
(`actions/courses.ts`), the three transactions of `services/regroup.ts` (`repairPlayerPairings`, `regenerateGroupsAndSchedule`,
`generateCutRound`) and the tee sheet's substitute (`actions/tee-sheet.ts`). A new transaction that writes Match or Team rows takes it
before its first write. Held by `a-staff-write-takes-the-event-lock-first.audit.test.ts`.

## Finished, cut and cleared meet on one lock (T1, 11 Dec 2026)

`setRoundClosed` was a bare write after its checks, and `clearRoundScores` asked "completed? finished? cut made?" before it waited for the
event's lock, so a clear could delete a round that had just become final, and a round could be closed and cut on cards that had just gone.
Now each takes `lockEventFirst` as its transaction's first statement and asks its checks AFTER it, on `tx`:

- `setRoundClosed`: completion, `strokeCutJudged`, `roundCloseFactsFor`; then the mark AND the cut (`applyStrokeCut(tx, …)`) in that one
  transaction, so a round is never closed without its cut.
- `clearRoundScores`: completion, the cut made from the round (`cutsMadeAfter`), the finished mark, then its approved and signed-off refusals.
- A cut's other doors: `setStageCut` (the setting and the cut it may owe), `removeStage` (`purgeRound`'s `then`), and `generateCutRound` into a medal.
- `removeStage` asks again before its first delete (`purgeRound`'s `refusedNow`): completed, or more scores than it was asked on.
- `generateCutRound` asks the redraw rule again (`redrawRefusalUnderLock`) into a medal and into a round robin, and answers `played`. Into a
  medal it locks the round's cards `FOR UPDATE` first: a hole typed on a blank card is an UPDATE, which waits for no event lock.

**And only the scores its page showed (19 Dec 2026).** The clear took whatever was stored when it ran: an older open page, or a second press
after a lost answer, emptied a match entered since. Score entry is drawn with one mark for each stored score (`scoresShownByRound`,
`services/scores-shown.ts`; of the rows its state was read with, as stored, BEFORE any card it reads for itself), the press hands back the marks it was asked over, and the clear makes the marks of the rows
it is about to empty with the same function, on its transaction, after holding each row (`holdScores`: a save on a row already there waits for
no event lock). One it was not handed refuses the whole clear (`SCORES_CHANGED_SINCE`); no marks at all (`readScoresShown`) is refused too.
**The marks are the ones the page was OPENED with, kept where the cards are** (`EntryModes`, `TeamClearScores`: `useState`). The entry
screens copy the stored cards into what is being typed once, so a redraw (a save made here, a refusal, the phone waking) brings new marks and
leaves the old cards on screen; handing back the redraw's marks cleared a score nobody had seen. So after a save on the page the clear is
refused, and its button **Open this page again** loads the page at the same round. Typing not saved comes back (`useKeptTyping`), and where it
lies over a score the club has changed since, the club's is said beside it (`clubSinceWords`). Matches are marked from the rows drawn
(`state.matches`), never read a second time, and for every round whose screen offers Clear scores (`offersClearScores`: a knockout in pairs
included, a knockout of players not). The list of rounds is handed none for a round in pairs or teams (`listOffersClearScores`): it draws none of
its sides' cards, and sends you to the round's own screen. One mark a score, so clearing one player is not refused because another group scored, and a score already gone
refuses nothing. Held by `a-clear-of-scores-names-what-it-showed.audit.test.ts` and `clear-scores-names-what-it-showed.test.tsx`.
**A result kept under a match's scores (`Match.under`, `domain/entry-under.ts`) is one of them (24 Dec 2026).** The clear ends it, and the match may
look exactly as it did before that result was entered, so it is in the match's mark, the match is counted, and the confirm says how many go
(`resultsUnderLine`), for ticked players too. **A new column that holds a score on a match goes in `MARKED_MATCH`, its filter and its mark, all three.**

**A cleared card leaves its number, under the same lock (24 Dec 2026, A082).** `clearRoundScores`, `generateCutRound` and `applyStrokeCut` read the cards
they take inside the transaction that holds the event (`lockEventFirst`), the stroke cards `FOR UPDATE`, hand them to `cardsLeaveTheirNumber`
(`services/save-order.ts`), which writes one number for the press on `Stage.cleared`, and delete BY THE IDS THEY READ: a card a save lands
while the Clear runs is neither taken nor marked. (`generateCutRound` alone deletes by the round: the cards it deals next would meet
the unique key otherwise, and it holds every card of the round `FOR UPDATE` first.) A blank card nobody wrote on leaves no number, and
a card a file begins starts from the number left, as a blank card dealt does (25 Dec 2026). A save takes no lock for this. It reads the round's mark only once its card is found
missing, and the first insert of a card in no match is made by `firstCardOf`, which reads the mark again AFTER the insert, in the insert's
own transaction, and throws the insert away if the number moved (`ClearedSince`): the unique key keeps two creators apart, so either the
Clear saw the card and took it, or the save saw the Clear's number and is judged again. A match's cards leave their number on the match
row the Clear already holds, each match written as one press on the whole of it (`clearedWithItsRound`).

**A clear takes scores, not players (F1).** Who made a cut is recorded only as who holds a card for the round, so where a cut gave those cards
out (`cutGaveOutCards`, `domain/cut-ready.ts`) `clearRoundScores` gives each holder it clears a blank card back in the same transaction, and
counts only cards that held a score. A player the committee put back in by hand stays too; unmarking the round before and marking it finished
again takes a blank card off anybody the cut left out. Held by `clearing-a-round-a-cut-was-made-into-keeps-its-field.audit.test.ts`.
It asks whether the cut has been RECORDED (`cutMadeAt`), not whether the round before is closed today: unmark Round 1, clear Round 2, and every
survivor's card went for good. A round re-opened after its cut (`cutsToMakeAgain`) also refuses Complete (`reopenedCutRefusal`), which closes every
open round and makes no cut: the old cut stood, the players who had made it read "Missed the cut", and a pot paid on one card. A cut NEVER made does
not refuse it (Ajay, 5 Oct 2026). Held by `clearing-with-the-round-before-reopened-keeps-the-cut.audit.test.ts`.

**A medal cut on a round robin's table.** `generateCutRound` records its cut under the same lock as the cards (`recordTableCut`), and drawing the
round robin afresh or clearing it whole takes the record back (`forgetTableCutsFrom`) unless the medal has a score in it. Clearing the round robin
is not refused, as clearing the medal before a cut is: nobody closes a round robin to make its cut, so "untick This round is finished" is no way out.

The cut ranks the field from the whole state, so `loadEventStateUncached` takes the client it reads on: a screen asks the request-cached
`loadEventState`, a transaction hands its `tx` (a read on the shared client there is a second connection, and does not see the round just
closed). The record (`recordStrokeCut`), the audit lines and `refresh()` come after the commit. A busy lock is told as `EVENT_BUSY_REFUSAL`.
Still written with no lock, on purpose or as a ticket: completing's own close of the open rounds (after the status is committed, which every
door above asks), `settleCutTie`, `setStageCutScope` and `setStageCutTies`, and the demo club's replay.
Held by `a-round-finished-cut-or-completed-is-not-cleared.audit.test.ts`; `closing-a-round-of-120-with-a-cut.audit.test.ts` prints how long the
close of a round of 120, cut to 60, holds the lock.

## The tee policy follows the tee doors (D6, 7 Dec 2026)

`saveTournamentSettings` asks `acrossRoundsRefusal(eventId, { kind: "field-tees" })` when `teePolicy` differs from the stored one, like `setEventDefaultTee`, `setFlightTee` and `setPlayerTee`; the same value resent saves. Held by `a-tee-policy-change-after-play-is-refused.audit.test.ts`.

All four ask it again behind the Event lock (F-R6, 23 Dec 2026), on the transaction: `acrossRoundsRefusalUnderLock(tx, eventId, …)` straight after `lockEventFirst(tx, eventId)` and before the first write, so a first card that landed after the outside ask is seen and refused in the same words. The policy change takes the lock in the write it hands `changeWithinLimit`, only when `teePolicy` moves, so a club with no plan limit is locked too and any other settings save queues behind nobody. Held by `a-tee-press-and-a-first-card-meet.audit.test.ts`.

## On screen

A screen that draws a locked control reads `screenLocksFor(eventId, [scope…])`, mounts `ScopeLockBanner`, and hands the control
`locked` (`locked-actions-have-gated-controls.test.ts` requires both). A refusal of a press made on a screen drawn before the
lock is said where the press was (`role="alert"`, `ref={bringIntoView}`) and the screen catches up (`useAction` / `useCaughtUp`).
Walked in a browser by `e2e/locked-setup-refuses-in-words.spec.ts` (one control per scope).

## Who keeps the card, asked once for the event (R4b-2, A050)

`Event.scoreKeeping` (migration `A050_an_event_says_who_keeps_the_card`) is the answer a NEW round starts with; every round still holds its own (`Stage.scoreKeeping`), so changing the event's answer never moves a round under way. Read only through `eventScoring`; a new round is made with `scoringForNewRound(event)` (`every-stage-create-says-its-scoring.test.ts` refuses a create that spreads the bare shape default). `setEventScoreKeeping` is NOT behind a lock scope, like `setStageScoring` (who may press, never what a score means): it writes the event and, in one transaction, each round that held the previous answer and has no result (`roundsToMoveWith`, results from `roundsWithResultIn`); the late-switch rule is `lateGroupSwitchRefusal`, shared with `setStageScoring`. A round that differs reads as "This round only" (`isRoundException`, derived, never stored). Its button is R4's Scoring tile (listed in `NO_CALLER_YET` until then). Audit: `the-event-tile-moves-only-rounds-that-followed.audit.test.ts`.

## A first result, a report and a new draw meet on one lock (n14, 23 Dec 2026)

A secretary's page drawn before a corrected card made the draw again pressed "Ann won" on Ann v Dee, and the result
was recorded on whoever held the place: Ann beat Cal, a match nobody played. Every knockout door now sends the two
players its page drew (`seen`) and is judged under `lockEventFirst`:

- the draw's press, the To play list and an approved report write a FIRST result through `tieWriteUnderLock`
  (`recordTieUnderLock`, `approveTieReportUnderLock`); a changed or taken-back result re-reads the tie under the lock
  that `takeBackAwardsWith` takes (`tieAsSeenUnderLock`), the bracket's press and Undo on Score entry alike. Both then ask
  whether the result in is the one the page showed (`asThePageShowed`, 24 Dec 2026: two staff on one tie). Approve and Turn
  down ask first of all whether the report waiting is the one the page showed (`reportAsSeenUnderLock`);
- a player's report is filed under the lock (`fileTieReportUnderLock`) and written down with its tie; one from a page
  drawn before the change is refused, with one Recent changes line written first ("Report not taken: ...") that
  records the draw as held;
- every question that may make the draw again asks `keepPublishedDraw` on a transaction that holds the lock (its
  client is its first, required argument): the close on its own transaction after the mark and the cut, a corrected
  card in a closed round and the Committee's other presses through `askTheDrawAgain`, a withdrawal on its own;
- a first result, a report, its approval and the record of a flight's only player each ask a draw owed a question before they read
  the tie (`askTheOwedDraw`, 23 and 24 Dec 2026), straight after the lock (the last once the tournament is known not to be over);
- the first result, and the first report, wait until every round before the knockout is closed (`openRoundThisWaitsFor`, 24 Dec 2026):
  asked on the locked transaction, so a colleague opening the round that instant is counted, or waits;
- a report waiting counts as played (`knockoutHasBeenPlayed`, Q3): it keeps the draw, and the arrangement and the
  flights are not changed under it. The doors that move them (`setBracketMode`, `keepDivision` behind dividing and
  clearing the flights, `keepFlights` behind moving and reseeding) may say so early, but DECIDE on their own
  transaction after the lock (`drawHeldUnderLock`), so a report or a result that lands while they decide is seen.
  The number that go through (`refuseWhoGoesThrough`) is refused the same way, in words of its own: turn the report down.

A score saved in an OPEN round takes no event lock: `drawAgainIfClosed` reads `closedAt` outside it, and only a
closed round's question queues. **That read and the mark behind it each hold the round's row ALONE** (23 Dec 2026): the read is
`FOR SHARE` in a transaction of its own, so it waits for a close of that round and for no other score; the mark
(`Stage.drawOwedAt`) is one UPDATE in a transaction of its own, which needs no lock on the event and so lands while the tournament is
busy. Each waits 8 s at most, and a wait that runs out never fails the score already saved (`orBusy`). Never move
either into a caller's transaction: a first card holds the event as it is written and a close holds the event and then the
round, so the two would each wait for the other (40P01). Under READ COMMITTED a transaction that waited on the lock reads what the one before
it committed, which is why each check of the tie is asked after `lockEventFirst` and not before.

## A score is for the match its page drew (n13, 23 Dec 2026)

Draw again gives a match other players and keeps its row, so a phone opened before it held an id that was still good, and
"Ann won hole 1" on Ann v Bea was written on Cat v Ann as Cat's hole. Every door that writes a match is now sent the two
sides its page drew (`seen`) and holds them in the WHERE of its write (`asDrawn`), with `STAMPED` in its data. What meets
what:

- **a hole or a result** is one conditional `updateMany` and takes no event lock (a concession or a clear is the same write
  inside `takeBackAwardsWith`, which does). If a draw is in flight it waits on the match's row lock, checks its WHERE again on the new row, and matches 0: the door then asks
  `refuseIfDrawnAgain` for the words;
- **a stroke card** has no pair of its own, so it is written in a short transaction that takes the event `FOR KEY SHARE` and
  then the match `FOR UPDATE`, reads the row again with `asDrawn`, and then writes the card (`services/match-side-card.ts`, the
  one writer: the desk, a phone and a file of results). **Event first, though the card asks for nothing on it:** a side's first
  card is an INSERT, and its foreign key takes the event `FOR KEY SHARE` by itself. Taken after the match, that met a draw
  the wrong way round (the draw holds the event and waits for the match; the card holds the match and waits for the event), and
  the database ended one of the two. Two sides' cards of ONE match take turns, each judged on what the other stored (what becomes of an entered result,
  `ruleOnTheCard`): held in share first and for update after, each would wait for the other to let go. Cards of different matches
  share the event and never wait for each other. A card waits for a press that called `lockEventFirst`, and then finds the match
  as that press left it. A wait that runs out (P2028), or a card the database
  ended (40P01), is answered at a player's two doors (`savePlayMatchCard`, `keepMyMatchCard`) in the busy sentence and with NO card,
  so the phone keeps its copy and sends it again: both doors return what they catch, and a returned message is not hidden in
  production as a thrown one is. The order itself is held by `event-lock-is-taken-first.test.ts`;
- **the draw itself** goes through `redrawMatchSides` (`services/round-cards.ts`) in a transaction that called
  `lockEventFirst`, for a round's one match and for a knockout's play-off for third: it holds the match row, and a match
  somebody has begun stands (Rule 20.2e(2)).

All of this is READ COMMITTED; never pass `isolationLevel` to a transaction holding one of these. At a higher level the
waiting write fails instead of reading the new row, and the person is told nothing true.
