# Knockouts and club leagues

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: brackets, byes, flights, club leagues, week sheets. Index: `CLAUDE.md`.

## A knockout's draw

**PAST THE FIRST ROUND THERE IS NO SUCH THING AS A BYE.** Until 2026-10-12 `buildBracket` called
an empty place in a later round a bye, and sent its opponent through unopposed, whenever the tie
feeding it "had two empty places" — which is true of every tie that has not been played yet. An
ordinary knockout of eight drew its Final as "Bye v Bye"; a finalist was drawn against a Bye; and
in a draw of sixteen or more a player whose quarter ran a round ahead was ADVANCED through a
semi-final nobody had played. A bracket is sized to its field, so no first-round tie is ever
between two byes, and a place in a later round is somebody or "TBD".

Every bracket test before that day played its results ROUND BY ROUND, which is the one order in
which the fault cannot show. A club does not play that way.
`a-tie-not-yet-played-is-not-a-bye.test.ts` plays every field from 2 to 40 in twelve random
orders each. When a rule is about what has and has not happened yet, the ORDER things happen in
is an axis, and a fixture that always fills it in the tidy order is a fixture that cannot reach
the case.

**A big field is divided into FLIGHTS, each its own knockout** (`Event.bracketMode = "flights"`,
Ajay 2026-10-11: "it should be pure knockouts"). Four things to know before touching it:

- **The division is kept whole**, in `Event.bracketDraw`, as `{ v: 2, criterion, flights }` — the
  same column one bracket keeps its flat list in, and each reader answers null for the other's
  value. It is written when the organizer divides the field, not by the first result, and
  clearing the last result does not wipe it.
- **`bracketDraws()` in `my-tie.ts` is the one answer to "which draws are there".** A reader
  that names `brackets.winners` and `brackets.consolation` sees the first two flights and passes
  every two-flight test; the third is the first draw the app has ever filed under a word of its
  own (`flight3-…`, from `flightKind`). Test with THREE.
- **Dividing the field is the DRAW, not setup.** The arrangement locks with setup at launch;
  the division stays open until the first result in any flight, and shuts on a completed
  tournament. A club championship flighted by qualifying score can only be divided after the
  qualifying round — which is after launch, always — so a lock there would have made the
  organizer unlock what they had just locked.
- **A finishing place, once given, never moves.** A lower flight is placed below the PLAYERS in
  the flights above it, not below however many have been placed so far: the first cut read the
  Second flight's winner as 9th and dropped them to 17th the afternoon the First flight finished.
  There is no order at all until the top flight has a champion, and no play-off for third.

- **A FLIGHT OF ONE HOLDS NOBODY BACK, AND THE APP NEVER MAKES ITS PLAYER THE WINNER** (Golf, 24 Dec 2026). Nobody makes a
  flight of one (`planFlights`), but a cut made again, or players leaving before the draw is published, can leave one.
  - Her place is KEPT: with the first flight hers and nobody recorded, the list starts at 2nd. So **a reader that wants the
    winner asks for rank 1, never the first name in the list**. In a season it is a place and not a gap (`EventFinish.placesKept`):
    a member moves up by the stand-ins who finished ahead of him, and by nothing else.
  - The Committee moves her (her flight has then GONE: an empty flight keeps its number in the plan, because the results of the
    flights after it are filed under theirs, and is dropped from every draw in `loadEventState`) or records her:
    `recordWinnerWithoutAMatch` / `takeBackWinnerWithoutAMatch`, on `recordLoneWinnerUnderLock`. Her row in `BracketWinner` names
    her and nobody (`players: "<id>|"`), and it is a result: it fixes the flights.
  - `loneFlightsOf` (`services/lone-flights.ts`) is the one answer to "which flights hold one"; a plate and one bracket never do.
    Every sentence is in `domain/flight-of-one.ts`. **A draw still waiting for its players is not one**: `split` is cut from whoever holds
    a qualifying place now, so with three cards in of eight Flight B holds one player and byes. `lonePlayerIn` answers nobody while the
    draw `waitsForPlayers`: a round before the knockout is open, or there is none and it is not launched (`drawTakesMorePlayers`), or two are
    level for the last place. Whether the players have been SHOWN the draw is another question (`drawIsPublished`).
  - A player leaving takes a short flight with them only before the draw was ever published: `drawWasEverPublished`
    (`services/flights-fixed.ts`), asked by the page and by every write, and a round opened again does not make it unpublished.
  - Recording her asks again the prizes for 1st that SOMEBODY ELSE holds, and no others (`takeBackFirstPrizes`; hers stands). Which lines
    are for 1st is `firstPlaceLineOf`: a word it does not know ("Ladies winner", "Nearest the line winner") means the line is LEFT, so add a
    word to its list only where the line can mean nothing but 1st. The flight is found by the one reader of a prize's name (`flightNamed` in
    `domain/prize-line.ts`, 27 Dec 2026), but a flight known by its letter alone ("B — Winner") is LEFT here, though its winner list opens
    on Flight B. Taking her back asks every award again (`takeBackAwards`).
  - A flight that goes takes its prize lines with it when the division is WRITTEN without it (`takeOffLinesOfFlightsGone`), never at the
    withdrawal: a line with a winner stays, and so does one the tournament's own flight of that name would claim. The press says so.
    Which lines go is `prizeLineGoesWithFlight`, stricter than a rename: "Seniors — Winner" goes, "Seniors best net" follows a rename
    but is left as typed here, and each line left is named.
  - Completed with only her record and no tie played, the knockout was abandoned, and the rounds before it decide.
  - All of it from `FLIGHT_OF_ONE_FROM` (its own day, `FLIGHT_OF_ONE_RULE_ON`: the day it ships, which the guide names too), asked of the COMPLETION: a tournament read out before then keeps its places,
    its season points and its report. Rows: `a-flight-of-one-holds-nobody-back.test.tsx`, `a-flight-of-one.audit.test.ts`.

The seeded club carries "Club Match Play — Three Flights" (three flights at three different
points) so the walks reach it, and `e2e/organizer-knockout-flights.spec.ts` builds one from
nothing. **That spec holds TEN players because a new club's free plan does**: its first draft
entered twelve, the plan refused two, and the entry loop passed anyway on the name still sitting
in the form. An organizer-from-nothing spec that needs a bigger field needs a club on a bigger
plan — and any entry loop should end by reading the field back.

**HOW A DRAW IS SHOWN is the panel's ruling of 2026-10-23** (`docs/bracket-panel-2026-10-23.md`),
after a knockout of 129 drew as one page 16,341px tall. One drawing (`BracketDrawing` in
`BracketClient.tsx`) over one layout model (`domain/bracket-layout.ts`) serves the Bracket screen,
the player's Board and the public board: tabs by section over 16 places (Quarters 1–4, or Top and
Bottom half, then Finals and Whole draw), each tie midway between its feeders, a bye never a box,
and Find a player in the address (`?section=q2&p=…`). "bye" is written (under the name) only for a
bye in a round that is DRAWN. The panel's rule: the first round is a Preliminary round "when FEWER
players play in it than sit it out; when equal, it is Round 1 with byes" (3N < 2S,
`hasPreliminaryRound`), and nobody is marked for not needing it — the first captures marked both
players of most of a 129 draw's Round 1 ties, which no draw sheet does. A draw made by lot (flights
"Evenly, at random") places its byes by lot, spread through every quarter, and shows no seeds. Rounds are named once,
by `roundLabels(size, entrants)` — Preliminary round, Round 1 …, Quarter-finals, Semi-finals, Final —
and a place waiting on a drawn tie reads "Winner of A v B" (`winnerOfWords`), "TBD" only where that
tie is itself waiting. `a-draw-is-drawn-in-sections.test.ts` holds every tie to exactly one tab
besides Whole draw (a quarter-final to two), over fifteen field sizes and twelve result orders.

**A RESULT IS NEVER TAKEN BACK FROM UNDER A LATER ONE (cut 3, 2026-11-14).** The draw is rebuilt
from its stored winners by POSITION, and a stored winner whose opponent is no longer known is
dropped (`claimedWinner`). So taking back or changing a result whose winner had already played on
took the LATER result off the draw without a word — one stray tap on the bracket's 13.5 px seat did
it, with no audit line. `laterTieRefusal` (`domain/knockout-ties.ts`) is the one rule, asked by the
SERVER for the bracket's tap (`setBracketWinner`) and for Undo / Change result on Score entry
(`undoTieResult`): refused, naming the later tie, until that result is taken back first; a plate is
held whole once it has a result, since it is drawn from the main draw's first-round losers. Every
taking-back writes a `knockout.undo` audit line. On Score entry a knockout round is its ties as a
list (`scoreEntryTies`: reported first, then to play, then decided; every flight through
`bracketDraws`), two name buttons each and NO Halved (Rule 3.2a(4)), recording through
`recordTieResult`. The matrix's "taking a knockout result back" cell holds the rule to what the
rebuild does, at every field size, in random orders.

