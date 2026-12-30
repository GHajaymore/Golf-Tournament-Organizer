# Handicaps and tees

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: allowance, course/playing handicap, par strokes, tee choice. Index: `CLAUDE.md`.

## Handicaps: an allowance is taken BEFORE rounding

Rules of Handicapping, 6.2a and Appendix C: a handicap allowance is "applied to the unrounded
Course Handicap as the final step", and the result is rounded once, a half upwards. For a format
with one team handicap (foursomes, greensomes, a scramble) the allowance is applied to each
partner's unrounded figure, the results combined, and the total rounded at the end.

Until 2026-10-13 the app rounded the course handicap, took the allowance of that, and rounded
again — **on purpose, with a comment saying so**, since the first handicap commit in August.
Measured over every index from 0.0 to 36.0 on four sets of tees:

```
                    95%            90%            85%
  a stroke out for  22-25%         22-23%         20-22%     of a field
```

in every net round with an allowance below 100, which is every individual net round and every
four-ball. The USGA's own example (8.6 and 10.3 off 71.0/125, par 71, at 85%) is 8 and 10; the
app said 9 and 9. The FAQ's worked example, headed as the calculation most golf software gets
wrong, printed 14 where the Rule gives 13.

**What to carry forward:**

- **The figures live in two forms and only one may meet an allowance.** `courseHandicap()` is the
  whole number a player is told; `courseHandicapExact()` is what it was rounded from. A field's
  handicaps are a `CourseHandicaps` — a `Map` of whole numbers, with `.exact(id)`. A round's
  answer is `resolveRoundHandicap(...).exact`, or `roundHandicapExactOf(row, whole, exact)`. A
  side member carries `handicapExact`, and `playing` where they play their own ball. **Never
  hand `playingHandicapFrom`, `allocatedStrokes` or `sidePlayingHandicap` a rounded figure**;
  `allowance-is-taken-of-the-exact-figure.test.ts` reads every caller, and refuses the
  arithmetic written out by hand anywhere but in `domain/handicap.ts`.
- **A whole number is right where a whole number is all there is**: a committee's own figure for
  the round (the Rule's exception covers it), and a round frozen before the exact figure was
  kept. `RoundHandicap.frozenExact` is written in the same statement as `frozen`. A reader that
  selects `frozen` and not `frozenExact` prices a frozen round a stroke differently from the
  board for one player in five.
- **`wholeStrokes()` is the only rounding.** 33.9 off an 85 slope is 25.5 exactly and arrives as
  25.499999999999996, which a bare `Math.round` calls 25.

- **Rounded ONCE; the only earlier rounding is the Rule's own, the nine-hole half index to a tenth (6.1b)**:
  `indexForHoles` halves an eighteen-hole index for nine holes and rounds it to the nearest tenth, .05 to the
  larger number (10.5 is 5.3, plus 2.1 is plus 1.0), before the slope; until 6 Dec 2026 it did not, "on purpose".
- **An index is stored with its KIND, by one function** (`storedIndex(figure, kind, source)` in `domain/stored-index.ts`,
  H13 5 to 7 and H17 F5, 13 Dec 2026). `handicapType` "9" is the older nine-hole index, worth twice itself over
  eighteen; a Handicap Index is an eighteen-hole figure. Four doors wrote a new figure beside the old kind, or dropped
  the kind, so 14.2 over a nine-hole 6.8 played off 28.4. `heldIndex(row)` copies all three columns; `kindOfFigure`
  settles a figure nobody said the kind of (the same figure is still what it was, a new one is an eighteen's); a screen
  that asks for an eighteen-hole index offers `eighteenHoleFigure(row)`. `an-index-is-stored-with-its-kind.test.ts`
  refuses any other write; `matrix-nine-hole-index-every-door.test.ts` presses each door.
- **The same figure with the OTHER kind is a change of index**: 6.8 switched from eighteen holes to nine is 13.6. So a
  comparison asks both as eighteen-hole figures (`askedInEighteens` beside `eighteenHoleFigure`: `upsertMember`,
  `updateMember`, the club's rule against typed indexes), and `setPlayerIndex` is told the kind the screen showed
  (`expectedKind`) as well as the figure. Whatever puts players in ORDER by index does it on `eighteenHoleFigure`, or
  hands the field to the draw through `inEighteens` (side draw, flights, groups, the captain's list; H13 15).

**Why eleven thousand green tests could not see it, three ways:**

- **Nearly every fixture hands the engine a WHOLE-number handicap**, where rounding first and
  rounding last cannot differ. A golfer's index has a decimal place. That is an axis, and nothing
  walked it. `allowance-is-taken-of-the-exact-figure.test.ts` walks every tenth from plus 5.0 to
  54.0, on six sets of tees, at nine allowances, against the Rule worked in WHOLE NUMBERS
  (everything is an exact count of 113,000ths of a stroke) so that it shares neither formula nor
  floating point with the code.
- **The tests that did use an index worked out what to expect the way the app did.** Three
  database-backed tests had a helper `playing(tee) = playingHandicapFrom(roundedCourseHandicap, 95)`.
  A test that derives its expectation by the code's own method agrees with the code whether or
  not the code is right. Work the expectation from the RULE, by a route the code does not take.
- **"On purpose" in a comment is not a decision, and neither is a reason that sounds right.** The
  comment argued that the rounded figure is "a real, quoted number a player is told on the first
  tee". True, and beside the point: the Rule says what the allowance is taken of. When a comment
  defends a calculation, check the calculation against the SOURCE it is supposed to follow, not
  against the comment's own reasoning. It was found by writing a browser test that refused to
  take the board's word for the board.

And the guard that was already there: the score-entry screen had this arithmetic written out by
hand, in a file whose own test bans a second pipeline on that screen. The test banned a function
NAME (`playingHandicapFrom(`); the copy was spelled `Math.round((courseHandicap * pct) / 100)` and
walked past it for months. **Ban the shape, not the spelling** — the new sweep matches a handicap
multiplied and divided by a hundred, and has a control proving it recognises all three of the
lines it replaced.

A round frozen before that date keeps the strokes it was played off. See
`docs/deferred-register.md` for the neighbouring things seen and left alone.

**An individual net round has its allowance on its card, as a team round does** (2026-10-13;
Appendix C lets a field under thirty play at 100%). `individualAllowanceFor()` in
`round-allowance.ts` says which rounds have the line, `roundTakesAllowance()` is the same list
asked by `setStageAllowance` before it stores a figure — a gross medal, a singles match, skins
and a round scored by hand are refused — and `allowanceSaid()` is the one sentence both panels
print. The control was missing while the guide said it was there: **a sentence in the help that
names a control is a claim about a screen, and `guide-steps.test.ts` checks the buttons it names,
not the place it says they are.**

**A match is priced as a match, whatever its round was left on** (13 Dec 2026). An old round robin
can still hold Stroke Play or Stableford. Its BOARD is a medal (`roundIsStroke`) and keeps 95%; a match drawn in it is won hole
by hole, so it is priced at 100% and gives the strokes for tees of a higher par. The same for sides (Golf Product Lead, ruling
3): a four-ball, best ball or shared-ball match in a round left on points is won on the lower net score, Rule 6.2b(i)'s case,
so it gets those strokes too. 15.2 off par 73 v 9.6 off par 71, four-ball 90%: 13.03 + 2 = 15 v 9, six strokes; it gave four.
`matchPricing(round, event)` in `round-allowance.ts` is the one answer, asked by the stored result, the league table,
`matchHandicapFor`, the sides on a screen and the printed card; a tournament completed before the date in `rule-dates.ts` keeps
what it published. Never put this in `recommendedAllowance`: the medal asks that too. A round whose RESULT is points gives
none, as before: a Stableford medal played in sides, and `teamStandings` counted over any round.

**A match gives the difference of the two WHOLE playing handicaps** (Golf Product Lead, ruling 1, 13 Dec 2026): singles,
four-ball and every side sharing one ball. Each figure is rounded once (Rule 6.2a), the lowest plays off nought and the others
receive their own less his (Appendix C). The USGA's committee guidance, for US committees only, takes the allowance of the
UNROUNDED difference and can be a stroke different; where the bodies differ the shared text decides, and "13 v 12, one
stroke" is a sum a desk can check. `matrix.test.ts` holds four pairings where the two ways differ and one where they agree.

**A knockout tie has no Match row, so none of those rows reached it** (28 Dec 2026, finding F2): what a player reads on
Board ("You receive 14 strokes from … (23 v 9).", `myTieCard`) is held by
`a-net-knockout-gives-the-strokes-the-rules-give.audit.test.ts` (three flights of 5, 8 and 11, two sets on the course, 100%
and a committee's 90%; 8.2 v 21.3 off 71.3 / 128 / par 72 is 14, and 15 by the unrounded difference) and in a browser by
`e2e/a-net-knockout-says-the-strokes.spec.ts`.

**AND THE FIGURE ITSELF DEPENDS ON THE ROUND, NOT ONLY ON THE FORMAT.** Appendix C gives a
four-ball 85% at stroke play and 90% in a match. The format table holds one number per format and
for Four-Ball held the match-play one, so a four-ball medal was offered 90% as "the recommended
allowance for this format" — and the seeded club's own four-ball round carried 85% "set by your
committee, in place of the usual 90%", typed over the app's figure by whoever wrote the fixture.
A fixture that has to correct the app is a finding nobody filed. `round-allowance.ts` is the one
reader (`recommendedAllowance(format, stage.type)`, `effectiveAllowance(format, override,
stage.type)`); the round's type is a required argument, so a caller cannot ask the format alone,
and `round-allowance.test.ts` refuses a file that reads `findFormat(x).allowance` for a round.
Best Ball's figure for a side of four is still not the table's — see the register.

**Superseded 2026-12-06 (S7): Best Ball is priced per SIDE.** Appendix C prices a shape — how many balls a side has
and how many count — so `bestBallAllowance(sideSize, countBest, headToHead)` is the one rule, every argument
required: sides of four 75/85/100/100 by count at stroke play, a pair's better ball 85 (90 in a match): the
Rules' figures. **J20 (8 Dec 2026), checked against the R&A's current table and the 2020 text:** Appendix C has
no row for a pair counting both or for any side of three, so those are club conventions, never "the Rules'".
**Golf Product Lead, 9 Dec 2026:** a side counting EVERY ball where the table has no row (a pair counting both,
three of three, four of four in a match) plays 100, club convention (`BEST_BALL_EVERY_BALL_CONVENTION`: nothing
is picked, so nothing is cut, and a short side never plays fewer strokes than a full one); a side of three
counting one or two plays 85, and any side but a better-ball pair in a match 90, both club conventions and
closed (no figure invented between the table's rows). The size is the side AS DRAWN (a withdrawn partner does not change it).
`roundHandicapRows` puts each player's side figure on their row (`sideAllowance`), so every reader that
prices a ball through `playingHandicapPartsInRound` gets it; a committee's own figure still wins for every
side. A round frozen before `RoundHandicap.frozenAllowance` existed (a frozen row with none —
`roundFrozenBeforeSideAllowance`, no date) keeps 85 (90) for every side, and a player frozen into it later
is frozen the old way too. **A side keeps the figure it froze at** (F-1515-1, Golf Pro ruling 6 Dec): the
order is the committee's flat figure, then a frozen row's `frozenAllowance`, then the old pin, then the live
shape (`sideAllowancesFor`, the one rule the one loader asks). A withdrawal or a removal re-prices nobody; a
player moved or substituted onto a side is written the RECEIVING side's figure (`joinerTakesSideFigure`, from
`addTeamMember`, the tee sheet's Replace, the league's pair and the cup's pair; until 10 Dec 2026 Replace did not ask
it, so a substitute on a side of four played 85 for 75: `substitute-takes-side-figure.audit.test.ts`).
`every-side-joiner-takes-the-side-figure.test.ts` pins every function that writes a `TeamMember` to it. **The membership
and the figure are ONE write** (11 Dec 2026): `joinerTakesSideFigure`, `sideLostAMember` and `drawnSidesTakeTheirFigure`
take the transaction that changed the side as their first argument and read and write on it, the freeze of a joiner not
yet frozen included (`freezeRoundHandicaps(eventId, stageId, db)`), with the Event locked first (`lockEventFirst`) so two
joins at once each see the other, and completion asked again under that lock (`refuseIfCompleted`, given `tx`). Asked after the commit, as it was, a failure in between left a substitute at 85 for 75,
a pair that could not be put up again, or two cup sides with no match. The automatic draw asks for every side of every
round it fills that is already frozen (a first card from a player on no side; never a finished round nobody named, which it leaves without sides; the round drawn by name is filled and priced, finished or not): the sides are made in that press, so they
have not begun and take their shape's figure on every member, a card a member entered before the draw included (GPL
ruling, G2); until then it never asked, and a pair counting both kept 85 for 100. `a-join-and-its-figure-are-one-write.audit.test.ts`
fails the figure's write at each door. **A round's FIRST card waits for a join being written** (N-JOIN, 12 Dec 2026): in Best
Ball `freezeRoundHandicaps` reads the sides and writes the figures inside `whileSidesStand` (`round-cards.ts`: one
transaction holding the Event row FOR KEY SHARE), so it waits for every press that took `lockEventFirst`, counts what it
wrote, and the next one waits for it; two cards at once do not wait for each other. Before, a pair counting both that
became a three in that instant froze at 100 for the two and 85 for the third. Every door that saves a card has it, because
the freeze does. Never call the freeze without `tx` inside a transaction that holds the Event. The same overlap is closed
in `setBestBallCount` (under `lockEventFirst`) and in a committee's correction that freezes one player
(`correctRoundStrokes`). `a-first-card-waits-for-a-join.audit.test.ts`. Only an explicit committee re-price may change a side's figure: F-1515-2's
"Re-work this side's allowance" (11 Dec 2026), on the side's row of Teams & pairs, shown only where a side's frozen
members hold a figure that is not its shape's (`sideRework` in `domain/best-ball-side-rework.ts`, which asks
`keptFigureLine` for each figure they hold). One press, `reworkSideAllowance` (staff incl. assistant; the `rounds`
scope completion-only, a finished round refused, then the rounds rule, kind `allowance`: a round of matches with a
result and a round a cut was made out of refuse, and the team row then states the two figures without the press),
writes the shape's figure on that side's frozen rows in that round only (`reworkSide`, under `lockEventFirst`). No
`frozen`/`frozenExact`/par stroke, card, `SideInRound` or other side is written; the side stays begun and keeps the
new figure from then on. Completion and the finished round are asked again under that lock; the round's freeze stays
before the transaction (its insert waits on the locked Event row). The line shows after a join and a removal, so its words
are true for both and tell the secretary to leave a withdrawal alone; a press that RAISES the figure says so in the
confirm (GPL, 11 Dec). `rework-side-allowance.audit.test.ts` (the Golf Pro's table), a cell in `matrix.test.ts`.
**That is a side that has BEGUN** (`bestBallSideHasBegun`; N-BBSTART, 12 Dec 2026): it has scored, a hole saved for a
member while he is on it (`SideInRound.beganAt`), and still holds a card. Being there when another group's card froze
the round does not begin it, nor does a card a player returned before he was put on it. Until it begins, every
member's stored figure was written for something else (the round's 85 for a player on no side, the side he left, or the side of ONE he was while partners were
added one by one, which each partner then inherited: a late four at best 1 played 85, not 75). At each join or
removal (`joinerTakesSideFigure`, `sideLostAMember` from `removeTeamMember`, each in the press's transaction) such a side is written the figure for
its shape on EVERY member (`figureAfterSideChange`); once it scores it is fixed like any other.
`best-ball-late-side-from-off-side.audit.test.ts`, and a cell in `matrix-best-ball-allowance.test.ts`. It was asked of
`Team.createdAt` until 12 Dec, so a side made EMPTY before the first card and filled after it played 85 for a four's 75.
An audit that needs a side under way saves its score through `scoreForASide`: a row made straight on the table begins nobody.
**WHEN a side began is RECORDED** (A062, GPL ruling 10 Dec; read since N-BBSTART): `SideInRound.beganAt`,
written by ONE wrap of every card write, `scoreWrite` (`services/side-in-round.ts`), in the card's own transaction
(`SCORE_WRITE_TRANSACTION`: 10 s to finish, 5 s for a connection, never Prisma's 5 s/2 s defaults; measured 10 Dec at
a 3.5 ms median, 5.9 ms max on the dev database). It stamps only when a hole score is SAVED (`savesAHole`): the same
card sent again (a replay, save-and-certify, a file imported twice) starts nothing, so every caller says what the row
held (`ScoredBy.before`, required): a compare-and-swap the strokes it compared, the round code's and the console's
side cards, `writeScorecard`'s plain save and both imports a read of their own row in the transaction (a sweep holds
the key to the upsert's). A card emptied that leaves its
side holding no returned card (`sidesHoldingACard`, also the answer `sidePlayedIn` asks) takes the start away
(`sidesLeftWithoutACardStartAgain`, also after the committee clears chosen players); so does a side emptied of
members, the only member of a side of one substituted, and the whole round cleared. **One side's saves go one at a
time** (`oneSaveASide`, before any read): the Event row FOR KEY SHARE, so a save waits for a join, a removal or a clear in
hand (`lockEventFirst`) and not for another card, then the rows of the card's sides in id order. That closed the three
windows that LOST a start while nothing read it: an empty save landing between `writeScorecard`'s read and its write, an
empty save beside a partner's first save, and the committee's clear of chosen players beside either. Not caught:
- a side still holding a card a member entered BEFORE he joined keeps its start (errs toward begun; the committee's
  re-work, F-1515-2, whose test plan carries it by name).

**Clearing a whole round un-plays it for everybody** (N4, GPL ruling 11 Dec 2026; `clearRoundScores`): players'
cards, SIDE CARDS (`TeamScorecard`, which it never touched before, so the freeze and the starts went while the side
cards stayed, to be re-priced off today's indexes), team and singles matches blanked, match cards, the frozen
handicaps (the committee's override stays), every side's start and a league play-off settled on the round, in ONE
transaction with the Event locked first. A selection keeps the freeze and the starts; a side keeping one card, or a
team match, is cleared as a unit. Money is never touched. Refused: an approved card, a signed-off match, a round
marked finished, a round a cut was made from (`cutsMadeAfter`), and a score its page did not show
(`docs/claude/lock-scopes.md`). `a-clear-reaches-every-result-table.test.ts` holds
the clear to every result table the completed-lock sweep lists; the invariant "no round holds a released freeze and
a returned side card" is asserted after every clear in `clearing-a-round-clears-its-side-cards.audit.test.ts`.

Tests: `a-side-is-stamped-at-its-first-score.audit.test.ts`, `a-side-begins-in-one-place.test.ts`.

**A side that keeps another figure is SAID as kept** (Golf Pro check, 10 Dec, owed item 1): `shapeFigureWhereKept` is the
one comparison of a side's priced figure with its shape's. `teamAllowanceShort` takes `bestBallSheetFacts(...).sides` as a
REQUIRED field (`BestBallSheetPriced`) and says a kept side as kept ("75% for sides of 4, 85% kept by a side of 4"); a join
on Teams (`addTeamMember` → `keptFigureNotice`, `services/side-kept-figure.ts`) returns ONE line, `keptFigure`, shown under
the side, worded by `keptFigureLine` from the joiner's `sideAllowance` as the one loader prices it ("Team 7 keeps 85% in
this round. A side of 4 counting 1 ball plays 75%."); nothing in a pinned round or under a committee's
figure. The tee sheet's Replace says the same line after its own (12 Dec 2026), and the side's row keeps it until the
figures agree (`sideReworkLinesFor`). The league's pair, the cup's pair and the draw make NEW sides, which have no figure
to keep. **The round's card and Teams & pairs say it in the same words** (N-BB2, 12 Dec 2026): `bestBallAllowanceSaid`, from
`bestBallSheetFacts`: "set for each side: 75% for sides of 4, 85% kept by a side of 4", one figure only where every side
plays it (a committee's, or the figure a round under way began at). Teams & pairs said the format's 85% over fours at 75.
The band that gives strokes to a player with no index works them at HIS figure (`BandPlayer.allowance`), and Recent
changes records what each side played (`setStageAllowance`). A four at 85 is never described as 75, nor a three at 75 as
85. `best-ball-kept-figure-said.audit.test.ts`, `a-side-of-three-keeps-its-figure.audit.test.ts`,
`best-ball-allowance-said-on-both-screens.test.tsx`, cells in `matrix-best-ball-allowance.test.ts`. Not yet: the side's
NAME in the printed sentence (`bestBallSheetFacts` carries no name).
**A change of COUNT after the first card re-prices the whole round** (Golf Product Lead ruling, point 5, 9 Dec):
on a Best Ball round the count is what sets the allowance, so `setStageCountBest` takes the allowance's row of
the rounds rule (`beforeTermChange`, kind "allowance": refused where the allowance is, asked once after scores
with both figures in `countChangeAsk`), then `setBestBallCount` writes the count and every frozen row's
`frozenAllowance` in one transaction at the figure for its side's shape as drawn now (`repriceWrites` →
`repricedSideFigure`, the resolver the freeze asks); the frozen course handicaps never move, a committee's figure
and a round kept at its starting figure are untouched, and a finished round (`closedAt`) refuses
(`countFinishedRefusal`). The sheet, the print and the report state the figure the rows carry, not the live
shape (`bestBallSheetFacts(...).sides`, second read point 6). `domain/best-ball-count-change.ts`;
`matrix-best-ball-count-change.test.ts`, `best-ball-count-change-reprices.audit.test.ts`.
**One figure on every screen** (PE review, 9 Dec): `sideAllowance` is a REQUIRED field of the row, so a
reader cannot forget it; `loadEventState` builds its rows with `eventRoundHandicapRows` (one teams read per
event), so the cards, the money and the board price a side the same way
(`best-ball-one-figure-on-every-screen.test.ts`). The printed card and the event report say the figure with
`teamAllowanceShort` ("75% for sides of 4, 85% for sides of 3"); the round's card says "set for each side" and
its Change box starts empty rather than offering one figure for every side. A sweep in
`round-allowance.test.ts` refuses a second copy of the table. Migration A060 pins the figure every played,
unfrozen Best Ball round had before the change (85, 90 in a match) as the committee's figure, so no played
card's number moves (`a-played-best-ball-round-keeps-its-figure.audit.test.ts`).
**An event under way keeps its starting figure** (Golf Product Lead ruling 9, 9 Dec 2026): a release never
changes the terms of a competition in play. Migration A061 marked, ONCE (only in the run that creates the column),
every unplayed Best Ball round of an event under way (ANY round of it played, in any format, or a knockout winner
recorded: a league's stroke week counts) `Stage.bestBallAtChange = "kept"`, and every Best
Ball round of an event with nothing played `"moved"`; a round with the committee's own figure, another format and
the demo club are never marked. A kept round plays 85 (90 in a match) for every side: `roundKeepsTheFigureItBeganAt`
is the one question, asked by the loader, the freeze (a kept round freezes with no figure, so once played it stays),
a joiner and the rules sheet. The committee moves the unplayed rounds to the Rules' figure with one press
(`moveBestBallToTheRules`; played rounds never move); an event not started may keep 85 (`keepBestBallFigure`, refused
once anything is played). The words are `domain/best-ball-at-change.ts`; the mark is never copied. A mark, not a date
and not "equals the old default". The Rounds-screen notice, the staff action and its spec are the follow-up (the
page is held). `best-ball-event-under-way-keeps-its-figure.test.ts`, `best-ball-event-under-way-press.audit.test.ts`,
`a-best-ball-event-under-way-is-marked-once.audit.test.ts`.

**And the table is read against the SOURCE each time, not against the test that says it was.**
`handicap-allowances.test.ts` held the scrambles to being "a club convention, not a published
standard", with a paragraph explaining why that was the honest thing to say. Appendix C has carried
a scramble of four (25/20/15/10) and of two (35/15) for years, and the 2024 edition added a scramble
of three at 30/20/10 — where the app played 25/20/15, the four's shares with the last one dropped,
which is nobody's table. A test that asserts a fact about the Rules is as dated as the day somebody
last read the Rules; the header of that file says when.

## A player with no handicap index, in a round scored net (2026-11-14)

**Nought is not "no index": nought is a scratch golfer's index.** A member whose roster says "no index"
(`handicapSource: "none"`) is stored with a handicap of 0, and until lane N's PR B the pricing chain reads
that 0 (`resolveRoundHandicap`'s `member ?? 0`) and scores the player as scratch in every net, Stableford
and match round. Nothing said so: the launch dialog, What's next, the doors and the round's own list were
silent, and Replace on the tee sheet printed "no index (gross only)" over a player being scored as scratch.

- A Course Handicap is worked from a Handicap Index (Rules of Handicapping 6.1); with none, the strokes are
  the Committee's to give in a handicap competition (Rules of Golf 3.3b(4), as worded since 2023). What the
  committee gives is a **Course Handicap for that round, in whole strokes** (`RoundHandicap.override`), never
  an index typed onto the player: the roster keeps saying "no index", which is true. The allowance is taken of
  it and rounded once, as for anybody (6.2a); a higher par's strokes are added after (6.2b).
- **Who needs strokes is one function**, `needsCommitteeFigure` (`domain/committee-figure.ts`), and one list,
  `playersNeedingFigure`. Do not ask "no index" and "net" side by side anywhere else:
  `no-index-is-asked-in-one-place.test.ts` refuses it.
- **A gross round is not the whole question.** A skins pot is net by default (`SkinsPot.net`) and low net is
  net on any round; both price the player through the board's chain. So the rule takes a REQUIRED `netGame`
  (this player is in a net side game in the round: `netSideGamesFor`, through `potMembership`), and a
  no-index player in a net pot on a gross round is asked, listed and correctable like one in a net round.
  A net pot also needs the round's course to hold a stroke index, which low net does not (24 Dec 2026, `docs/claude/money.md`).
  The words never call that round "scored net" ("plays a net side game in Round 1"). A Nassau rides on the
  round's match, so it is net only in a round scored net.
- **Every door stores a blank as `"none"`**, and `no-index-every-door.audit.test.ts` presses each one (the
  organizer's add and CSV, the roster add and CSV, the public form, a member entering themselves with and
  without a roster row). A door that stores 0 `"manual"` is a scratch golfer nobody declared, on no list.
- **PR A (caught and given)** tells everybody and gives the figure: a band above the rounds on Rounds &
  formats (staff only; Enter gives and moves on), the launch warning, What's next, the rail's to-do, the
  notes on Entries and Teams & pairs. Its words say what is true while the chain still reads the stored
  index 0: "scored as a scratch golfer (handicap index 0)". **Not "off 0"**: the chain converts that 0
  through the tees like any index, so on rated tees whose Course Rating is not par the player plays off
  Course Rating minus par (73.4 on a par 71 is 2.4, so 2) — `no-index-in-a-net-round.audit.test.ts` holds it.
- **After the round's first card**, the freeze (until PR B) writes that scratch figure into history for a
  player nobody gave strokes, and `needsCommitteeFigure` stops asking (frozen counts). So
  `scoredAsScratch`, beside it, keeps naming them on the band and on What's next, and the way on is the
  staff correction (`correctRoundStrokes`, `actions/committee-figure.ts`): whole strokes 0 to 54 and a
  required reason, that player's `override` and `frozen` in one statement, an audit line with old, new, who
  and why; refused once results are released. The launch row, the rail and the doors' notes speak only of
  players still to be given strokes before play. A prize already given on the round goes back to be confirmed when the
  figure changes (row M4, 27 Dec 2026: `takeBackAwardsIfChanged` with `STROKES_CORRECTED`; `docs/claude/lock-scopes.md`).
- **PR B (the sink)** stops the chain pricing a player with no figure, and flips `SINK_LIVE` in the same
  commit, which turns every sentence to "their cards wait". Until it lands, an organizer who ignores every
  notice can still score a player as a scratch golfer; the band and What's next keep naming them.

## Which approved cards feed a club handicap (GPL row 16, 8 Dec 2026)

Until #1657 measured it, `memberHandicapRecord` never read the round's format or the entry's standing:
all sixteen formats fed a member's club handicap record, a scramble included. A side's 62 off 71.0 / 125
put -8.1 on each of four members; the record takes the LOWEST differentials, and one press of accept
would have made a 20-handicapper a plus figure.

The rule (the Golf Pro's re-rule, Rules of Handicapping 2.1a, 2.1b(i), 3.1b, 3.2b, 3.3) is ONE function,
`feedsClubHandicap({ format, scoringBasis, entryStatus, country })` in `src/lib/domain/handicap-feed.ts`, every
argument required, asked once in `memberHandicapRecord`:

- **Format**: only Stroke Play, Stableford and Modified Stableford feed (individual, own ball,
  stroke-scored, scored by the app). Match play, Nassau, skins, four-ball, best ball, every shared-ball
  format and a round scored by hand are counted out as `format`.
- **Standing**: a disqualified entry's card is counted out as `standing` (the committee's call, and the
  app holds no reason). A withdrawn entry's approved card feeds.
- **A blank hole**: on a Stableford or Modified Stableford card it is a hole picked up and counts net
  double bogey; on a Stroke Play card the card is refused (`incomplete`). Never net par: that needs the
  association's approval (3.2b/2). `adjustedGrossScore` takes the answer as a required `blankHole`.
- **The basis is asked too, of the boards' own reader** (QA's gate, 9 Dec 2026). A Stroke Play round
  stored the legacy way, `scoringBasis: "stableford"`, is a points round to every board
  (`isStablefordRound`), so it is one here: a blank is a pick-up, net double bogey, never a refused card.
  Fail-safe as well as consistent: net double bogey is the most a hole counts, so it cannot lower a
  handicap. `basisFor` no longer writes a points unit into the basis of a round that is not Stableford
  (asked for one, it stores net), so the contradiction lives only on rows already stored. Held by
  case 13 of the audit file and the "one reader" cells of `matrix-handicap-feed.test.ts`. A COPY of
  such a round (Copy last event, or the next round repeating the last) is carried by `carriedForm`
  (`domain/round-choices.ts`) as the format the boards scored it on, Stableford off handicap (a Stroke
  Play format is the standard table to `boardKind`, whichever legacy spelling), never as a net medal;
  a SIDE's round on points (a four-ball Stableford) has no such format and keeps its stored unit;
  held by the legacy cells of `copy-last-event.audit.test.ts`.
- **The cap for a plus player** (S9, 8 Dec 2026): Rule 3.1b is par + 2 + the strokes received, "or minus
  any handicap stroke(s) that a plus handicap player gives back", so a plus 2 is held to 5 on a par 4
  they give a stroke back on, never floored at 6. `netDoubleBogey(par, strokesReceived)` in
  `domain/handicap-record.ts` is the one figure: the cap on a played hole, a blank on a Stableford card,
  and the pick-up a card records (`stablefordPickUp` returns it). `net-double-bogey-is-one-rule.test.ts`
  refuses a second copy of the `par + 2 + strokes` arithmetic anywhere else, with a control.
- **A pick-up the card RECORDS is a hole picked up, not a score** (9 Dec 2026, the second reader of
  #1665). The card writes it off the PLAYING handicap (`stablefordPickUp`, the zero-point figure in the
  competition); for handicap it counts net double bogey off the COURSE handicap (3.1b, 3.3). Read at face
  value, index 18.0 off 71.0 / 125 at 95% (course 19, playing 18) posted 7 for a pick-up on stroke index 1
  where the Rule gives 8: 0.9 low, always downward, one hole per stroke the allowance removes. 
  `memberHandicapRecord` asks `pickedUpHoles` with the card's marks (below), off the round's own
  playing handicap (`playingHandicapInRound`), on a round that offers a pick-up (`offersPickUp`), and
  `adjustedGrossScore` counts those holes (its `pickedUp`) at net double bogey off the course handicap.
  **A recorded pick-up is a hole PLAYED, not a missing one**: Rule 3.3 sets no limit on holes started and
  not holed out; the six a card may hold is the app's own allowance for holes NOT PLAYED (Rule 3.2 asks for a
  minimum of holes played and leaves the number to the association), so only an EMPTY box counts towards it, and a card with seven or more recorded pick-ups and no empty box posts. A figure on a
  Stroke Play card is a holed score and stands.
  **The card says which it was (A063, 11 Dec 2026).** `Scorecard.pickUpMarks` holds per hole what the scorer
  said: `true` picked up, `false` holed out, `null` not said; the column is NULL while nothing has been said.
  `holePickedUp` (`domain/pick-up-mark.ts`) is the one answer, whatever the figure, so a handicap corrected
  after play cannot un-pick a hole. A typed or an imported number is a holed score. Every screen holds a hole's
  figure and what was said of it as ONE value (`KeptHole`, `domain/phone-card.ts`: "P6" picked up, "H6" holed, 6
  nothing said), so the two cannot come apart in the queue, the copy on the device or the chooser, and a copy
  kept by an older page (plain numbers) is sent with nothing said (12 Dec 2026). The mark is written in the
  card's own conditional write (`writeScorecard`), and two keepers' cards are compared with it ("P" against 7
  is a conflict). Never backfill it: a guess stored as a fact cannot be told from one.
  **The accepted limit, for a hole nothing was said about** (a card from before the mark, or a client that
  sends none; every screen here sends it): a hole HOLED in exactly the pick-up figure is read as a
  pick-up and counts the course handicap's figure. That differs from what was holed only where the course handicap gives a
  stroke the playing handicap does not, so on at most CH - PH holes, and always upward. Worked: index 17.1
  off 71.0 / 125, par 72: CH = 17.1 x 125 / 113 + (71.0 - 72) = 17.916, so 18; PH at 95% = 17.02, so 17.
  On a par 4 at stroke index 18 (no stroke off 17, one off 18) a holed 6 counts 7 where the Rules give 6:
  adjusted 75 against 74, differential 3.6 against 2.7, 0.9 high. Held by
  `pick-up-mark.test.ts`, `a-pick-up-is-read-from-its-mark.test.ts` (nobody else compares a hole with the
  figure), `a-pick-up-is-marked.audit.test.ts` (real rows),
  `matrix-handicap-pickup.test.ts` (the 18.0 case, the marked and the accepted-limit cells, seven and eight recorded
  pick-ups posting, and every tenth 0.0 to 36.0 at five allowances with a pick-up on each hole, in whole
  numbers) and the pick-up cells of `which-rounds-feed-a-handicap.audit.test.ts` (95%, a 100% round, a
  plus index through the record, and a card whose strokes are not a list).
- **A Modified Stableford pick-up is -3, and so is a blank once the round is over** (Golf Pro, 8 Dec 2026). Not
  holing out earns the worst result the form can give (Rules 21.1b, 21.1c), and on the Modified table that is -3.
  `pickedUpPoints` and `blankHolePoints` (`domain/stroke.ts`) are the one answer for the card, the board, the
  standings and the week sheet; `pointsTableOf` (`domain/points-table.ts`) is the one answer to which table. While
  the round is live a blank is a hole still to come. A Modified card offered no pick-up before the mark, so there
  an unmarked figure is always a score. Tests: `matrix-modified-stableford-pickup.test.ts`,
  `a-modified-stableford-blank-is-minus-three.audit.test.ts`.
- **A partner may pick up on a four-ball STROKE card** (12 Dec 2026). One ball of the side holed is enough
  (Rule 23.2a), so `sideTakesPickUps` (`domain/team-entry.ts`) takes a pick-up wherever each partner plays their
  own ball and refuses it on a side's one ball. It is `TeamScorecard.pickedUp` with no score beside it, and scores
  plus pick-ups make a full card. A hole with too few balls holed is named on the side's card
  (`holesWithNoSideScore`), never skipped in silence; the board's total still leaves it out.
- **The cap is taken on the card of the TEES PLAYED** (the Golf Pro's ruling, 11 Dec 2026). Rule 3.1b's par and
  stroke index are the played set's (Appendices E and F), as its Course Rating and Slope already were. The record
  capped every hole on the ROUND's card, so on a set with its own card (`Tee.pars`, `Tee.strokeIndex`) a hole
  blown up on or picked up was a stroke low where its par is higher, a stroke high where it is lower, and either
  where its index differs: 113 / slope, about 0.9, and all of it on the figure offered to a member with three to
  five cards (the single lowest counts). Worked: index 14.7 off 72.3 / 127, par 72 on a par-71 round: course
  handicap 16.821, 17; a 9 on her par 5 (the round's par 4) at stroke index 1 counts 5 + 2 + 1 = 8, adjusted 75,
  2.4, where the round's card gave 7, 74, 1.5. `handicapCardFor` (`services/handicap-card.ts`, every argument
  required) is the one answer, asked once in `memberHandicapRecord`: the set's own pars by `teeCard`, its own index
  by `dealtIndex`, each falling back to the round's by itself, then narrowed by `applyNine`. **A competition is
  still scored on the round's one card**, and a pick-up nothing was said about is still READ BACK off that card (it was written
  there) and then COUNTED on the tees' own; so the accepted limit above also covers a hole HOLED in that figure
  where the tees' own cap is higher (always upward, never over the Rule's maximum). **And only a set at the course
  played rates the round**: `teeForPlay` ends at "the first set there is", so a round away at a course with no tees
  was rated off the home set, and an event left with no course (its card corrected and the old one kept, or its
  course deleted) off ANOTHER tournament's, because the record loads the venues of every event the member entered.
  The course is now asked first (the round's, the tournament's, its only venue, the course of a set the committee
  named) and only its sets are offered; none, or nobody can say which course, and the round is counted out as
  `unrated-tee` (Rule 2.1). A list of NINE pars on an eighteen-hole course is not that set's card (`teeCard`). Nothing is stored: the record is
  worked on each open, so old rounds are right at the next one, and a figure already accepted stays until accepted
  again. Held by `matrix-handicap-tees-card.test.ts` (by hand, then every tenth plus 5.0 to 36.0 on four sets) and
  `a-handicap-cap-is-the-played-tees-card.audit.test.ts`.
- **Country**: one default everywhere at launch. The argument is required so that widening is one entry
  in `ASSOCIATION_ALSO_ACCEPTS`, not a second rule.
- **Formats an association may also accept (match play, four-ball individual scores) are left out on
  purpose; Golf Pro to verify after launch.** They are scored for handicap by most likely score (3.3),
  which the app does not record.

Not at the save or approve doors: a four-ball card is still saved and approved as a result. Held by
`which-rounds-feed-a-handicap.audit.test.ts` (through the real doors), `matrix-handicap-feed.test.ts`
(format x standing x country x basis, and two decimal-index cells worked in whole numbers: 12.4 with a
pick-up on the last stroke hole is 3.6; 7.3 with six pick-ups is 17.2 and a seventh is refused) and
`one-handicap-feed.test.ts` (no second reader, no second copy).

## The par is the card's (GP-1a, 6 Dec 2026)

**A COURSE HANDICAP IS WORKED FROM THE PAR OF THE CARD THE HOLES ARE SCORED ON**, never from the par
typed for the tee. Rule 6.1 carries `CR - Par` so that `net to-par = gross - CR - Index x Slope/113`
for every player whatever their tees; that holds only if the par in the handicap and the par the card
is counted against are one number. The app scores every player in a round on ONE card (`roundCard`),
while the handicap used to read `Tee.par`: a typed figure, pre-filled 72, compared with nothing. A tee
typed 70 on a 72 card made its players' nets two strokes too good, and with 6.2b on it lowered the
field's lowest par and made EVERYBODY's net too good by the gap. A constant offset: no ordering test
saw it.

- `scoredCardPar(card, stored)` (`domain/tee-par.ts`) is the rule: the card's sum (a nine-hole card
  doubled for an eighteen), the typed par only where the course has no usable card. `cardParOf(tee)`
  (`services/handicaps.ts`) applies it at the three builders of a rating: `teeRatingsOf`,
  `teeRatingFor` and `loadEventState`. `regroup.ts` was a fourth until 22 Dec 2026; the flights now
  take the division figure (`divisionHandicaps`), which is built through `teeRatingsOf`.
- The tees every builder takes are `TeeWithCard`, and the card is REQUIRED: a loader selects it with
  `include: TEE_CARD`, so the compiler found every one and a new one cannot leave it out.
- **The course and the card are the round's (H13-1, H13-3, H13-4, 18 Dec 2026).** `teesForRound(tees, at)` is what every
  reader of a round or a match hands the figures above. It keeps the sets of the course PLAYED (`courseIdPlayed`: the
  match's, else the round's, else the tournament's) and reads each against the card `courseForMatch` scores it on, so the
  par of `CR - Par` and the par on the card are one number. Before it: a round away at a course with no set of tees was
  played off the HOME course's rating (12.4 off 12 became 13 or 18); the tournament's own kept card, or a card typed at
  Score entry, scored the round while the library's card, or the 72 typed for the tee, priced it (one or two strokes for
  the whole field). A course with no rated set gives the Handicap Index unconverted, as the app always said it did. The
  figure beside a player's name on the roster belongs to no round and keeps every set (`teesForRoster`).
  Tested: `a-round-is-priced-on-the-course-and-card-it-is-played-on.test.ts` and its cell in `matrix.test.ts`.
- **A nine halves the card's par**, as it halves the Course Rating (`nineHoleTee`): the app holds no
  nine-hole rating, and pairing a halved eighteen-hole rating with a nine's own 35 or 37 is a stroke
  wrong for the whole field. A par-71 card is 35.5 a nine (the Golf Pro's follow-up (a)).
- **6.2b stays.** A set's card is its OWN where it has one (`Tee.pars`, "empty inherits from the
  course"; `teeCard`), else the course's. Sets that share the course's card share its par and get
  nothing; a ladies' set whose own card is par 72 on a par-71 course is a par-72 set, and its players get
  the allowance of a Course Handicap worked from 72, then the 1 stroke whole. Counted against the round's
  par-71 card, the net is still gross - CR - Index x Slope / 113. No screen writes `Tee.pars` yet; the
  e2e seeds do (the seeded club's Red set, the print kit's), so 6.2b stays walked. A set's own card of
  a LOWER par than the round's card would give every other player strokes they should not have, so
  that writer, when it comes, needs its own check.
- **Rounds frozen by the old code keep what they froze** and are never re-scored (follow-up (b)):
  the freeze is what the field was told on the first tee and played off. `frozenParNotice(eventId)`
  says so to the committee on Rounds & formats where a typed par was not the card's. They are known by
  a fact, not a date: `RoundHandicap.frozenPar` (migration A055) is the card par a freeze worked from,
  written once with `frozen`, null on a round frozen before the column existed. Rounds not yet
  frozen take the card's par by themselves.
- **Nobody is asked for a par the card already says (N-F3, 11 Dec 2026).** `teeParToStore(card, typed)`
  (`domain/tee-par.ts`) is what `saveTee` and `nameMatchVenue` store: the card's sum, the typed par only
  where there is no card (a nine's par is then stored for the eighteen). The editor has a Par box only on a
  course with no card, with nothing waiting in it. A set already stored with another par is left alone by a
  rename and takes the card's when its figures change; no round moves, because strokes never read it. The
  directory import keeps each set's published par (the Golf Pro, 9 Dec).
- **A Course Rating is judged against that par (N-S5; the Golf Pro's ruling, 8 Dec 2026).** `teeCheck`
  (`domain/venue.ts`), d = Course Rating - par: a WARNING past par / 9 over (8.0 at 72) or par / 7.2 under
  (10.0); refused past par / 4.5 (16.0), at 90 or more, with a slope outside 55 to 155, or one of the pair
  without the other; 0 and 0 is "not rated yet". Asked by `saveTee`, `nameMatchVenue` and the directory
  import (`importedTee`: a refused set is kept and saved unrated, never dropped). `teeNote` says it of sets
  already stored, on the tee list; nothing stored is rewritten. Measured over 7,491 rated sets of the
  directory's cards: 98.2% fit, 1.4% are questioned, 0.3% refused.
- **Every rating held here is an EIGHTEEN's.** A nine-hole card counts twice, so a nine's own 35.8 would
  price a field off 72 and take 36 strokes from everybody: it is refused at the typed doors with what to
  type (twice the nine's, same slope) and comes in unrated from the directory.
- Tested: the `matrix.test.ts` cell "a Course Handicap is worked from the par of the card being scored"
  (typed par above, equal to and below the card; cards of 72 and 71; 100% and 95%, with 12.5 one
  stroke out at 95% where 4.2 and 18.3 are two; a nine; Stableford), worked in whole numbers.

## Tees of a higher par, and who chooses the tees

**A PLAYER ON TEES OF A HIGHER PAR IS GIVEN THE DIFFERENCE.** Rules of
Handicapping 6.2b: where the field plays sets of tees with different pars, in
stroke play or match play counted in strokes, a player on the higher par receives
the difference as extra strokes, AFTER the allowance and with no allowance taken
of it. None where a round is counted against par (Stableford).

The app gave none until 2026-10-13. Its own seeded medal is men off par 71 and
ladies off par 72: every lady was a stroke short, and `boards-by-the-rules.spec.ts`
— the test that works a board out "by the Rules" — agreed with the board about
all of them, because its author had read 6.2a and stopped. **A test worked from
the Rules is as complete as the Rules somebody read.** It was found by asking the
golf professional what the tests left out, not by any test.

- `roundPlayingHandicap(exact, allowance, parStrokes)` is what a round is priced
  with. The third argument is REQUIRED: thirteen places worked out a playing
  handicap, and each now says whether the strokes for the pars are in it.
  `playingHandicapFrom` is the arithmetic of an allowance and nothing else, and
  `tees-of-a-higher-par-get-their-strokes.test.ts` refuses it anywhere a round is
  priced.
- **The lowest par is the FIELD's, not the map's.** Nine readers build their
  handicaps from five different groups of players — everybody, one skins pot, one
  side, the two players of a match — and "the lowest par among the players I
  hold" is a different number for each. A pot of two ladies, both off 72, finds
  no difference and gives neither the stroke the board gives both; a skin is won
  hole by hole, so that is a different hole in a different pocket.
  `roundCourseHandicaps` REQUIRES `field`, and `confirmedField(eventId)` supplies
  it.
- `parStrokesApply(format, scoringBasis)` asks the BASIS as well as the format: a
  four-ball can be set to Stableford, and a stroke round can be stored the older
  way as points.
- A round that has frozen keeps what it froze (`RoundHandicap.frozenParStrokes`).
  A round frozen before that column existed reads nought and keeps its nets.

**The freeze holds the INDEX too, for a match played somewhere else** (A065, 13 Dec 2026). A round's first card freezes every
player's Course Handicap at the ROUND's course. A match that names its own course or tees was then given the round's number of
strokes, dealt on the match's card: 15.2 v 9.6 gave 7 before the first card in the round and 6 after it. `RoundHandicap.frozenIndex`
is the eighteen-hole index the freeze worked from, written and cleared in the same statements as `frozen`. `playersInMatch(players,
rowOf, match)` in `domain/round-handicap.ts` is the ONE rule: where the match names its own course or tees, the player is priced
from the frozen index at that course; otherwise from the round's frozen figure. So an index changed after the first card moves no
match, at home or away. Two exceptions, both the round's own figure: a figure the committee gave (theirs, wherever the match is
played), and a row frozen before the column existed (no index is kept, so there is nothing to work from). Every pricer of a match
asks it, and `a-match-elsewhere-is-priced-one-way.test.ts` refuses one that does not.

**A side that shares one ball** (foursomes, greensomes, a scramble) is given the
AVERAGE of its playing partners' strokes for the pars, added whole after the
shares and before the one rounding (`sideParStrokes`, added in
`sideHandicapFromPartners` and nowhere else). 9.6 and 15.2 both off par 73
against par 71: 11.55 + 2 = 14; with only the 15.2 on par 73, 12.15 + 1 = 13.
Rule 6.2b(i) speaks of a player; a side's share is CONGU's guidance (v1.7,
2024): "half the combined adjustments for each side" in foursomes and
greensomes, 25% for a scramble of four. None where the round's RESULT is points
(a match in a round left on points still gets them) or over nine holes. A
tournament completed before 12 Dec 2026 keeps its figures
(`SIDE_PAR_STROKES_FROM`).

**THE ORGANIZER DECIDES THE TEES, AT THREE LEVELS** (Ajay, 2026-10-13): the
tournament's; a flight may override; the organizer may move one player. Where the
course has a ladies' set, a woman nobody has put elsewhere plays it — a DEFAULT
between the flight and the tournament, not a level. `teeIdFor` is the one
resolver and the ladies' rung is a required argument of it, which is how the
compiler found all five places that resolve a tee.

What prompted it: an ENTRANT could set their own tees through three doors — the
Preferred tee box on the public form, a member entering themselves, and adding a
member from the roster — each storing free text as the player's own set, where it
beat the flight's. Every test of tees was green over it, because every one put a
player on a set and asked whether it was honoured. **None asked who had put them
there.** When a rule is about who may decide, the test has to walk the doors,
not the outcome: `the-organizer-decides-the-tees.test.ts` finds every write to a
Player row in the app and allows exactly one to set tees.

- Nothing creates a player with a `teeId`. `setPlayerTee` is staff-only whatever
  the settings say. "Players choose their own tees" is retired; a tournament
  stored with it reads as `own`, which is how it was scored.
- Every reader of a round selects `FIELD_PLAYER`, which carries `gender`. Do not
  write the column list out again: a reader that left `gender` off would put a
  woman on the tournament's rating while the board had her on her own.
- What was left out on purpose is in `docs/deferred-register.md`.

- **The entry file's Tee column is level three, through the same writer** (E2, Golf Product Lead, 22 Dec 2026): the
  secretary sees each row's set on Check the list, and Import moves the player through `setPlayerTee` itself, matched by
  `matchFileTee` against the Tees box's own list (`fileTeesFor`); a blank never reaches for the member's record.
  It says the entry was seen on no tees, so a set chosen for him at another desk since he went in stands, and he is named with why (24 Dec 2026),
  in the import's own words (`chosenWhileImporting`, 25 Dec 2026), known by the refusal's `changed` set and never by its sentence.

- **No starting point stores one set for the whole field** (14 Dec 2026): every template stores `own`, so a woman is priced off
  the women's set (Rule 6.1). "One" is a choice the organizer makes for one event; an event that stores it keeps it.
- **A rated women's set beats an unrated one** (`ladiesTeeOn`, `isRatedSet`, 14 Dec 2026): not rated is stored as 0, which read as
  the lowest rating and won. Where no women's set is rated she stays on that set; she is never moved to the men's rating.

- **The default set is the first by `position`, and every list of tees carries it** (WA-3, 2026-12-06).
  With no tournament tee chosen `defaultTeeFor` takes the first rated set by `position`, then by name.
  `TeeLike.position` is REQUIRED, and `ClubTee` (`clubCourses`, `eventCourses`) and `TeeView`
  (`teeViewsOf`) carry it, so a list that drops it cannot compile. Until then those two lists dropped
  it and named the alphabetically first set (Blue) while the board priced the first by position
  (US Open): on a directory-imported course the strokes printed on cards were worked off one set and
  the nets off another (in production from #639, 26 Sep). Held by `one-default-tee-for-board-card-and-print`
  (unit and audit) and a cell in `matrix.test.ts`. Rounds already frozen keep the strokes they froze.
- **One venue and no course named is that venue** (H13-14, 2026-12-18). "Decide later" and then one course in the
  venue list leaves `Event.courseId` null. `teeForPlay` took the first row there, so an unrated set listed first
  priced the field off bare indexes (20.6 off White 70.1 / 125 / par 71 was 21; it is 22), and publishing did not
  refuse it. With every set at one course it now asks `defaultTeeFor` for that course. Sets at two venues and
  none named: no set at all (19 Dec 2026, the next entry). It judges the SETS, so of two venues where only one has tees on
  file, that one's are used. Held by `the-only-venue-prices-off-its-rated-set` (unit and audit) and a cell in
  `matrix.test.ts`.
- **"No course chosen" is an answer, and a round that has it is not published or scored** (19 Dec 2026, the Golf Product Lead's
  ruling). `courseAnswer` (`course-resolution.ts`) says which of four a round has: a course, the tournament's typed card,
  `not-chosen` (several courses, none named) or `none`. With `not-chosen` the first set on the list used to stand in: the 20.6 above was priced
  at whichever course was added first. Now there is no card and no set, publishing stops, and the first score is refused with who can choose it
  (`courseNotChosenRefusal`); a round that already has scores goes on. Left out: gross match play, and a round of matches where players
  choose. Since 24 Dec 2026 the same question refuses the first card of strokes where the course chosen has no card the format can be scored
  on; holes tapped and results typed are taken. Held by `a-round-with-no-course-is-not-scored.audit.test.ts` and `every-score-writer-asks-for-the-course.test.ts`.
- **A round scored with no course is put right by choosing the course it was played on** (19 Dec 2026, the same ruling). Home, Rounds
  & formats and Score entry name the round. The first press asks and writes nothing; "Yes" writes the plan that was seen, or asks again
  (`round-course-put-right.ts`). Strokes are worked from the index each player STARTED on (`RoundHandicap.frozenIndex`), so the 20.6 goes from
  21 to 22 off White; with no index kept, today's is used and the player named. A committee's figure, every score, and a result tapped, typed or
  conceded stay. A match from cards whose result moves needs approving again; one in dispute stays in dispute only while it is still over
  (`matchIsOver`) or conceded, and otherwise is under way, its dispute ended in the question, on both players' cards and in the history
  (`asStored`, on all three doors that work a match again). The flights on the day are not kept, so the question names the players whose tees
  today's flights decide (`teesOffTodaysFlight`). Refused while the round is closed or the tournament completed or
  archived. Where a later knockout tie has a result, a round of matches keeps its results and strokes. Held by
  `a-round-scored-with-no-course-is-put-right.audit.test.ts`.
- **Whether it may still be chosen is never judged by the course on the round** (19 Dec 2026, the golf ruling on a course the app
  wrote). Choosing Round 1's course, ticking one for the tournament or giving another round its own all leave Round 2 READING a course
  nobody chose for it, and its row looks the same as one that was chosen. `courseStanding` (`domain/round-without-a-course.ts`) is the
  one answer, from what was written down: `round.course-chosen`, the press's own line, finishes a round whatever its strokes say;
  `round.scored-with-no-course`, written by `noteRoundsScoredWithNoCourse` before any door changes the tournament's courses, keeps it
  offered, at any course of the club. With neither line, one figure worked from no par is enough, so a late player priced at the
  course ends nothing. The press is refused where it would change a CLOSED round scored with no course, gross match play
  too where it holds a game worked off the card (birdies, eagles, low net, net skins) with something to play for and somebody in it; the
  refusal then names those games. The tournament's first course
  is also the card of every other scored round that names none (`otherRoundsGivenACard`), so the question names each of them, gross match
  play with a pot included, whose side games are already settled, and the prizes given are to be confirmed again. A completed tournament is not
  given its first course from the tick list either (`keepsItsCourse`). Held by
  `may-a-scored-rounds-course-still-be-chosen.test.ts` (every state, against a table written by hand) and the same audit file.
- **A round that names no course keeps the one it is played on when the tournament is given another** (2026-12-19).
  Moving Round 1 to a second course made two venues, so Round 2, which names none, was played on neither: no card, and
  the first set in the list (the 20.6 above went back from 22 to 21), while the set-up check called it ready.
  `roundsKeepTheOnlyCourse` (`services/round-venue.ts`) now writes the only venue on every unnamed round before another is
  linked: a round moved, a match put at another course, a second course ticked. Not where the tournament names its course.
  Where players choose, only what was PLAYED is written (`whatWasPlayedKeeps`, 19 Dec 2026): a match with a hole decided or a
  card on the match itself, never on its round, so the pairs still to play are asked; a round returned on cards once a card has
  a stroke. Before it, one match named at a second course, by a player too, took the card and the strokes off every match and
  medal already played (22 went to 21). Held by `what-was-played-keeps-its-course-where-players-choose.audit.test.ts`.
  Which of the two a round is, is asked of how it is played (`filedOnMatches` in `stage-types.ts`): a Round Robin set to Stroke
  Play is cards, a Stroke Play Round with Nassau is matches. A match kept this way whose players all have a figure their round
  has FROZEN is marked (`Match.courseKept`) and goes on reading those strokes. Only a card freezes a round, so a match scored hole
  by hole or by its final result is not marked unless another pair's card froze the round: marked, it read what the round froze
  later, with two courses and none of its own, and 22 off White came out at 21. Not marked, it is worked from the index at the
  course it was played on. A match that names a course is worked again off the tees of today, and those may be changed
  after a round of matches has cards in: Blue chosen later made its 22 and 10 into 29 and 16. The mark goes when somebody gives
  the match another course or other tees, and when the round's frozen figures are let go.
  Where the tournament has a card of its own (par AND stroke index, `isWholeCard`), writing the course
  would change that card, so the SET in use is kept instead (`keepTheSetInUse`): the same 21 for 22 came back there too.
  It is written once, on the TOURNAMENT, and marked as kept and not chosen (`Event.defaultTeeKept`). Written on each round, as
  it first was, it stood in front of the tees chosen afterwards on Event details: Blue stored, the field still off White, 22
  for 26. So a choice made later takes its place, a round added later has it, a round's own tees are read before it, and
  publishing still asks for the tees (`chosenEventTee`). "Keep those results" keeps the set the same way, with every tournament it
  reaches locked first. A set somebody CHOSE at another course is written on the rounds and matches played there before the kept
  one takes its place (Blue there was 28 strokes and became White's 25), never over tees of their own. A press that read
  the round before a colleague's press wrote it is told to try again (`writeRoundVenue`). Deleting a course copies its card
  onto a tournament that names it, or has only it, where something was scored on it, players do not choose and it has no card
  of its own (a round at another course is left out of that count only where that course has a whole card; one with none is
  scored on this card); on one nobody has played, that card stood in front of the next course. A tournament already in that state is NOT altered, since which
  course its rounds were on is not ours to guess: `roundCardStatus` says such a round has no course (`playedInMatches`,
  `unchosen`), a draft is not published until one is chosen, and choosing it on Home or Rounds & formats puts the strokes right
  (`chooseTheCourseItWasPlayedOn`, the entry above). Held by
  `a-round-keeps-its-course-when-another-moves.audit.test.ts` and `a-second-course-is-added-one-way.test.ts`.
- **The tournament's own course cannot be unticked** (2026-12-19). It was gone from the list of courses and, being what a round
  that names none is read through first, was still scored on: 22 strokes for the 25 of the course left ticked. `keepsItsCourse`
  (`services/course-played.ts`) refuses the press in words that say to choose another on Event details, and with a score in
  says which round was played there. Held by `a-course-played-on-stays-on-the-event.test.ts` and, on rows,
  `a-round-keeps-its-course-when-another-moves.audit.test.ts`.
- **No event is published on tees nobody chose** (RD-39, the Golf Pro's GP-2, 2026-12-14). That first set by
  `position` is a fallback, not an answer: the numbers look real and nobody named the set. `teesOwedFact`
  (`domain/launch-check.ts`) puts every confirmed player through `teeIdFor` for each round scored off a handicap,
  with the round's set counted only where somebody chose it (the round's, else the event's, on that round's course).
  Anybody left with no set owes one, and `launchRefusal` refuses: "Choose the tees first. Handicaps are worked from the
  tees played." Every publishing door asks that one gate, and the way out is Event details, or the round on Rounds &
  formats when the event's tees cannot answer for its course. It never holds (ruling H16.6): a gross round with no net side game, a
  committee's own format, no course, players choosing their own course, a card with no rated set, a card with one set
  that is also the set an unnamed round is priced off, and a round already played. An event already published is not
  asked, so `defaultTeeFor` stays for those. Held by `tees-owed.test.ts`, `publish-needs-tees.audit.test.ts` and a
  cell in `matrix.test.ts`.
- **No event is published on a round that names no course, where the tournament keeps no set** (the Golf Product Lead,
  2026-12-23). A copy of a tournament that keeps no set (`keepsNoSet`: `defaultTeeKept` with no `defaultTeeId`) keeps none
  either, and a round naming no course cannot be given tees: its field played off the Handicap Index as it is, 20.6 as 21
  where the tees give 22, 25 or 28. `courseOwedFact` (`domain/launch-check.ts`) names those rounds, and `launchRefusal`
  refuses after the card and before the tees: "Round 2 has no course, so its players would get strokes off the Handicap
  Index as it is. Choose its course on Rounds & formats before publishing." The way out opens that round
  (`courseWayOut`), and its Course picker reads "Not set", never a course the tournament does not name. It is not asked
  where the tournament names a course, where it has no course or one of its courses has no rated set, where players choose their own, of a round that
  uses no handicap, or of one already played; a round added after publishing is never refused, and its line says it
  until it has a course or has started. Held by `course-owed.test.ts`, `publish-asks-a-rounds-course.audit.test.ts` and
  `e2e/publish-asks-a-rounds-course.spec.ts`.

## Moved from CLAUDE.md (20 Nov 2026): Golf rules that have bitten

- **Handicaps** (`docs/claude/handicaps-and-tees.md`): an allowance is taken of the EXACT course handicap and
  rounded ONCE (`wholeStrokes()`) — never hand `playingHandicapFrom`, `allocatedStrokes` or
  `sidePlayingHandicap` a rounded figure (`courseHandicapExact`, `resolveRoundHandicap(...).exact`). A player on
  tees of a higher par is given the difference (`roundPlayingHandicap(exact, allowance, parStrokes)` — the third
  argument is required; none for Stableford). The right allowance depends on the round's type, not only the
  format (`recommendedAllowance(format, stage.type)` in `round-allowance.ts`). Work an expectation from the
  Rules by a route the code does not take, with decimal indexes.
- **Tees**: the organizer decides, at three levels (tournament, flight, one player); `teeIdFor` is the one
  resolver; nothing creates a player with a `teeId`; every reader of a round selects `FIELD_PLAYER`.
- **Knockouts and leagues** (`docs/claude/knockouts-and-leagues.md`): past the first round there is no bye; a
  tie not yet played is "TBD"; flights are separate knockouts (`bracketDraws()` is the one answer to "which
  draws"; test with THREE). What has been ARRANGED has not HAPPENED: `matchIsOver(holes)`, never
  `resolveMatch(holes).complete`; count what there SHOULD be, not the rows that exist; a lookup by
  `id: { in: [...] }` has no order.
- **Course cards** (`docs/claude/course-cards.md`): `--revalidate` DESTROYS every card it refuses — judge the
  catalogue with a read-only script that calls `cardRefusal`; yardage is never a reason to discard a card.


## Level players go by the Handicap Index, never by what they play off (ruling 9, 14 Dec 2026)

"Lower handicap index" in the order of ties is the index to one decimal, over eighteen holes, from `lowerIndexAfter` (`domain/lower-index.ts`). The index measures the player (Rules of Handicapping, Rule 5.2); a Course Handicap belongs to the tees and is rounded, so it parts two players of one ability by their tees and makes ties that are not there. The figure is the one the round kept at its first card (`RoundHandicap.frozenIndex`), then the entry; a player with no index goes by the strokes typed for him (`override`, doubled over nine holes) and is last with none. `Player.handicap` on a table of match points IS this figure, and nothing is priced off it. An index is kept beside strokes the committee gave, and a tournament completed before `LOWER_INDEX_FROM` keeps the order it published. Dividing a field into flights stays on `divisionFigure`.

## Round E, the tees (the Golf Product Lead's rulings, 22 Dec 2026)

- **The default set is never a women's set while the course has another** (H13-13, `defaultTeeFor`): a man, and anybody with no gender recorded, plays the standard set where nobody chose; the ladies' set follows a recorded "F" only.
- **A women's set chosen for the tournament is the one the women play** (H13-10): `ladiesTeeOn(tees, course, chosenTeeId)` returns the chosen set where it is a women's set at the course, never the other, lower-rated one. Every reader hands it the round's chosen set (`chosenTeeFor`, the chosen half of `teeForPlay`).
- **Tees typed for a match under a name the course already holds, with other figures, are refused** (H13-9, `nameMatchVenue`, words in `domain/tees-held.ts`); the same figures reuse the set and leave its gender alone.
- **A set a tournament plays from, or was played from, is not removed** (H13-12; one rule, the Golf Product Lead, 23 Dec 2026), both checks asked in `deleteTee` under one lock (`holdEveryTournamentAt`). (1) **Scored off** (any round or match, any tournament, any state, a member's casual round included): held by `scoredOffTheSet` (`services/set-of-tees-in-use.ts`, the one answer to "was a score made off this set", worked through the resolver, so the ladies' set nobody names is caught), asked first and said in its words (`roundsPlayedOff` / `matchesPlayedOff`: `Round 1 of … was played off White, and its scores are worked out from this set. Nothing was removed. You can rename the tees instead.`; a round with no short name of its own is `Round N`, never its type; a casual round is counted and never named). (2) **Not scored off**: held by `removalRefusalFor` (`services/tees-in-use.ts`) while a tournament of the club's that is not completed names it on any of the five links, or a published one is priced off it: "is set to play off these tees", naming the holder the cure is at (D12, D12b): the tournament, `Round 2 of …`, `A match in Round 2 of …`, a flight or a player, the first of several `and N more`. A completed tournament, or one that is not the club's (`notTheClubs`: casual, or another organization's), does not hold a set nobody scored off, and is never named. The course's standard set alone holds nothing. #1892's own "was played off these tees" pair is retired. A link put on the set DURING the remove is seen only if its door takes the Event lock too: a flight's (`setFlightTee`) and a player's (`setPlayerTee`, F-R2, 23 Dec 2026) do, and ask for the set again behind it, so a put either lands first and the remove is refused naming the player, or waits and is refused in the existing words ("Those tees aren't on this tournament's course."), never told Saved and then emptied by the remove (`a-player-put-on-tees-during-a-remove-is-kept-or-refused.audit.test.ts`).
- **A round that has started keeps its tees when the tournament's are changed, and so does a round at another course** (n6, `roundsThatKeepTheirTees`): written on the round (`Stage.teeId`) and said ("Saved: Yellow from Round 2. Round 1 keeps White, because it has started."). A medal too (N6f): one card in is enough, the whole field keeps the set, anybody let in later included, and nothing is worked again; the rounds rule (`field-tees`) is asked only of the rounds the press still reaches (`acrossRoundsRefusal(…, excused)`). With no later round the answer says `Saved: Blue, for any round added later.` Not asked of a round naming no course where players choose. The round's own tees (`round-tees`) stay refused after its first card. Event details draws TWO doors: Played from is shut only by `playedFromDoor` (`services/tees-in-use.ts`: what the press would still be refused with whatever is chosen, a completed tournament or a started round with no one set to keep), so it stays open after a medal's first card; who may play other tees keeps `acrossRoundsRefusal(…, "field-tees")` with nothing excused, as `saveTournamentSettings` refuses it (`eventLocks` takes both; `e2e/tees-shut-once-frozen.spec.ts`, `e2e/a-started-medal-keeps-its-tees.spec.ts`). A flight's and a player's tees stay refused after a round's first card: nothing keeps a flight's set for a round under way (the flight outranks the round in `teeIdFor`, so `Stage.teeId` cannot keep it), and the ruling opens it only with a kept column for it.
- **The rounds rule is asked again behind the Event lock** (F-R6, 23 Dec 2026): the four doors that move every round's tees (`setEventDefaultTee`, `setFlightTee`, `setPlayerTee`, and a change of `teePolicy` in `saveTournamentSettings`) ask `acrossRoundsRefusal` before the transaction for a quick answer, then `acrossRoundsRefusalUnderLock(tx, …)` straight after `lockEventFirst`, read on the transaction (never `roundsFactsFor`, which is the request's cache). A first card (or a side's) that landed in between is a round started there, so the press is refused in the rule's own words; one that comes after waits for the lock (a first card's row holds a key lock on the Event) and freezes off what was saved. Never Saved on Blue with Round 1 frozen off White (`a-tee-press-and-a-first-card-meet.audit.test.ts`). `setEventDefaultTee` is one locked transaction for both of its branches.
- **A match naming its round's own course is not a match elsewhere** (n7, `workedAgainForMatch(row, match, roundCourseId)`): its strokes are the round's frozen ones.
- **A tournament that keeps no set** (D19-29-FOR-21, `keepsNoSet`): where the only course has no tees and another is on the tournament, `keepTheSetInUse` writes `defaultTeeKept` with no `defaultTeeId`, and a round naming no course reads no set at the other course: the Handicap Index as it is, 20.6 is 21 (never 29 off the other course's Blue). **Choosing a set never clears the mark** (the Golf Product Lead, 23 Dec, "Keeps no set"; the PE's review of #1892, item 1): `setEventDefaultTee` puts the set on the rounds and matches at its course with no tees of their own that have not started (`putTheSetOnItsRounds`, the one write, which `keepTheSetInUse` also calls), a started round there keeps the set it started on, and where no round there can take it nothing is saved ("No round is played at … yet, so there is nothing to put on …"). The roster's figure (flights, registration, flights made by handicap) is the Handicap Index too (`rosterTeeId` hands back null), and Event details' Tees line reads "Each round's own".

## The flights are made off the first round's tees (ruling 3; fault H, 22 Dec 2026)

**Generate flights** orders the field on the DIVISION FIGURE: each player's EXACT Course Handicap off the tees they play in the FIRST PLAYING ROUND (`firstPlayingRound`), at that round's course, from `divisionHandicaps` (`services/division-handicap.ts`; its pure half `divisionFiguresOf`), read with `divisionFigure`. The tees are found by the same chain the round's own cards are priced by (`roundCourseHandicaps`: the round's set, the tournament's, then the default set on the round's course; a player's own and his flight's through `teeIdFor`; the ladies' set; the card's par; a nine as a nine). Before it, `regroup.ts` built its own figure event-wide with `roundTeeId` and no course: with two courses ticked and none named that was the first set in the list, rated or not, so a 20.6 off A White (70.1 / 125, par 71: 21.888, 22) was placed on 21, his bare index, beside A Red's players at their Course Handicaps, and three of six landed in another flight. `regroup.ts` is no longer an exemption in `a-card-is-priced-by-its-own-round.test.ts`; `week-view.ts` still is. Held by `flights-with-a-second-course-ticked.audit.test.ts` (on real rows) and the `matrix.test.ts` cell "the flights are made off the first playing round's tees" (eight ways of saying where the first round is, by Rule 6.1 in 1130ths). **A tournament that keeps no set** (`keepsNoSet`; the Golf Product Lead, 23 Dec 2026, "Keeps no set" 4 and "roster tees keeps no set") has no one figure for its rounds, so its field is ordered on the roster's: the Handicap Index as it is, and a player or a flight that NAMES a set on that set, by its own course's card (20.6 naming Blue 74.9 / 137 at a par-72 course is 27.8752), whichever course the first round is at. `divisionFiguresOf` asks it, the one place, so the Generate flights press asks both rules. Not yet on it: the round-robin cut's new flights (`inTheTableCut`, the stored index) and the board's tie-break (5b, 5c).