**THE DRAW IS FIXED WHEN IT IS PUBLISHED, NOT AT THE FIRST RESULT (ruling 14, 12 Dec 2026).**
`drawIsPublished` (`domain/bracket.ts`) says when: launched, and every playing round before the
knockout closed. `keepPublishedDraw` (`services/knockout-result.ts`) is the one writer, called by
launching, closing or re-opening a round, leaving flights, the qualifying line and the tie-breakers,
and around a withdrawal or a disqualification. It writes nothing while two are level for the last
place. From then a withdrawal is a walkover and no other tie moves; somebody a correction lets in goes
in at the foot; a stored id whose row is gone keeps its place by name. Until that day one withdrawal
between launch and the first result drew everybody again.

A score corrected in a closed round asks the draw again (`drawAgainIfClosed`), and it is made again only where
WHO QUALIFIED, or their order, has changed: `whoQualifiedNow` ranks those in the draw who have since left as if
they had not, and counts a disputed score as it stands. Comparing with the field as it stands made every
withdrawal a change, so saving any card gave everybody a new opponent (QA gate 1 on #1770, 12 Dec 2026).

**The question is written down before it is put (23 Dec 2026).** Two ways it was lost. A score landing while its round was being
closed read the round as open, so the draw was made without it and nobody asked. And an ask that found the tournament busy
gave up, and nothing remembered it. Now `drawAgainIfClosed` reads the round behind any close of it under way
(`roundIsClosed`, `FOR SHARE`), marks it (`Stage.drawOwedAt`, A080) and then asks. Only `keepPublishedDraw` with `again` takes a round's
mark off (a division's own has its own answer, below), FIRST, before it reads a score: a mark it takes off was written after its score, so the scores it then reads have
it, and one written meanwhile stays for the next to ask.
**No wait after a score is saved fails the save** (24 Dec 2026): the read of the round and the mark each wait 8 s at most
(`roundIsClosed`, `markTheDrawOwed`), a wait that ran out or that the database ended (`57014`) is busy like the others
(`redrawBusy`), and so is the line of Recent changes behind it (`orBusy`); any other fault is thrown. A close holds the round from
its mark to its commit, 15 s at the very most: past the first 8 s the round is taken for closed, so the question is put. Re-opening the round takes no mark off; the next close asks. Busy, the
staff who pressed read it beside "Saved." and Recent changes keeps a line (`DRAW_NOT_CHECKED_WORDS`, `drawNotCheckedLine`).
**One sentence for a card, a match and a cut** (Golf Product Lead, 24 Dec 2026): it names **Check the draw** on the Bracket and nothing
else. Saving the same card again still asks the draw, unsaid (`savedAgain`); a sweep refuses a source that tells anybody to.
**Several cards in one press say at most two things of the draw** (the same rulings; `drawSaidInOnePress`, one function for the three
Score entry screens). First the news, once: that the draw has changed, or is made; in several wordings, the last one. Then the last
answer's own sentence, if it is not the news. "Could not be checked" goes once a later card WAS checked. A draw made in the press and
taken away again by a level place is not said: a card that leaves two level takes back whatever was said from the press's first "The draw
is made." on, and what was said before it stands (changed, level, made, level says changed, then level). An answer with no words never takes the level sentence back,
for there is no draw then to stand. So a save's answer carries `said: ""` where the draw was asked and has no words, and no `said` where it
was not asked, was busy, or a player pressed (`drawForStaff`). A card refused, or whose answer was lost, says nothing and takes nothing
back. Strokes tapped into a match while an earlier one is still being saved are one press. Tests:
`what-one-press-says-of-the-draw.test.tsx`, `the-draw-not-checked-is-said-one-way.test.ts`.
**A card from the round code that lands as its round is being closed is COUNTED** (Golf Product Lead, 23 Dec 2026): the four
saves in `actions/play.ts` ask as the desk's do, the phone is told nothing of the draw, and Recent changes always says so, in the
name of "A phone at the round code" (`cardAsRoundClosedLine`). The Committee's strokes for a player with no index ask too.
**No knockout result is recorded on a draw owed a question** (Golf Product Lead, 23 Dec 2026). `recordTieUnderLock`,
`fileTieReportUnderLock`, `approveTieReportUnderLock` and `recordLoneWinnerUnderLock` (the only player of a flight) ask it first
(`askTheOwedDraw`), behind the event's lock and before they read
the tie: a tie that has gone is refused in the words those doors already have, and the refusal is returned, so the new draw commits.
A tie that is still there in a draw made again IS recorded, which holds the draw from then on; so the answer carries what the draw said
(`draw`: "The draw has changed. ...") and every screen that records a result shows it. A player who reports is told nothing of it: the
record has the line. The sweep in `a-draw-owed-a-question.test.ts` finds every function that writes a first result or a report.
A result changed or taken back asks nothing: it stands on a tie with a result, which holds the draw. The Bracket says
"The draw has not been checked against the latest scores." to staff, with **Check the draw** (`DrawNotChecked`, `checkTheOwedDraw`),
never to a player and never on a completed tournament. **Complete asks no draw and moves none**, a knockout called off deciding
nothing; the qualifying rounds it closes are left owed a check (`closedWithoutAsking`), so a result after Reopen asks first.
**A DIVISION INTO FLIGHTS that no close and no result had fixed when Complete closed the last round is owed a check too, for who has
left** (Golf Product Lead, 24 Dec 2026): Complete marks the KNOCKOUT'S OWN round (`flightsNotFixedYet`, `flightsOwedACheck`). A mark on
the qualifying round says a score came in, which moves nobody in a division, so the two are never confused. **Check the draw**, or the
next result, then takes out who left through `leaversOutOfTheFlights`, exactly as a close does, and that is what answers
this mark; `drawMayBeChecked` is the page's question. Rows FL-1 to FL-6 in `a-flight-of-one.audit.test.ts`.
**Nothing but Complete writes that mark** (24 Dec 2026): strokes given for the knockout, or a cut into it, are saved on a round that
Complete has closed, so `markTheDrawOwed` leaves a division's own round alone, by the one constant `keepPublishedDraw` leaves it by
(`A_DIVISIONS_OWN_ROUND`). And a mark found there once a result has fixed the flights comes off with nobody moved
(`flightsAskedAsACloseAsks`). With no result in it cannot be told from Complete's: never write one from anywhere else.
Dividing the field again takes it off too, in the same transaction (`aNewDivisionOwesNothing`, asked only by `keepDivision`): a new
division holds the field as it stands. A player moved, a reseed and a division taken away leave it on.
**THE FIRST RESULT WAITS FOR THE ROUNDS BEFORE THE KNOCKOUT** (Golf Product Lead, 24 Dec 2026, KO-1 to KO-10). A first result holds the
draw for good, so while a playing round before the knockout is open it is refused, at the winner's press, at Approve and at a player's
report (`openRoundThisWaitsFor`, asked behind the event's lock in `tieWriteUnderLock` and `fileTieReportUnderLock`). Once a result or a
report waiting holds the draw, every result is recorded as always, whatever is open. The report on the very tie being answered does not
count, for the answer takes it away. In flights with a cut between the open round and the knockout it is asked flight by flight, because
`divisionFollowsTheCut` still moves a flight nobody has played in. The press that opens the round says so (`openingHoldsBackResults`).
The words are `resultWaitsWords`, `reportWaitsWords` and `resultsWaitWords`. Rows: `a-result-waits-for-an-open-round.audit.test.ts`.
Tests: `a-corrected-card-meets-a-close-or-a-busy-tournament.audit.test.ts`, `a-corrected-card-asks-the-draw-again.test.ts`,
`a-draw-owed-a-question.test.ts`, `e2e/a-draw-owed-a-check.spec.ts`.

**A cut asks the same question, and is owed the same check (24 Dec 2026).** A cut set, made again, or made by deleting the round
before it asks through `drawAgainAfterACut`, which is `drawAgainIfClosed` for the round the cut is into: the same mark, the same line on
the record, the same sentence to the person (`DRAW_NOT_CHECKED_WORDS`), and the same one press: never the round's own tick. A division into flights is owed nothing a person can
see: it is read as the cut stands, the words there name how it is divided again (`dividedAgainAs`), and the first ask takes the mark
off and writes the division down as the cut stands. Once any tie has been played, closing a round is never refused for a player in
no flight: nobody could place him. A mark refuses no close either.

**Re-opening the round takes nothing down (G1, 13 Dec 2026; Golf Product Lead).** It wiped the written draw, so the close
had nothing to compare with and drew from the field as it stood: one withdrawal, the round re-opened and closed with no
card changed, and a player had a new opponent. Now the players see the draw they were told while the round is open, and
the close asks the one question: no tie has a result AND who qualified, or their order, has changed. `keepPublishedDraw`
answers with a `DrawAsked`, and `drawAskedWords` is what the organizer reads beside the tick (the walkover by name, the
draw changed, or the draw kept because a tie has a result). A `round-closed` line carries the round's id, so a result
taken back while the round is open leaves a published draw standing (`clearTieResult`). A reserve is never automatic
once the draw is published. Tests: `a-knockout-draw-never-moves.test.ts`, `a-corrected-card-asks-the-draw-again.audit.test.ts`.

**A disqualified qualifier: the CLOSE press decides, and only that one** (G1 addendum, 13 Dec 2026). The app cannot know why he
was disqualified. For his qualifying card he has no score in the round (Rule 1.3c), so the next player comes in; for anything
after it he qualified and his opponent has a walkover. So the Disqualify press and a card save move nobody (he is ranked as if
he were here), and closing the round again leaves him out of who qualified (`keepPublishedDraw`, `closing`). One who WITHDREW is
ranked on every press. Both answers are said beside the press and on the Bracket (`disqualifiedInDraw`, `DisqualifiedInDrawAdvice`)
with one button that re-opens the round and closes it; it is advice, never a What's next job. Two level for the last place on
that close take the draw down, and the close says so.

**Looked at first, written after (20 Dec 2026).** A draw that is out is never emptied before there is another to put up: where fewer
than two hold a qualifying place it is kept. The scores, the number and the results are read and the draw is written on one transaction
behind the event's lock (n14, below), so a first result, a report or another correction landing meanwhile is counted, or waits and is
judged on the draw that was written. Tests: `the-knockout-draw-stays.audit.test.ts`,
`the-knockout-draw-and-the-rounds-around-it.audit.test.ts`.

**A round scored by hand before a knockout (20 Dec 2026; Golf).** The app has no score for it and never will. `EventState.scoredByHand`
is the one answer to what it is to the draw:
- **It decides only where no round scored in the app is left to.** After a medal it used to stand as the last round, everybody
  level on nought, and the draw waited for good. Beside a medal it does not count, and the Bracket says so (`qualifiedDrawWords`).
- **Where it decides, the order is the handicaps'** (`byHandicapThenEntry`): lowest first, to one decimal, strokes given where
  there is no index, nobody's figure last, then the order of entry. NEVER the club's tie-breakers. So is the order for now,
  before any qualifying round has a score. A straight knockout is seeded as before. In flights the Bracket says so too: "by handicap,
  lowest first" off a round scored by hand and where nothing is before the knockout, both for good, and "by handicap for now, lowest
  first" until a round in the app is played; "drawn by lot" is said only of flights divided "Evenly, at random" (`flightsDrawWords`, 24 Dec 2026).
- **Once that draw is out, only a press made to move it moves it:** a changed setting, a close after somebody in it was
  disqualified, or a close that finds another setting than the one it was made with. A new index, strokes given or a late
  entry never does. So the draw is stored WITH its setting, last in the `Event.bracketDraw` list (`serializeBracketDraw`,
  `drawMadeWith`); `parseBracketDraw` passes over it, and a draw stored before that is held to its count alone. The setting
  written down beside the same players is not a changed draw: `bracketDrawWas` keeps what it held (`writeTheDraw`).

**Changing who goes through once a draw is out (20 Dec 2026; Golf).** `setQualifyMode` and `setQualifyPerGroup` are two doors to
one service (`services/who-goes-through.ts`). Asked in this order, before the committee correction: is the setting IN USE changed
(no: saved, silent) → is the tournament completed → has a tie a result, or a report waiting, in any flight (refused) → the rounds
lock. Then the number, the draw and the record's line (`knockout.arrangement`) are one transaction, which asks the refusals again
behind the event's lock. The answer is said beside the press
and, less its instruction, kept in Recent changes. Flights already divided stay, and it says so. Tests:
`a-round-scored-by-hand-draws-by-handicap.audit.test.ts`, `who-goes-through-once-a-tie-has-a-result.audit.test.ts`,
`who-qualifies-says-what-the-draw-answered.test.tsx`.

- **A plate's places belong to the first-round ties** (`plateField`), from the moment the main draw is
  made. It was seeded from the losers known so far and so was drawn again at every result. A seat
  waiting on a loser is `waiting`, never a bye and never "TBD"; a plate's gaps are byes from the start.
- **While the Final is to play nobody has a place** (`finishingPositions`), and Complete asks
  (`unfinishedKnockoutAsk`). It fell through to the round before the knockout, so the medal's winner was
  champion, in the report and the season, until the Final was in. Only a knockout completed with no tie
  ever played is decided on the rounds before it.
- **A disqualified player holds no place**, nobody moves up, and a title he won is vacant
  (`vacateTitle`: `champion` is null and the Final still counts as decided, `finalDecided`).
- Both are dated: `knockoutPlacesRuleFor` keeps a tournament completed before 12 Dec 2026 as published (`RULES_CORRECTED_ON`, `rule-dates.ts`: one line for every corrected rule).
- **The arrangement never changes over a result**, in setup or under a correction (`setBracketMode`).

`a-knockout-draw-never-moves.test.ts` plays all of it, with draws worked by hand, over the real actions
on a database in memory (`stand-in-db.ts`).

## A club league: what has been ARRANGED has not HAPPENED

A league of clubs (flights as clubs, pairs nominated each week, `LeagueSection` on Teams & pairs)
was first run in a browser on 2026-10-13, as its secretary would, and four of the five things it
turned up were one mistake: a statement about golf made from what had been set up rather than
from what had been played.

    the table       "Played 1" for every club the moment a week was DRAWN — a meeting exists
                    from the draw, and the table counted the meetings that exist
    the meetings    "AS", all square, for every four-ball of a week just drawn — an empty card
                    has no holes left to play, so `resolveMatch([])` is complete and level. The
                    line carried a comment saying an unplayed match must read as a dash
    the play-offs   "Final: (1) Ardlui v Balfron (2)" before a ball was struck: the bracket is
                    seeded from the table at every moment, and nobody had played, so it was
                    the first two clubs in the alphabet
    the draw        the final drawn with two of three season weeks never played. Its check,
                    "every meeting before them has a result", is made of the meetings that
                    EXIST, and a week nobody drew has none to be unfinished

Three things to carry forward:

- **`matchIsOver(holes)` is the question; `resolveMatch(holes).complete` is not.** The trap is
  written up in `domain/match.ts` and was walked into again one file away, under a comment
  describing the right behaviour. A comment that states the rule is not the rule.
- **A check built from the rows that exist cannot see the row that was never made.** "Nothing is
  unfinished" is true of a week with no meetings in it. Count what there SHOULD be
  (`LeagueTable.unsettled`: a week of N clubs is N/2 meetings) and compare.
- **Ask, where a committee may mean it.** A league can abandon a week to the weather and go to
  its play-offs, so `drawLeagueWeek(stageId, replace, shortSeason)` asks rather than refuses —
  and its two questions are separate: saying yes to replacing a draw is not saying yes to a
  short season.

**THE SAME TRAP, THROUGH A HOLD (2026-11-08, found by J49).** A result in dispute is held off
every board by `onBoard`, which blanks its holes to `"[]"` — "read as not yet played". The
round-robin table asked `resolveMatch(holes).complete` of that empty card, so while the
Committee had not ruled both players were on P 1, ½ 1 and the halve's points, on the table and
in the head-to-head. `decidedOutcome` (domain/standings.ts) now asks `matchIsOver`, and
`aggregateStats`, the mini-league head-to-head, the member's head-to-head record and the hot
streak all take the outcome from it — one place. Proved by `standings-held-match.test.ts`, the
matrix's "a result held in dispute" cells, and the dispute steps in `e2e/match-results.spec.ts`.

`e2e/interclub-league.spec.ts` runs the season from switching the league on to recording the
play-off hole, and works every four-ball out for itself (90% before rounding, off the lowest of
the four, better ball, the usual wording of a result). Week 1 and the final are typed into the
score-entry screen; weeks 2 and 3 are written as rows, and it says so. What it cannot see is in
its header.

**AND A LOOKUP BY `id: { in: [...] }` HAS NO ORDER.** `nominatePair` looked its two
players up in the tournament, rightly, and then took the pair's order from the
rows that came back: a secretary who picked One and then Four got "Four / One"
whenever the database returned them that way round. It was found by ONE failed
check in about twenty-five passes of the league's browser test, which read as
the test being impatient ("… was not put up"). The page the failed job kept
showed the pair had been put up, under the other name. **A failure that looks
like impatience is read from the page it kept, not from its message** — and
where an action is handed a list, the list's order is the caller's:
`a-pair-is-named-in-the-order-it-was-picked.audit.test.ts` sends each pair both
ways round, because whichever way the database prefers, one of them differs.

**A LEAGUE WEEK ON ONE BALL IS PRICED BY ITS SIDE, NOT ITS PLAYER** (J22,
2026-11-03). A league week takes any pairs format, foursomes and a scramble
included, and `leagueMeetings` priced every card by the player it is filed
under. A shared ball's card is filed under NO player, so its handicap fell
through `?? 0` to scratch: every foursomes side in a league week played off
nought, while its card, the Teams screen and the stored match gave it strokes.
`leagueSideBalls` now prices a shared ball as ONE ball at `sidePlayingHandicap`
(Appendix C, or the committee's own figure), off `partnersWhoPlay` — the same
function and the same partners as the Teams screen. A lookup that falls back to
nought is a price of nought; ask what the row IS before asking whose it is.
`a-league-week-on-one-ball-is-priced-by-appendix-c.test.ts` works it from the
Rules in whole numbers; `league-shared-ball.audit.test.ts` reads it off the table;
`e2e/interclub-league.spec.ts` plays a foursomes week through the screens and
holds the card's "Plays off", the meeting and the table to Appendix C, against
scratch and against each partner rounded first.

And the same day, the stored match: `recomputeTeamMatch` priced the same side
off EVERY member, a withdrawn partner included, while the screen and the league
left them out. All three now ask `sideHandicapFromPartners` (teams.ts), which
requires `withdrawn` of every partner; a sweep refuses a fourth pricer
(`a-withdrawn-partner-is-not-in-the-stored-match.test.ts`).

**A PARTNER WHO HAS LEFT THE FIELD IS NOT WAITED ON** (FA1d, 2026-12-08). After FA1 a side
short of its counting scores has no score for the hole, and a BLANK is a score still to come — so a
withdrawn partner's blank card held every hole open counting two, the match never ended and the
bracket stood still. `MatchBall.leftTheField` (set by `recomputeTeamMatch` and `leagueSideBalls` — since FA1b both
through `matchSideBalls` — from `hasLeftTheField`) makes their blank an absence: holes they returned before leaving stand,
then the side is represented by the partners left (Rule 23.4) and must still return the
committee's count between them, or it has no score (never a shorter sum); nobody left concedes the
hole. `teamProblems(teams, format, countBest)` — the count is REQUIRED — says when a side's players
left are fewer than the count. Cells: the matrix's "a partner who has left the field, in a match";
real rows: `a-withdrawn-partner-is-not-waited-on.audit.test.ts`.

**A LEAGUE WEEK IS THE SAME MATCH AS THE STORED MATCH** (FA1b, 2026-12-08). The league table built
its sides with its own copy of the balls (`leagueSideBalls`), and the copy differed from the stored
match's: it dropped `pickedUp`, so a pick-up read as a blank (a side whose every ball picked up never
conceded, and counting two a partner's pick-up left the hole open instead of losing it), and it made a
ball only of a card that EXISTED, so a partner with no card yet left the side a ball short — counting
two it LOST the hole to a partner who had simply not entered a score — and a withdrawn low handicap
with no card dropped out of the low the strokes come off (Rule 3.2c, the Golf Pro's Q4 of 8 Dec).
Both now build a side with `matchSideBalls` (`services/match-side-balls.ts`): every drawn partner a
ball, card or none, with their pick-ups and whether they left; a shared ball or one card for the side
is one ball. `TeamScorecard.pickedUp` is a REQUIRED field of its card argument. Cells: the matrix's
"a league week scores its pairing as the stored match does", each held to the Rule and to the stored
match's balls written out by hand, and a sweep that refuses a reader building its own `MatchBall`.

**AN AWAY WEEK'S HALVED MATCH IS DECIDED ON THE AWAY CARD** (J26, 2026-11-06). A
committee that settles a halve on "the toughest N holes" ranks holes by stroke
index, and the index is the PLAYED course's. The standings, the week view, the
head-to-head record and the cut out of a match-play round all read the
tournament's index for every match, so an interclub week at another club was
decided on the home club's hardest holes — four readers agreeing with each other
and all wrong. `matchCountbackIndex` (`course-resolution.ts`) is the one answer,
taking the venue as a required argument; readers get it through
`countbackCardsFor` / `state.countbackCardFor`. The long form is in
`combination-sweep.md`, point 7.

**AND ONLY ON A CARD THAT CAN SAY WHICH THEY ARE** (12 Dec 2026; Golf Pro, 9 Dec, rows 12 and 13). All zeros (how a
card with no index is stored), a figure used twice or one outside 1 to 18 was still sorted, level holes fell back to
hole order, and the match went to whoever won holes 1, 2 and 3. Now the step is NOT APPLIED, the committee's next step
decides, the result says why, and a chain with nothing left leaves the match halved. `toughestHoles` /
`toughestHolesUnknown` (`domain/match-tiebreak.ts`) is the one answer, for a level match and for players level in the
table (where one player's card cannot rank its holes the step is asked of nobody in that tie); the test is `onceEach`
(`tee-index.ts`), asked of the figures as PRINTED, because `applyNine` ranks a nine and would mend a broken one. Rounds &
formats warns beside the tie-break. **A result entered before 12 Dec 2026 keeps the order it was decided on**
(`decidedOnTheOldOrder`, off `Match.scoredAt`): the winner is worked out on read, so without it a finished match
would have changed hands. `matrix-toughest-holes-*.test.ts`.

## A table's ties: decided over the whole level GROUP, never pair by pair

**THREE PLAYERS WHO BEAT EACH OTHER IN A CIRCLE SHARE THE PLACE** (2026-11-07;
registered by the J31 review). `rankPlayers` ordered players level on points by
the group's mini-league, but decided whether two NEIGHBOURS shared a place by
asking that pair's own meeting. Bea b Cat, Cat b Dot, Dot b Bea, all level: each
neighbouring pair had a winner, so the table read 2, 3, 4 in ENTRY order, and a
round robin's cut on countback sent the earliest entry through where the
committee owed a draw. The other way about, a group the mini-league DID separate
(+1, 0, -1) shared a place wherever the neighbours had halved their own meeting.
The league of clubs (`orderClubs`) sorted on the pairwise meeting outright — an
intransitive comparator, so a cycle came out in whatever order `Array.sort` reached
and seeded the play-offs that way.

`domain/level-places.ts` (`placesOfLevelGroup`, `placeByPointsThenSteps`) is now the
one rule, for players and clubs alike: everybody level on points is ONE group; each
step of the committee's chain ("Level in the table") is asked of the group;
head-to-head is the mini-league among only the tied, asked AGAIN of any part it
leaves level. The mini-league is matches won less matches lost against the others
in the group, and a match not yet played counts for nothing — an unplayed match
cannot be held against anybody — so in a round robin still being played, a
player who has not met the others sits BETWEEN those who won their meetings and
those who lost them. A cycle goes on to the next step together; once a later
step is reached the chain goes on down and does not start again; whoever the
chain cannot separate SHARES the place. A handicap on an untouched chain and the
seed still ORDER a shared place — they never make one. Every reader of a player
table gets it through `rankPlayers` (the board, the cut via `roundRobinCutOutcome`
→ `cutLineOutcome`, the week view, the export, the report); the head-to-head screen
(`services/head-to-head.ts`) is a record of meetings, not a ranking, and reads
`decidedOutcome` as before.

Three things to carry forward:

- **A cycle is ordinary in a round robin, not an edge case.** Test a tie with
  THREE players level, never two: for two, the pair's meeting and the group's
  mini-league are the same answer, which is why every two-player test passed
  the pairwise rule.
- **Run a ranking test in every entry order.** The fault was entry order deciding
  a place; a fixture entered in one order cannot see it. The cells in
  `a-head-to-head-cycle-shares-the-place.test.ts` run every permutation, the
  matrix runs two, and `properties-round-robin-cut-tie.test.ts` holds places to
  any entry order under any chain.
- **One rule, one place, with a sweep.** A `case "head-to-head"` in a file that
  does not use `level-places.ts` is refused, with a control of the old shape.
  The audit (`the-board-and-the-draw-agree-on-a-cut.audit.test.ts`) puts the
  cycle at a real cut line and holds the board and the draw to the same draw for
  the one place.

## A guest who stands in scores no individual season points (B46, 12 Nov)

Golf Pro + Tournament Director: a GUEST made by "Replace [player] with…" scores no individual season points; the pair's, team's and week's points still count; the absentee, with no card, scores none. The one place: `EventFinish.finishers[].standIn` (REQUIRED) is set in `finishOrderFor` from `isGuestStandIn(guest, decidedBy)` (`domain/attendance.ts`: only a guest CREATED by Replace carries `STAND_IN_MARK`, on their IN row and their OUT rows, written whether or not the club asks each week) and `seriesStandings` scores the eligible players among themselves (Golf Pro): a member behind the stand-in moves up, one tied with it takes the whole place, members tied with each other split. A guest picked from the field, or entered another way (CSV, form), has no mark and scores. A club setting to award guests points is a follow-up (no settings JSON on `Series`; it needs a column and a migration).

## A round's due day is `roundDueDay` (2.1a, 21 Nov)

Whether a round has a day asks `roundIsScheduled(playedOn, roundDueDay(stage))`, never the `deadline` alone: a knockout is dated through its play-by dates (`Stage.knockoutPlayBy`, `knockout-play-by.ts`), so its due day is the LATEST of them (the final's when set), else its deadline; every other round's is its deadline. A qualifier plus a knockout dated only on the Bracket's form used to read "has no date" and left Rounds & formats undone. `one-due-day.test.ts` refuses a second spelling. Still owed: `setKnockoutPlayBy` has no completed-event refusal yet.

## A four-ball in a league counts up to the hole it was won on (N-S3, 11 Dec)

Rule 3.2a(3): a match is over when one side leads by more holes than remain. League points and the table's "holes won and lost" walked the raw card, so a four-ball won 4&3 whose players played on gave the beaten side three points it had not won. `pairingHolesWon` (`domain/league-meeting.ts`) is the one answer to "which holes count", and `a-league-pairing-is-read-only-up-to-its-closeout.test.ts` refuses a reader that walks the card itself. Per system: a point a match reads the result; holes, and holes with a bonus, stop at the closeout; a **Nassau is three matches**, each to its OWN closeout, so holes after the 18's closeout still count for the back nine, and nothing scores on a lead. A nine still undecided once the overall match is won is pending until the round is closed, then half each (`roundClosed`, from `Stage.closedAt`; reopening takes it back), and the meeting card says which nine (`nineUnfinished`). An overall match itself undecided stays pending at the close. Closing the round asks first and says how many nines it halves (`RoundCloseFacts.halvedNines`). Nothing is stored, so the correction has a date: `LEAGUE_POINTS_TO_CLOSEOUT_FROM` (`domain/rule-dates.ts`, the one file holding every such date). A tournament COMPLETED before it keeps the whole-card points its prizes were given on (`leagueHolesRuleFor`); one still in play reads the Rules, and its league table says "Points corrected" once. Reopening a finished one clears its day, so it then reads the Rules.

## A table counts a four-ball when it is FINISHED, every column at once (Golf Pro, 8 Dec; 12 Dec)

`pairingPoints` is a four-ball AS IT STANDS; a table asks `finishedPairingPoints`, `finishedPairingHoles`, `pairingFinished` and `pairingWinner`. Until 8 Dec the points moved hole by hole under holes, holes with a bonus and Nassau, so a side showed Points 5 beside Played 0. Finished: the match is over; under a Nassau all three of its matches are, or the round is closed and the overall is over; or the side forfeited before it was decided (Rule 3.2b(1): a forfeit on a decided card is ignored). `LeagueMeeting.complete` is every pairing finished, so a meeting is not Played, has no winner and asks for no play-off hole while a nine is live; it used to ask `matchIsOver`, a second rule.

Everything that decides a four-ball travels with its holes, in `PairingCard`, every field REQUIRED: `startHole`, `rule`, `roundClosed`, `forfeitedBy`. The **start hole** comes off the round's SAVED tee sheet (`startHoleOfMatch`: the group most of its players are in, 1 with no sheet), because a league goes off in a shotgun and Rule 3.2a(3) counts the holes left to PLAY. A result given as a winner and a margin is stored written out from the 1st, so it is read from the 1st (`storedMatchStart`). So the undecided nine may be the front one. A nine keeps its numbers wherever the group started; only its order changes (`playNassau(holes, startHole)`).

The service works a pairing's `points` and `finished` and a screen prints them (the sweep refuses a screen that works them out). Both tables read one answer: the league's (`services/league.ts`, off the cards) and the pairs' (`teamMatchBoard`, off the stored match), which had also paid the standard bonus of 2 whatever the club had set. A tournament completed before 12 Dec 2026 keeps its old points arithmetic. A league records a side's forfeit as a pair that did not turn up (`markAbsentPair`, below); `forfeitMatch` still takes a side only in a cup. Holes a phone sends after a pair was marked as not there stay on the card, and no table reads them (`holesForTheTable`, 24 Dec 2026; Rule 5.3a): the match is worth what a walkover is until the committee scores it or puts it back. A league completed before `MATCH_ENDINGS_FROM` keeps the table it was read out with (25 Dec 2026); opened again and made final again it takes the rule, and its table says so (`no-show`, `pointsCorrectedLine`).

**A league four-ball is read the way it was KEPT** (`leaguePairingHoles`, 12 Dec). The league worked every four-ball from stroke cards, so a week kept by "Tap who won each hole" read 0-0 for ever, though Rounds & formats offers that choice for any week. Kept by tapping, the stored holes are the match; kept on cards, the cards are, and a result given to a match with no card entered counts too.

## A pair that is not there, and a season counted in meetings (hunt H8 and two rulings, 14 Dec 2026)

Two pairs can be missing, and both are Rule 5.3a: the side that is not there loses. What either pays is `forfeitPoints` (`domain/league-meeting.ts`), the ONE answer, over the holes the week is played over (`PairingCard.weekHoles`, REQUIRED): an untouched card says nothing of its length, and a nine-hole week was paid eighteen holes.

- **Nobody was put up against it** (ruling 10(a)). Only where the league has said how many pairs a club puts up (`Event.leaguePairs`), only up to that number, and never to a club whose opponents put up nobody at all: that meeting is still to be played. `unopposedPairs` decides, `unopposedThisWeek` reads it off the rows for the clubs' table and the pairs' table alike, with what the win pays (`points`, worked there once). It is SAID from the draw and PAID from the MEETING'S first score (ruling 8, below), because until then the missing pair may be named and the meeting drawn again. The number is the league's one number, with no week keeping its own: changed in mid-season it re-scores every week already played, and the setting says so (that it should apply from that week on, as the absent pair's answer does, is a follow-up for after launch). Once the week has a score, a pair still named late for the short club takes the match, and the free win goes (`seatLatePair`); staff only, and kept. Named with nobody waiting for it once its own meeting has a score, it is refused only where it WOULD win a match nobody played (ruling 12: `nominatePair` asks `wonUnopposed`). Where the league asks no number, or the number is already met, it can win nothing, so it is taken and waits, its row on the team sheet says “Waiting for an opponent. It scores nothing until one is named.” (`pairsWaiting`), and the other club's next pair is drawn against it. The free wins are never more than the pairs one club named beyond the other's, so a pair idle in each club pays neither. And marking the round finished is no score: a week closed with nothing played pays nobody.
- **It was put up and did not come** (ruling 7). `markAbsentPair` writes the league's answer (`Event.leagueAbsentPair`: loses, the standard; halved; played later) as the result it is, so every reader already knows it, and `Match.absentSide` keeps who and is read only beside the result it was written with (`absenceOf`). Neither came: no points, played by neither, waited for by nobody (`matchIsDone`, asked by Home, the board, Score entry, the player's own round and the week's sheet; the round's money asks `bothPairsAbsent` beside its own stricter question), and its meeting is never `complete` on that alone (`notPlayed`). The setting keeps the answer of every week that was over when it was changed (`absentPairChanged`). One partner missing is neither: the other plays alone (Rule 23.4).
- **A pair taken out takes its unplayed match with it**, and is refused over a card, its opponents' card, or any result (`matchResultStored`, and a win with no opponents once it counts, which is no match at all): the old question was a card and nothing else, so a tapped or conceded match went with its points. A pair named once the week has begun takes the match left waiting (`seatLatePair`). A drawn week marked finished keeps its pairs: none is added or taken out until it is unticked.
- **The question is asked of the MEETING, never of the week** (ruling 8, 14 Dec 2026). A league fixture is one match between two clubs and its team sheet closes when that fixture tees off: Thursday's first score used to close Friday's sheet, and the first pair named on Friday was then the last. `leagueWeekNow` (`services/league-week.ts`) reads which meetings have a score (`clubsUnderWay`: a hole, a concession or a stroke on any card, of any pair in it), and the free win, the late pair and the redraw all ask it. So with Thursday scored, Friday's pairs are named, changed and drawn as they come, in any order; `drawLeagueWeek` keeps the scored meetings' matches and draws the others again (`meetingsToDraw`), and is refused only when every meeting has a score. Once the week has a score, a meeting with a pair recorded as not turning up stands too ("neither pair" leaves no score), but it closes no sheet and pays nobody. WHICH CLUBS MEET is still fixed by the week's first score: the matches say it, and the rotation is asked only for two clubs in no match yet, because it moves when a club joins. A play-off meeting has no rotation, so its pairs named late are drawn by pressing Redraw this week.

Four readings of a league that asked the wrong rows: a round of matches is in when its MATCHES are over, not when its cards are full (a 5&4 never fills one); the week's page places its sides on their matches (`teamMatchBoard`), not on net strokes; two clubs level are separated on EVERY meeting between them added up (`recordMeeting`), where a second round of the rotation had replaced the first; and the report names the CLUB that won (`clubsResult`), where the players' board made thirty people joint winners on no points. A season completed before the rules' day keeps its table and its points (`LEAGUE_UNOPPOSED_FROM`, `LEAGUE_EVERY_MEETING_FROM`). The season worked by hand is `a-league-season-worked-by-hand.test.ts`.

## Every reader starts a match where its group did (12 Dec)

A round robin, a knockout, a cup and a league all go off a split or a shotgun, and a match walked from hole 1 was over on the wrong hole: won 5&4 off the 10th it is over on the 5th green, and from hole 1 those fourteen holes read 5 up with 4 blank in the middle, still being played. `matchStartsIn` (`domain/match-start.ts`) is the one answer, off the round's SAVED sheet, and gives two numbers: `wentOff` for a pad, `startHole` for a reader of the stored holes (1 for a Final result, which is written out from hole 1). `services/match-start.ts` reads the rows. `loadEventState` puts both on every match as it is built (`withMatchStarts`), so a board handed a match is handed its start; a save that holds only an id asks `matchStartsFor`. The sides are queried only where some group is off another hole. The winner never changes between the two orders, only whether the match is over, its margin, its holes and its points, so the date is asked of the completion (`MATCH_PLAY_ORDER_FROM`) and never of one match. A countback's "last nine" stays by hole NUMBER; toughest holes are looked up by number too, so they ask `countedOnTheCard`. `match-start-hole-is-passed.test.ts` refuses a reader that does not name its start; its list of files still owing one may only shrink.

**The league's own-tees date is asked of `Event.completedAt` too** (`leagueFixtureVenue(match, event)`), no longer of the match: in a season still in play every week is priced by one rule.

**And on the fixture's own CARD, and level in a gross week (13 Dec 2026).** The points read a fixture's own tees and put the strokes on the week's card, so a foursomes won 1 up at another club gave the points to the side that lost. `leagueFixtureVenue` names the nine too, and the holes come from `matchPlayCard`, as the stored result's do. A gross week gives nobody a stroke (`matchSideBalls` asks the basis); a season completed before the day keeps its table (`LEAGUE_GROSS_LEVEL_FROM`), and one in play says "a gross match gives no strokes" under it.

## A phoned-in result has no holes (QS3, 8 Dec)

A round-robin match entered as a Final result adds its margin to hole difference (`holesDiffOf`, via `resultOnlyLead`) and NO holes won or lost. A tie-break step that counts holes (fewest holes lost, toughest N) is skipped for a whole tied group when anyone in it has a result-only match, recorded as `stepsNotUsed` and said under the table (`matchTableNotes`); a point a hole (`holeRatioPts`) gives such a match its result points only, with a note. An all-square final result goes to no countback: `breakMatchTie(..., resultOnly=true)` returns `needsManualResult` with `RESULT_ONLY_COUNTBACK`. The interclub table reads the stored match whenever no card has been entered (`leaguePairingHoles`), and its mark with it.

**In a table, a phoned-in pairing counts when it is FINISHED (9 Dec; 12 Dec).** `PairingCard.resultOnly` is a REQUIRED field (null for a card), so both tables and the meeting card read it, and no table written later can read the invented card. Under a point a match, holes, and holes with a bonus a Final result is over at once and counts from its margin. Under Nassau too since 25 Dec (the Golf Pro; it replaces "nothing until the nines are in", which left such a match 0-0 for good once the results were final): the match is over, so it is Played and Won and its OVERALL point counts at once, as in the money. A nine not given is NOBODY'S, no point and no money, and the row says "Overall counted. Waiting on the front and back nine." or, once the results are final, "Overall only. The front and back nine were not given." (`ninesNotGivenLine`). A nine the result PROVES is not missing: whoever wins the match won at least one, so one nine given to the other side, or halved, makes the other the winner's (`ninesKnown`, `domain/result-only.ts`, read by `playNassau` for points and money alike). A 6&4 or bigger proves the first nine played, and that is NOT worked out, because a Final result does not know the hole it began on. The club MEETING still waits (`pairingSettled`): Played, Won and head-to-head once the nines are in or the results are final, and the play-offs are not drawn before that. Make results final asks (`ninesNobodyGave`). A tournament completed before `MATCH_ENDINGS_FROM` keeps 0-0 (`LeagueHolesRule` `nines-wait`); reopened, its table says "Points corrected". Closing the round does NOT halve a waiting nine: the walk-in rule is for a card the players stopped marking, and a nine nobody reported was played. Tests: `a-nine-nobody-gave-is-nobodys.test.ts` (the ruling's 18 rows, points and money), its audit, and `a-phoned-in-result-counts-when-it-is-finished.test.ts`.

**A forfeit cannot overturn it.** One stored on a Final result is ignored: the match was decided and its nines were played, so nothing is conceded (Rule 3.2b(1)). The desk's hole card for a Final result is blank and says "Final result only. No hole-by-hole card." (`cardToTapFrom`), as the player's card is; a tap starts a real card from nothing. A Final result's nines are stored only where a Nassau reads the match (`finalResultWrite` asks `ninesAskedFor`), and a player's result write loses to a sign-off that landed first (`updateMany` where not confirmed; `a-result-write-loses-to-a-sign-off.test.ts`).

**Nor can an older screen (19 Dec 2026).** Strokes and a Clear do not go over a Final result, or a match finished by tapping, unless they name it as the match they started from (`domain/match-started-from.ts`). The scorer reads the result and what to do; an organizer clears the match to use strokes instead (a team round has no Clear for one match: Clear scores, with a player of that match ticked). Nor does it judge one: a Confirm, a Dispute and a list approved carry the result their screen showed, and a result changed since is named and left as it was. A Clear takes off only what its screen named: the holes (one still being played too), the concession, and each player's stroke card (`unnamedByClear`). A Clear whose answer was lost says to reload, and pressed again it leaves what somebody has entered since. Opened again, the page has the club's match: the strokes, taps or result that Clear was to take off are never put back from the device (`sinceTheClear`), and what was entered after it is. A dispute, or the two nines of a Nassau, added since does not stop a Clear: it names the holes, the concession and the cards only. A match the CARDS finished is nobody's result: its one writer (`services/match-from-cards.ts`) marks it in `resultOnly` (`{ worked: [...] }`, `isWorkedFromCards`), because the cards alone cannot say it. A side whose partners have all withdrawn gives its holes away with no score on them. And a match halved because a pair did not turn up is the league's answer, not a result somebody entered (decision of 19 Dec 2026): strokes are taken over it and the absence goes with it (`halvedByAbsence`).

## A team cup cut short is settled on the points played (N-CUPFIN, 12 Dec 2026)

A cup whose last session was never played, made final by the Committee, read "open" for ever: no winner, no season
places, no final report. The Golf Product Lead's ruling, held by `settleCup` in `domain/cup.ts`:

- **The Rules decide a match, the Committee decides the cup.** A lead with holes left is no point to anybody, however big
  (Rule 3.2a(3)); a conceded match counts in full (3.2b). "Make results final" is the Committee deciding.
- Completed, only decided points count. The team ahead wins; level, the holder keeps it; with no holder it is shared. The
  typed points to win no longer apply, unless the cup was already won on them.
- **Completed before `CUP_SETTLED_FROM`** it reads as it was published: its Committee was never told who the points played
  give it to. Reopen, then Make results final, says so and settles it.
- **Not completed, nothing changes**: the cup is open while a point can still be played. Reopen puts it back.
- The box names what was not played and who that gives the cup to (`settlement.ask`); every reader says it after
  (`settlement.decidedOn`). No point played: the press is refused (`NO_CUP_RESULT`), through the state machine's
  `cupSettles` fact.
- One loader, `cupBoard`: its `tally`, `target`, `verdict` and match states are the settled ones once completed, so a
  reader never works the verdict out again. Test: `matrix-cup-cut-short.test.ts` (a second route: halve every match not
  played), `a-cup-cut-short-is-settled.audit.test.ts`.

## A team cup's lineup has one door (hunt H10, 14 Dec 2026)

Four screens wrote to a lineup and only one of them knew it was one. Teams & pairs deleted a pair and left its match with
nobody on one side; Flights moved a player to the other team, so his match had both its sides on one team and `cupBoard`
counted it for nobody; Rounds & formats made pairs a session of singles; and one stroke on a singles card was not seen as a
start. Each took a point, or the points to win, without a word. The Golf Product Lead's rulings (piece F):

- **Team cup is the door.** `createTeam`, `renameTeam`, `deleteTeam`, `addTeamMember` and `removeTeamMember` refuse a cup session
  (`CUP_PAIRS_DOOR`), and Teams & pairs draws its cards read only under the same sentence.
- **A player in a lineup stays on his team**, scored or not, with no "move anyway": `cupMoveRefusal`, one function for Team
  cup, Flights and Entries. One move is let through: back to the team a misplaced match was made for, the only press that gives
  a played point back. The flights are not made again, nor the field resized, while the cup has a match; and a cut round that keeps
  its flights asks `cupMoveRefusal` of everybody it would put back in the one he played the round before in.
- **A match the board cannot place is shown to staff** (`CupBoard.unplaced`), with its reason and Remove; never skipped. Once
  begun it may not be removed: he is put back, or, where a side is gone, its scores are cleared on Score entry first.
- **Begun is one question**, `lineupMatches(...).begun`: a hole, ONE stroke on either card, a pick-up, a concession, a result
  being settled. Remove, Take the announcement back and the two buttons all read it.
- **Somebody who is out** is named by Withdraw and Disqualify (`leftInLineup`) and stops the announcement of a singles or a
  one-ball side (`announceRefusal`). A four-ball goes out: one partner may play for the side (Rule 23.4). The app never concedes.
- **Format and holes** (`changeCupFormat`, `changeRoundHoles`): the matches follow new holes (in EVERY round, below); the pairs stay where the side
  size is the same; another size asks with the number of matches, and is refused while the lineup is announced.
- **Every one of them asks twice**: before the press, and again on the transaction that holds the event (`lockEventFirst`).
  `addCupMatch` reads who is free there, so two presses make one match.

**New holes take a round's matches with them, whoever drew them** (14 Dec 2026). A match stores its own length
(`Match.holes`) and a typed result is measured on THAT, so a round robin or a league week drawn at eighteen and set to nine
took a 7&6 and refused nothing, and one set the other way refused a true 7&6. `setStageHoles` and `saveRound` have one writer,
`roundHolesOn` (`changeRoundHoles` is it, in a transaction of its own), for every kind of round; a round with no matches changes its length and nothing else. It is refused
once any match has begun, and while a pair is recorded as not turning up with no result to show for it (`played later`, or
neither pair): a blank card there is not a match nobody has touched. Tests: `new-holes-take-the-matches-with-them.test.ts`
and its `.audit` twin.

The words are in `domain/cup-lineup.ts`. Tests: `the-cup-lineup-has-one-door.test.tsx` (the real actions on twelve matches),
`every-door-that-changes-a-lineup.audit.test.ts` (real rows, real waits), `e2e/the-cup-lineup-has-one-door.spec.ts`.

## Who plays the next round (hunt H7, 13 Dec 2026)

Ten faults at the cut and the draw after it, each now one function with one answer:

- **A later round of sides is drawn side against side.** "Draw Round 2's matches" drew a round of pairs as 28 singles, partners
  against each other, over the pairs' six matches. `drawControlsOf` says which ONE press draws a round, `drawSideMatches`
  (`services/draw-sides.ts`) writes it for both presses, and a cut of sides out of a round robin of sides is `sideCutOutcome` over
  the pairs' own table. A side that goes through and is not in the next round is named (`sidesInNextRound`), never dropped.
  `sideCutOutcome` refuses while a Final result's Nassau nines wait (26 Dec 2026), as the play-offs' draw does, and not once the results
  are final. Only a league counts in Nassau, and a league's weeks take no cut, so no press says those words today.
- **Any redraw asks first, with the number.** `generateNextRound(stageId, replace)` answers `needsConfirm` and `existing`; a round
  with a score in it is still refused outright, before the question. A CONCEDED match counts as played here (`matchResultStored`,
  inside `enteredCardCount`), and the refusal says so. **Generate flights** asks the same way (`matchesTheFlightsReplace`): it never
  touches a round of sides, names a round it leaves to be drawn for its cut, and is refused over a result.
- **A cut the app cannot make is refused where it is set**: `cutCannotBeMade`, asked by the set-up control, the press that sets a cut
  and the press that makes one. It makes a cut between two medals of single players, or out of a round robin, and no other
  (a cut of pairs between two medals is not built before launch: ruling 2a, `NO_CUT_AFTER_PAIRS`, word for word).
- **A cut on several rounds asks for the earlier rounds to be finished first**, by name (`roundsToFinishFirst`). Only a finished round
  can be missed, so with Round 1 open a player without a card for it was ranked on Round 2 alone. The app does not guess. The words
  give the way on for a round that was stopped and will not count: clear its scores.
- **A round stopped with cards part played asks before it decides a cut** (`shortForTheCut`, `shortCardsAsk`): how many have no full card,
  and are therefore out. Where nobody has one there is no cut to make, so it is refused, or the round is finished and the answer says
  that no cut was made and everybody is still in the next one (`cutNotMadeWords`).
- **A first cut that would take out cards with scores on them asks, with the number and the names** (`cardsTakenOutAsk`), on the cut card and
  at the press. A press that cannot ask (Draw Round 2, a round removed) does not make it, and Home's cut card waits with the question.
- **"Done" is said only when it was done.** A cut set after its round was finished is made there and then, or the answer says what
  holds it and Home keeps asking (`roundReadyForCut`); a player the cut leaves in because they have played is named (`cardsThatStay`).
- **The flights a round was played in are read off its matches** (`flightsPlayedIn`, `flightsAsOf` in `domain/flights-then.ts`), never
  off the player's column, which the draw after a cut rewrites. Read off the column, "top 1 of each flight" pressed twice gave a
  second, different answer. **What is fixed and what is not (F10):** the draw, and a stroke play round's own standings, always read the
  flights of their round. A round robin's board reads those of the round being PLAYED, so Round 1's flights stand on it only while a
  Round 1 match is still to play; once the last one is in and Round 2 is drawn, the board is Round 2's, with Round 1 picked too, and
  whoever missed the cut stands there in no flight. That was so before and is not changed here.
- **Who is in a round after a cut is `cutFieldOf`** (`domain/cut-field.ts`), at one of TWO MOMENTS: `"made"` (the cut as it stands; null
  while the round before is open again) for the sheet, the board and the pots, and `"recorded"` (what the players were told) for
  what a player is let start, told or handed. `sheetCutRefusal` is the same question of a stored tee sheet: Save and Publish refuse
  it by name. Into a round of MATCHES the cut is made by the draw and recorded nowhere else (`cutIsMadeByTheDraw`), so the field is who is
  in the matches, a side's players where sides play, at both moments. Matches that hold everybody are not a cut's.
- **A place won in the cut is kept by whoever won it**, a player or a side (`madeTheCutAndLeft`). They withdraw after the round is drawn: drawn
  again, they are in it still, the opponent has a walkover, and the next one is not called up. Withdrawn before the cut, they never made it.
- **A note about the line reads the cut's own setting** (`EventState.cutLineScope`), not the knockout's `qualifyMode`: two a flight, in an event
  whose knockout counts the whole field, announced a play-off between two players who were not on the same line.
- **Once the cut is made, the board lights who it sent through** (the cut's own field, less anybody who has left), not whoever the
  table would send today, and it stops asking about the last place. A withdrawal after the cut moves nobody up.
- **A play-off for the last place stands when a loser of it withdraws** (`settlesTie`): what was recorded still settles the tie among
  those who are left.

Tests, every figure worked by hand: `the-cut-and-who-plays-next.test.ts`, `the-next-round-is-drawn-for-who-plays-it.test.ts`,
`a-sheet-holds-nobody-the-cut-left-out.test.ts` (the real actions over a database in memory), the sweep
`who-is-in-a-cut-round-is-asked-one-way.test.ts`, and `e2e/the-next-round-is-for-those-who-play-it.spec.ts`.

## A season whose weeks are scored in different ways (13 Dec 2026)

A medal as week four of a Stableford season turned the whole table to strokes, and with no card in yet the table vanished.
The Golf Product Lead's ruling, held by `overallRounds` in `domain/overall-rounds.ts`:

- Points and strokes are never added. The total is the rounds scored the way MOST of the event's rounds are scored, set up or
  played; level counts go to the earliest round's way. So it moves only when a round is added or edited, never when a card
  comes in. Every other round stands alone: its own sheet, its own winner, and a line that says so.
- Gross and net do add: the total is on the basis of most rounds, and a round's own sheet keeps its own basis.
- Rounds played in sides stand alone beside rounds of single players. Match play rounds stay outside, as before.
- Each week is its own competition: a disqualification for one week is that week's card cleared (`clearRoundScores` with
  the player chosen), and the whole-event press says it takes every week.
- A pair is its two players. A new partner is a new pair: a score in each round and no total; the others keep theirs. A pair
  has a total only when it played EVERY played round; a partner absent, or taken out with nobody in his place, leaves the
  same pair, and so does a partner added (a new pair is somebody in FOR somebody, `pairKeys`). Totals exist only while more
  than half of the latest round's pairs are unchanged (`pairsWereDrawnAgain`; a pair that stayed at home changed nobody's
  partner and is not counted as changed). Pairs drawn again each week make no season total and no champion (`noPairHasASeasonTotal`).
- A round over with no card, rained off, is no round of the competition: it is left out before "most" is counted, it owes no
  pair anything, and no words name it.
- A CUT into a round scored another way makes that round the final: what is played after the cut decides, whatever "most"
  says, and who missed it is placed behind in cut order with `cutScore` ("Missed the cut (68 points)"); of two
  cuts (`overallRounds().cuts`), who missed the second is ahead of who missed the first. With no cut nothing
  says day two is a final, and "most, level to the earliest" stands. Scored the same way, the totals carry.
- Until a counting round has a card the table is the played rounds' own (`tableIs: "so-far"`): no leader, no champion, no
  prize places are read from it.
- With no round picked the board, the television and the phone's Board tab open on a stand-alone round in play, under
  `ownRoundHeading`, with Overall one press away; with none in play, on the overall (`withBoardRound`).

## A result is recorded on the tie the person saw (n14, 23 Dec 2026)

A place in the draw is not a tie. Every knockout door is sent the two players its page drew and records only while
that place still holds them, under the event's lock: otherwise it names the tie as it is now and records nothing
(Q2: never "record it again", which invites recording a match nobody played; since 24 Dec 2026 no refusal of a winner says it, but
"Reload the draw to see what is recorded", because a recorded winner pressed again is taken back). A press with no pair is refused as out
of date. A report a player has filed counts as PLAYED (Q3) until the club approves it or sets it aside: the close and
a corrected card keep the draw for it and say which ties were reported; the arrangement, the flights and how many qualify wait for it.
Setting a report aside asks the draw again. A report whose tie changed is set aside on Approve, on the record (Q4).
The doors that move the draw or the flights, and Undo on Score entry, decide on what they read AFTER the event's lock,
never before it. The rows are `a-first-result-and-a-new-draw-meet.audit.test.ts` and
`a-draw-moves-only-under-the-event-lock.audit.test.ts`; the database's half is migration A074. **A roll-back of
production to a build from before A074 refuses every knockout result where a draw has changed** (the old build names
no tie and the trigger stays): drop the trigger first (`docs/claude/migrations.md`, the A074 section).

**Two staff on one tie (24 Dec 2026).** The two players do not tell two desks apart: Ann v Dee stays Ann v Dee while one
page says Ann won and the other Dee, and one result replaced or deleted the other's with both told yes. So a press also
says which WINNER its page showed, a player or nobody (`showed`), and is taken only while that is the result that is in,
asked under the lock (`asThePageShowed`): otherwise the result in stands, nothing is written, no line goes on Recent
changes, and the presser reads who beat whom. A press for the winner already in is answered yes and writes nothing, so a
second press of a name is a take-back only on a page that shows that name; never read which press it is off the result
that happens to be in. A page loaded before `showed` was sent is out of date.

**A margin is for the margin its box showed (24 Dec 2026).** `setBracketResult` is told what the box showed as well as the
winner beside it: `saw`, as every seen door is (`useTypedBoxes`, `domain/seen-figure.ts`), one margin, or after an answer that
never came each one the club may hold, the newest first. "None" is said and is not the same as saying nothing. All of it is asked
under the event's lock, and the first that applies is the answer: the tournament is completed (asked before the lock too); the press
does not say what it saw, or beside whom, and is out of date (**this door refuses one, where the other seen doors store it**);
nobody played that tie, a bye or a flight's only player (`tieHadNoMatch`; a "TBD" place is not one, and a walkover between two players
takes any margin); the winner is not the one shown; the margin that is in is not one the page saw. The margin that is in, sent again, is a
yes that writes nothing. A margin refused is handed back (`changed`), so the box shows it and the next press is judged like a first
one; an empty one is "no margin" and never "no result" (`marginSaid`), for her win stands. The rows are
`two-desks-on-one-tie.audit.test.ts` and `a-flight-of-one.audit.test.ts`; the table by hand is `two-desks-on-one-tie-by-hand.test.ts`.

**The play-off for third holds its match too (24 Dec 2026).** Its result is a card of holes, and a hole is saved by one write of the
match that never takes the event's lock. So `playOffRefusedUnderLock` holds the match's row (`FOR UPDATE`) before it reads the card.
The order is Event, then Match, then the match's cards, at every door that takes more than one of them.
Its Clear asks both questions under that lock: first who its page said had won (`playOffRefusedUnderLock`),
then whether it names the holes, the concession and the strokes it empties (`whyNotCleared`).

**The report a page showed (24 Dec 2026).** A tie holds ONE report and a second is written over it, so the desk read Ann's
3&2, pressed Approve, and Dee's 1 up was recorded. Approve and Turn down send the report their page showed (`reportShown`:
who reported, who won, the margin as the row holds it) and are taken only while that is the one that waits
(`reportAsThePageShowed`, through `reportAsSeenUnderLock`). It is asked straight after the lock, before an owed draw is
asked: a refused press writes nothing at all. After a refusal the page is NOT refreshed, so a second press can never
approve a report nobody has read. Never compare by the clock: replaced and then filed again as it was, it is the one shown.

**The first report does not vanish (24 Dec 2026).** Where the OTHER player puts a different winner over a report that waits,
`fileTieReportUnderLock` writes one Recent changes line ("Report replaced: …", `knockout.report-replaced`); a player's own
correction writes none. And both screens say beside the report that waits who reported the other result and when, while the
LAST thing each of the two reported names a different winner (`otherResultsReported`: one read of `AuditLog`, and none where
no report waits). It reads the other player's last `knockout.report` line, whose `matchId` says by id what it is about
(`reportSubject`: the report's own row, who reported, who won), never the names in its words: a club corrects a name, and two
players may have one. A line without the ids, or from somebody no longer in the field, is said nothing of. The report's
row goes when the report is approved, turned down or set aside, or when a report of another tie, left from before the draw changed,
is written over: nothing said before that is said of the next one. That line is written in the report's own transaction.

**A result recorded while a report waits says what the report said (24 Dec 2026).** A first result from the draw, To play or Score
entry is stored whatever a player has reported (she is the Committee), and the report it answers never goes without a word.
`reportAnswered` (`services/knockout-result.ts`), asked by `tieWriteUnderLock` alone, reads the report's own row under the event's lock,
never what the page showed, and gives the words and the line. Another winner claimed: whose claim was set aside and when, and one
Recent changes line (`knockout.set-aside`) in the result's own transaction. The same winner: the report is answered, and its margin was not
recorded where the desk gave another or none (one margin in two spellings is one: `marginRead`, for this comparison only); no line. A
report left from before the draw changed is said to be of the tie it was made for, never of this one; where nothing says against whom, the
desk is told only that it was set aside, and the line is Approve's own ("zz-Bea's report of their tie, after the draw changed; ...",
`reportOfTheirTieLine`). The margin a player reported is never copied into a result: Approve is the press that takes it, and it names the
report it records (`own`), so the write says nothing of that one. The three doors hand the words back as `report`; a screen shows them after
its own yes (`ReportAnswered`), through its own refresh, until the next answer to any press there. The Bracket's presses share one place for
them, round the whole screen (`HoldsTheLastAnswer`), and its set-up presses (the flights, the arrangement, the play-by dates, the round
opened again for a disqualified player) take them down too: one of those can make the draw again.

League play-offs are held for later (29 Dec 2026, `src/lib/domain/held-for-later.ts`): no league is given a size, a copy starts with none, and
only a league that already holds a size draws its play-off weeks.
