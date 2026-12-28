# Design, SECOND VERSION: a league's play-off is read from the draw that was STORED (N1, SERIOUS, live). Principal Engineer, 28 Dec 2026

Read only. Nothing run by me. This version answers `read-league-playoff-NOT-OK-2026-12-28.md` (points 1 to 6, amendments a to e), Golf 28k (nos 7, 11 and section 5) and QA 49. The reader's runs are relied on, not repeated. The first version is below, marked WITHDRAWN.

## 0. Bad news first
- **"Nothing needs storing" was wrong.** The first version guessed in four places (the reader's QA 6) and could name a wrong champion where today names none. Amendment d is taken: a migration, **A085** (A084 stays K2b's).
- **Part 1 is now about 37 hours, not 18,** and the rows are more (section 5). Three rounds on Fri 8 Jan hold only with no slack at all (section 7). The honest date is **Tue 12 Jan**.
- **Draws made before this ships are not fully cured,** and at three league sizes the directed rule for them can do worse than live (section 3). One line of disagreement with the direction is there.
- Two of my claims did not hold: the Guide HAS a league play-off step (`guide-steps.ts:736-737`), and the every-meeting-scored refusal is at `actions/league.ts:973`, not :984.

## 1. The rule (one place)
**A play-off round is drawn when `drawLeagueWeek` has stored its draw on the round. A stored draw is read; nothing else is ever read as a play-off draw. A round with no stored draw is worked out as today (round one from the table, later rounds from the winners of the round before as read).**

- **What is stored, once, when the draw is made:** on the week's `Stage`, one nullable text column `leagueDraw` (JSON). Written by EVERY press of Draw on a league week, inside its transaction (the event row is already held, `actions/league.ts:1021`):
  - a season week: `{ "playoff": null }`. It says "drawn after this shipped, and not a play-off", so no setting changed later can turn it into one (point 1).
  - a play-off week: `{ "playoff": { "size": 2|4|8, "round": 0.., "meetings": [{ "a": clubId, "b": clubId, "seedA": n, "seedB": n }, ...] } }`, the meetings in BRACKET order, every meeting of the round whether or not its clubs have pairs yet (points 2, 3, 4), the seeds as drawn (point 6, Golf no. 11).
- **Read by one function,** `readLeagueDraw(text)` in `domain/league-playoff.ts`, which validates the JSON at the boundary (types are erased; a column is text). Anything it cannot read is "no stored draw".
- **A stored play-off draw is USED only if** its `size` is the league's play-off size now, its `round` is this week's place among the play-off rounds now, and every club in it is still a club of the league. Otherwise the round is worked out as today, and nothing of it is trusted. So Top 2 changed to Top 4, a round added or removed, or a club removed as a flight, gives today's behaviour and never a guessed bracket.
- **Results** are looked up for the stored pair among the week's meetings, by the two clubs, as today (`league-playoff.ts:238-241`). `Match.round` and list order are NOT read for a stored draw, so `league-draw.ts` is not edited and amendment b is not needed for new draws.
- **A later round not yet drawn** is the winners of ADJACENT stored meetings, carrying their stored seeds.
- **Champion:** the winner of the stored final (Golf no. 1). **A semi's winner changed, final stored and not played:** the final is kept as stored (28k no. 7).
- **`offTheTable: boolean[]`** (REQUIRED on `LeaguePlayoffs`, per round): true only when who meets whom, in which place, differs from what the table and the earlier rounds give now (amendment a). The Play-offs card then says Golf's line, with 28k's addition "The committee may still draw again until the final starts." (UX Writer signs.)
- **Seeds:** `seedA` / `seedB` become `number | null`. A stored draw prints its stored seeds. A round read by the old-draw rule (section 3) off the table prints none (amendment c). Never today's place on a fixed draw.

**What Draw does (the one door, `drawLeagueWeek`):**
1. No usable stored draw: the meetings come from the bracket as today, and are stored with their seeds in the same transaction.
2. A stored draw, the ordinary press (and its "already drawn" yes): the meetings are the STORED ones. Only the four-balls are drawn again, by today's rules. So a club that changes its pair (point 5) and a club that names its pair late (point 4) keep the fixed draw: zz-2 v zz-3 is drawn when zz-3 has a pair, 1 v 2 stays 1 v 2.
3. **`again` (new, REQUIRED, cleaned at the boundary with the others in `cleanLeagueDrawRequest`): "Draw the play-offs again".** The press is on the Play-offs card's line, with Golf's question. The new meetings come from the table (round one) or the earlier rounds as read; this is the first version's `drawing` argument, kept, and passed only here. Refused, nothing written (28k section 5, Golf's words), while a stored meeting with a result is not in the new draw, or a later play-off round has a score. A played meeting between the same two clubs is kept as played. Otherwise the stored draw is replaced and the unplayed four-balls drawn again, in one transaction.

Deliberately NOT done in part 1: the sentence at the save (part 2); refusing a correction that changes a play-off winner once the next match has a score (part 3); the automatic follow for a draw players cannot see (kept and told is safe; the reader found `/week` shut to players when the board is organizers only, by reading); a later round's stored draw is not rewritten when an earlier round is drawn again (its card says it stands off; the committee draws it again).

## 2. The migration: A085, additive, no backfill
`ALTER TABLE "Stage" ADD COLUMN "leagueDraw" TEXT;` and nothing else (the builder reads the generated SQL; an unrelated `DROP DEFAULT` is a schema fault). Safe on a populated database, null everywhere at first.
- **If A085 lands before A084:** the two are independent and both additive, so a fresh database replaying A084 then A085 is the same database. On production A084 would arrive as an earlier-named folder after a later one was applied. I BELIEVE `prisma migrate deploy` applies it as pending; NOT checked. The main session reads `migrations-replay-in-the-order-written.test.ts` and Prisma's rule before either merges. If it refuses, whichever lands second is renamed to the next free number before its merge. K2b's builder drafts with `migrate diff`, never `migrate dev` (rule l).
- Copy last event and Copy season (`services/clone.ts`, `services/copy-season.ts`): a copied week must NOT carry the draw. NOT read by me; the builder reads how each makes a `Stage` and adds a row.
- Clear (whole round or one match) leaves the column: a cleared final is still the stored final, to play.

## 3. Draws made before it ships (the column is null)
As directed and as QA 49 ruled: a week in a play-off place, with matches and a null column, is read by its meeting numbers IF the whole week is "usable" in the reader's words (every four-ball of a meeting has the same number; whole numbers from 1 to the round's number of meetings; no two meetings share one; no club in two meetings; a gap is usable and the blank goes in the missing place; 0, doubled or beyond: the table). `LeagueMeeting` and `MeetingOutcome` carry the number (REQUIRED, amendment a). "Agrees" means same clubs, same place, same side. Otherwise the table, as today.
What is still possible for them, one line each:
- **3 clubs with Top 2; 4 or 5 with Top 4; 8 or 9 with Top 8:** an ordinary season week drawn BEFORE the ship, later put in a play-off place by a settings change, has usable numbers and can be read as the play-off, naming a champion or pairing nobody played for. **Worse than live** (live names none). New weeks cannot: they carry `{ "playoff": null }`.
- **Four clubs, the semis numbered 2 and 3** (one drawn late): "beyond", so the table, and N1 is not cured there. No worse than live. QA to say whether two semis are read in either order.
- **Eight clubs, a late or redrawn quarter** (point 2): numbers beyond 4, so the table. Not cured, no worse than live.
- **Points 4 and 5 on an old draw:** as live until Draw is pressed once, which stores it.
- **Seeds:** none printed off the table.
**My one line against the direction:** for old draws I would read the table as today and drop the usable rule: sign-ins are held and no club has a league, so it protects almost nobody, it is the only place left that can do worse than live, and it costs about 6 of the 37 hours and five of the rows. QA 49 ruled the other way before point 1 was run; QA and Golf to say. The page is written as directed.

## 4. Files, tier, hours
**Part 1 files:** `prisma/schema.prisma` + `prisma/migrations/A085_a_league_week_keeps_its_draw/`; `domain/league-playoff.ts` (`readLeagueDraw`, `playoffBracket` taking the stored rounds, null seeds); `services/league.ts` (`leaguePlayoffs`, `LeaguePlayoffs`, `LeagueMeeting`'s number); `domain/league-meeting.ts` only if the number cannot be carried otherwise; `actions/league.ts` (`drawLeagueWeek`, and the request's cleaner wherever `cleanLeagueDrawRequest` lives); the three readers' calls (`LeagueSection.tsx:119`, `LeagueWeekSection.tsx:44`, `services/league-report.ts:42`); `LeaguePlayoffs.tsx` (the line, the press, null seeds) and the client piece that presses Draw; `guide-steps.ts:736-737`; `docs/claude/knockouts-and-leagues.md`; `docs/one-rule-one-place.md`. NOT edited: `league-draw.ts`, `league-week.ts`, and all seven files the score release leaves alone.
**Tests touched:** `league-playoff.test.ts`, `league-playoff-pinned.test.ts`, `league-playoff.audit.test.ts`, the rows file, a `matrix.test.ts` cell, `a-corrected-card-asks-the-draw-again.test.ts:99` (reason reworded, exemption kept), and the four that call `leaguePlayoffs` (amendment e): `a-league-season-worked-by-hand`, `a-league-meeting-is-complete-when-every-pairing-is-finished`, `a-league-season-is-over-when-it-has-been-played`, `a-league-week-counts-as-it-was-kept-and-where-it-started`.
**Tier (read from `scripts/qa/layers.mjs`, not run):** core, arithmetic (`services/league.ts`, :960), three rounds, all countries, alone (QA 49), with a migration.

| Part | What | Hours | Holds Go live |
|---|---|---|---|
| 1 | The stored draw, the reading, Draw's three cases, the card's line and press, old draws | **37** | **YES** |
| 2 | The save's sentence at every door (`playoffsSaid` at the `drawAgainIfClosed` seam), 28k no. 10's sentence, rows 5a and 5b | 28 | Golf: before launch. QA to grade once part 1 is live |
| 3 | Refuse a correction that changes a play-off winner once the next match has a score; own short design first | 16 to 24 | the same |
| 4 | A side's card with no match (section 6); the reader would grade it SERIOUS | 14 | QA to grade |

Part 1's 37: migration, schema, copy doors 2; domain rule, reader of the column, hand-worked unit rows 7; old-draw rule 6; service 3; Draw's three cases and the 28k refusal 6; card line, press, question, seeds 4; matrix, pinned, guard, four files 3; guide, docs, impact and fault lists 2; one correction pass 4. The Test Engineer's rows are not in it.

## 5. Rows owed before the build (Test Engineer; Golf's figures where they exist)
The reader's five, each through the app's own doors:
1. Point 1, three cases: four clubs and three clubs with Top 2 chosen after week 3 (no champion named; the final is first v second by the table); Top 2 changed to Top 4 (week 3 is not the semis; Draw refuses as today). Each also for a week drawn before the column (null), at the three sizes of section 3, whatever QA rules there.
2. Point 2: eight clubs, zz-8 names its pair late, 4v5 scored, Redraw, all played, a week 2 card corrected: semis 1v4 and 2v3.
3. Point 3: seeds 3/4 and 5/6 change places after the quarters: semis 1v4 and 2v3, `offTheTable` says so.
4. Point 4: four clubs, 1v4 played, zz-3 without a pair, a correction puts zz-2 first: zz-3 names its pair, Draw draws 2v3.
5. Point 5: final 1v2 off the table; zz-2 withdraws its only pair and names another; Draw gives 1v2 with no question. With two pairs, the "already drawn" yes gives 1v2. Only Draw the play-offs again gives 1v3.
And the first version's ten, which stand: Golf ex. 1 (20 / 19.5 / 8.5 / 0 to 20 / 10 / 9.5 / 8.5, final 0-10, champion kept); drawn not played; Draw again + yes; Golf ex. 5 (six clubs, semis 6-4 and 7-3, fourth 15 to 13: the final draws); four clubs 30 / 24 / 20 / 15 reordered; eight clubs slot order; final cleared; season week closed; a play-off hole on a meeting off the table; the control (2, 4, 8 clubs, no correction: unchanged but for nothing, the seeds being the same as drawn).
New with 28k: 28k section 5's example (Draw again refused until the changed semi is cleared; the other semi kept as played); A (semi 1v4 corrected to zz-4, final stays 1v2); the seed printed is the seed drawn after the table moves; a copied event carries no draw; a stored draw with a club removed, or the size changed, reads as today. 5a and 5b stay with part 2.
**Planted faults (final head):** the stored draw ignored; a season week's marker ignored; `again` taken for the ordinary yes; the 28k refusal dropped; adjacent winners paired by list order; today's place printed as the seed; `size` or `round` not compared; the column copied by Copy last event; `offTheTable` always false.

## 6. Part 4, sized apart: an import before the draw leaves a card with no match beside the desk's card
Proved by the reader through the real doors: the table and the match disagree, and a save naming no match flips the table. Cause: the league reads a side's cards by side, with no order (`services/league.ts:382`, `match-side-balls.ts:135`); the import keys a side not yet drawn on no match (`actions/tournament.ts:10541-10543`); `saveTeamScorecard` takes a card with no match for a side that is in one (`:6066`).
**Smallest cure, three lines of rule:** (i) the league reads, for a four-ball, that match's own card, and a card with no match only where the side has none for the match, never "the first found"; (ii) `saveTeamScorecard` refuses a card naming no match for a side that is in a match of that round; (iii) the import refuses a row for a league side not yet drawn ("Draw the week first"). No migration, nothing re-keyed. Old rows are settled by (i).
Files: `services/league.ts`, `actions/tournament.ts` (two refusals; one of the seven files, which the score release only leaves alone, so after its merge on Mon 11 Jan), tests, Guide's import step. Arithmetic, three rounds. **14 hours.** After part 1 (same file). Not followed: the round code's own save (`play.ts:1190`).

## 7. Does Fri 8 Jan hold
Only if all of these: READ, OK on Tue 29 Dec; rows by Thu 31 Dec; build Wed 30 Dec to Sat 2 Jan; the reads on Sun 3 Jan; one pass and the final head by Tue 5 Jan; planted faults Wed 6 to Thu 7 Jan; K3 merged by Thu 7 Jan. No day is spare, there is a migration, and this change has already been sent back once. **I do not promise it. The honest date is three rounds on Tue 12 Jan, on the score release's merged head (no shared file), merged Wed 13 Jan.** Part 2 then has its final head about Mon 18 Jan. Parts 3 and 4: the week of 18 Jan, after their rows.

## 8. Decisions wanted
1. QA and Golf: old draws by the usable rule (as written) or by the table as today (my line in section 3); and four clubs' semis numbered 2 and 3.
2. Main session: the A084 / A085 order (section 2).
3. QA: Fri 8 Jan with no slack, or Tue 12 Jan; the grades of parts 2, 3 and 4 once part 1 is live.
4. Test Engineer's order: the reader's rows 1 to 5 added (they go beyond Golf's paper; point 1's expected answers are "as today").

---
# WITHDRAWN: the first version (28 Dec, earlier). Kept as the record. Nothing below is to be built from.
What of it still stands is restated above. Withdrawn in particular: "Nothing needs storing"; "No migration"; "drawn = the week has a meeting"; the order `leagueMeetings` returns as the bracket order; today's place as the seed; a blank put last; 18 hours; Thu 7 / Fri 8 Jan; "no league play-off step in the Guide"; `:984`. Its section 1 (how it is today) stands with those two corrections. The main session's additions at its end (Golf 28k, QA 49) are taken into the version above.

## (WITHDRAWN) Design: a league's play-off is read as it was drawn (N1, SERIOUS, live). Principal Engineer, 28 Dec 2026
Read only. Nothing run, no test, no type check, no `qa:changed`. Code read in worktree `wplayrow` (6c683fa61 on main be168953d).
Golf: `golf-rulings-2026-12-28j.md`. QA: 47.5, 47.2. Proof relied on, not re-read by me: run 52404941823 (rows 2, 3, 5a, 5b red).

### (WITHDRAWN) 1. Bad news first: how it is today

**Nothing needs storing. The draw is already stored, and the bracket does not read it.**

- A play-off week is an ordinary week. `drawLeagueWeek` asks the bracket for this round's meetings (`actions/league.ts:932, 954-962`) and writes one `Match` row per four-ball, `teamAId`/`teamBId` being the two clubs' pairs, **`round` = the meeting's number in bracket order** (`actions/league.ts:1036-1049`; the number is set at `domain/league-draw.ts:178`). So who meets whom, and in which bracket slot, is on the week's own matches.
- The bracket is built from the TABLE at every read: `leaguePlayoffs` takes `table.rows` as the seeds (`services/league.ts:663-664`) and `playoffBracket` makes round one from seed numbers (`domain/league-playoff.ts:229-234`). The week's matches are used only to look up a result for the pair the table names (`league-playoff.ts:238-241`, `267-269`). A drawn meeting between two other clubs is found by nothing.
- So after a late season correction that changes the top 2, 4 or 8:
  1. a played final is read by nothing; `champion` is null (`league.ts:730`); the club's report loses its champion (`services/league-report.ts:56`);
  2. a drawn final shows two clubs on the Play-offs card and two others on the week;
  3. **worse than the launch check said:** with semi-finals played, the final CANNOT BE DRAWN. The semis the table now names have no result, so the final's meeting is null and the press answers "The meetings for this play-off round are not known yet." (`actions/league.ts:954-960`). By reading; no row.
- **Draw** on a play-off week that has a score: the scored meeting is kept, the others are drawn again between the same clubs (`league-draw.ts:182-187`), and a week whose every meeting has a score is refused (`actions/league.ts:984`). With no score it asks "This week is already drawn", and yes replaces it from the table (`league-draw.ts:177-179`, `actions/league.ts:993-1001`). Draw never deletes a played meeting. Good as it is.
- **Clear** empties the matches' holes and keeps the rows (`actions/tournament.ts:10904-10911`); a whole-round clear deletes a play-off hole decided on a level meeting and keeps a committee override (`:10946-10947`). So a cleared final is still drawn. Today it then follows the table; it should stay the drawn final, to play.
- **Close** (`setRoundClosed`, `actions/tournament.ts:11613`): for a league I read only its effect in the reader, `league.ts:396` (it settles a Nassau's nines). It deletes no match. NOT read line by line.
- Staff may write on a closed week (the rows say so, `a-closed-round-takes-no-taps.audit.test.ts:309-311`), so a closed season is no protection.

### (WITHDRAWN) 2. Part 1, the smallest cure of the serious part: THE READING. No migration.

**Rule (one place, `playoffBracket` in `domain/league-playoff.ts`):** a play-off round that is DRAWN is read from its own meetings; a round not drawn is worked out as today (round one from the table, later rounds from the winners of the round before as read).

- "Drawn" = the week has at least one meeting (`leagueMeetings` returns one). Golf's "fixed when players can see it or at the first score" is taken as "fixed when drawn": I found no moment a drawn league week is hidden from players (ASSUMED, not walked), and Golf ruled "kept and told is safe" until the automatic follow exists.
- **No change at all when the draw agrees with the table.** If every drawn meeting of the round is one the worked-out round names (either way round), the round is today's, slot for slot. Only when one is not does the round become the drawn meetings, in the order `leagueMeetings` already returns them (matches ordered by `round`, `league.ts:245`; `meetingsIn` keeps first-seen order). A part-drawn round off the table shows its drawn meetings and null ("not known yet") for the rest.
- `playoffChampion` then finds the final as drawn, so the champion is the winner of the final that was played (ruling 1). Semis stand, the final is between their winners, and it can be drawn (ruling 5).
- **REQUIRED new argument `drawing: number | null`** on `playoffBracket` and on `leaguePlayoffs`: the round being drawn NOW, whose own matches (and any after) are not read as its draw. `drawLeagueWeek` passes its round; every reader passes `null`. Without it the cure would break "Draw the play-offs again": the press would redraw the same clubs for ever. With it Draw behaves exactly as today (asks, then follows the table; refused while every meeting has a score).
- Seeds printed beside a club (`LeaguePlayoffs.tsx:35, 39`): the club's place in the table now, as it has always been (the seed was always read off today's table). A club outside the top two can then read "(3)". DECISION for Golf / UX Writer: keep, or print no number on a round that stands off the table.
- **One new REQUIRED fact** on `LeaguePlayoffs`: `offTheTable: boolean[]`, per round, true when it was read as drawn against the table. The Play-offs card says one line while it is true (Golf's words, first sentence only: "The season table changed after this draw. This draw stands unless the committee draws it again."; UX Writer signs). Without a line, a bracket naming a club that is not in the top two reads as the app being wrong. "By the table now, the final would be ..." waits (Golf: may wait).
- **Deliberately not done in part 1:** the sentence at the save; no. 7's refusal; the automatic follow for an unseen draw; no. 8; ruling 7's middle case (a semi's winner changes, final drawn and not played) is KEPT AS DRAWN and said on the card, one press to draw again, not followed by itself. DECISION for Golf: accept that as for ruling 2, or it joins part 3.
- **Live leagues already played:** nothing is rewritten. A league whose final was played and whose season card was corrected later shows its final and champion again from the deploy. A league never corrected reads exactly as today. The honours board's stored `championName` is not touched. Sign-ins are held, so no club is exposed today.
- Not sure of, and harmless to part 1's rows: whether old play-off weeks all carry a meeting number in `Match.round`. It matters only for an 8-club play-off read off the table (which winners meet next). A read-only count on production is owed by the main session.

**Files (part 1):** `domain/league-playoff.ts`, `services/league.ts` (`leaguePlayoffs`, `LeaguePlayoffs`), `actions/league.ts` (:932 only), the three readers' call (`LeagueSection.tsx:119`, `LeagueWeekSection.tsx:44`, `services/league-report.ts:42`), `LeaguePlayoffs.tsx` (the line). Tests: `league-playoff.test.ts`, `league-playoff-pinned.test.ts`, `league-playoff.audit.test.ts`, the rows file, a `matrix.test.ts` cell, and `a-corrected-card-asks-the-draw-again.test.ts:99` (the reason "read from the table each time" is no longer true: reword it to the guarantee, do not delete the exemption). Docs: `docs/claude/knockouts-and-leagues.md` 250-275 ("seeded from the table at every moment"), `docs/one-rule-one-place.md` (one line). Guide: I found NO league play-off step in `guide-steps.ts` by search for "play-off"; the builder searches "league" and adds two sentences where the league's draw is described. Player Help: nothing found to change.
**Against the lane:** none of the seven files the score release leaves alone (`actions/tournament.ts`, `LifecycleBar.tsx`, `entry/page.tsx`, `phase-gate.ts`, `services/tournament.ts`, `cut-ready.ts`, `stroke-agg.ts`) and none it edits. K3, K4-A, M1, K7-a: their notes name no league file; NOT checked against their diffs (the main session holds the lists; rule b).
**Tier (read from `scripts/qa/layers.mjs`, not run):** `services/league.ts` is on `ARITHMETIC` (:960), default tier core (:1194), so **core, three rounds, all countries, arithmetic group.** Moving `leaguePlayoffs` to a new file to escape that would be a saving that loses a check: refused. It decides a champion.
**Hours, part 1: 18.** Domain rule and its hand-worked unit rows 4; service, action, three callers 2; card line 2; matrix cell, pinned test, guard reason 3; docs, guide, impact and fault lists 3; one correction pass 4.

**Rows owed before the build, by the Test Engineer (figures are Golf's):**
1. Golf ex. 1: 20 / 19.5 / 8.5 / 0 to 20 / 10 / 9.5 / 8.5, final 0-10: final read, champion kept (row 2 today, goes green).
2. Drawn, not played: bracket = the drawn week; `offTheTable` true (row 3, goes green).
3. Then Draw + yes: final becomes first v the new second, 1 press and 1 yes; `offTheTable` false.
4. Golf ex. 5, six clubs 30 / 24 / 20 / 15 / 14.5 / 6, semis 6-4 and 7-3, fourth 15 to 13: semis stand, **the final draws** between first and second (today: refused).
5. Four clubs 30 / 24 / 20 / 15 to 24 / 30 / 20 / 15: semis kept as drawn.
6. Eight clubs, quarters drawn, table then reordered: the semis are drawn between winners of ADJACENT drawn quarters (slot order), worked by hand.
7. Final played, cleared, table changed: still the drawn final, to play, no champion; a kept committee override still attached.
8. The same after the season week is closed (5b's state).
9. A play-off hole recorded on a level meeting that stands off the table: it sends that club through.
10. Control: no correction, 2, 4 and 8 clubs: the bracket is byte for byte today's.
**5a and 5b stay RED until part 2** ("stoppedOrToldOfThePlayOff"): they come out of part 1's file and ride part 2, or part 1's CI is red.

**Planted faults (final head):** the drawn round ignored (rows 1, 2 red); `drawing` ignored at the draw (row 3); drawn meetings ordered by id, not by `round` (row 6); champion read from the table's final (row 1); `offTheTable` always false (row 2 and the card's component row); a part-drawn round filled from the table with a club already drawn.

### (WITHDRAWN) 3. Parts 2 and 3: the save's sentence, and no. 7's refusal. Each its own change.

Doors that move the season table, found by reading: a side's card (`saveTeamScorecard` `actions/tournament.ts:6014`, `saveTeamScorecards` :6228, the round code's `play.ts:1190`), tapped holes and results, the import (`tournament.ts:10541-10580`), `clearMatch` :5427, `clearRoundScores` :10667, `setRoundClosed` :11613 (Nassau), a withdrawal or a handicap change of a partner, `setLeagueSettings` (`actions/league.ts:549`), `markAbsentPair` :421, `withdrawPair` :279, `nominatePair` :108 (an unopposed win), `setPlayoffHoleWinner` :1081. At least 13.

**Part 2, the words (one rule, one place).** The seam exists: every door that writes a result already calls `drawAgainIfClosed` after its save (`services/knockout-result.ts:1411`, 30 call sites), and `a-corrected-card-asks-the-draw-again.test.ts` reads the doors out of the source and goes red for a new one. The league's doors are exempt there today on a reason part 1 makes false. Design: a new service function `playoffsSaid(eventId, wrote)` (REQUIRED `wrote`: the round, `"settings"` or `"field"`), returning Golf's sentence or "". It reads the state AFTER the save and nothing before: "has changed since the play-offs were drawn" is true of the state, so repeating it at a later correction is honest and costs one table read, not two. It asks first, in three small reads, whether the league has play-offs and its first play-off week is drawn; otherwise it costs a score nothing. Called after the commit, never inside it (as `drawAgainIfClosed` says of itself). A player's press is told nothing; it is written on the record for the Committee. The sweep's league exemptions become "asks `playoffsSaid`". It edits `actions/tournament.ts`, `play.ts`, `actions/league.ts`: not arithmetic by the list, core. **About 26 hours**, one round, after part 1. Rows 5a and 5b are its first rows.

**Part 3, no. 7's refusal.** It must refuse BEFORE anything is written, and only when the winner would change, so it has to know the result the save would make. `leagueMeetings` reads on the shared connection and cannot be asked inside the save. The one place that already works out, inside the write, what a card makes of its match is `ruleOnTheCard` (`services/team-card-write.ts:120`). This needs its own short design after part 1 is read: **16 to 24 hours, arithmetic, three rounds.** With part 1 live the case loses nothing (the final stands, the champion is kept, the semi shows its corrected result, the card says the draw stands), so I ask QA whether it is still SERIOUS or MODERATE by launch. Golf lists it "before launch".

### (WITHDRAWN) 4. A card with no match beside a card with its match: YES by reading, live, and it does NOT belong here

`TeamScorecard` is unique on (round, match, side, player) with `matchId` defaulting to "" (`schema.prisma:2914, 2936`). The league reads a side's cards by side only (`services/league.ts:382`) and takes the first it finds for a player with no order (`services/match-side-balls.ts:135`); the stored match reads by match (`services/match-started-from.ts:134`). Three ways to two rows, none proved through a door:
- the import, for a side not yet drawn: `matchOf(teamId)?.id ?? ""` (`actions/tournament.ts:10541-10543`), then the week is drawn (a week with no match has no meeting under way, `league-draw.ts:143-150`), then the desk saves the match's card;
- `saveTeamScorecard` posted with no match for a side that is in one: the match is optional (`:6066`) and nothing in :6060-6140 refuses it;
- a redraw that replaces a match while a card with no stroke in it (blank, or pick-ups only: `league-week.ts:48` counts strokes) stays under the old match's id.
Effect: the league table can be scored off the old card while the match shows the new one. Own finding for QA to grade, own change (the reader asks for the match's card; a week of older rows with no match needs a read-only count on production first), a row through the import first. Same file as part 1, so AFTER it, never beside it.

### (WITHDRAWN) 5. The earliest honest date for part 1

READ, OK and the rows: Tue 29 to Wed 30 Dec. Build: Wed 30 to Thu 31 Dec. Reads (code, Golf, QA) and one correction pass: Fri 1 to Sat 2 Jan. Final head and planted faults: Mon 4 Jan. It is arithmetic, so it cannot ride the shared round of Mon 4 Jan (47.2) nor K4-A's of Tue 5 Jan.
- **If QA lets it share K3's three rounds from Wed 6 Jan** (47.2 allows two arithmetic changes with no common file or area; `qa:changed` on both heads must show it): merged **Thu 7 Jan**.
- **If it goes alone as an urgent fix (rule r):** its three rounds Thu 7 to Fri 8 Jan, merged **Fri 8 Jan** if the machines are free, otherwise Mon 11 Jan beside the score release, with which it shares no file.
Part 2: final head about Wed 13 Jan, its round that week. Part 3: after its design; not before the week of 18 Jan.

### (WITHDRAWN) Decisions wanted
1. Golf: ruling 7's middle case kept as drawn and told (part 1), or followed by itself (part 3).
2. Golf / UX Writer: the seed number beside a club that stands off the table.
3. QA: part 1 shares K3's rounds or goes alone; no. 7's grade once part 1 is live; the grade of section 4.
4. Main session: read-only production counts (`Match.round` on old play-off weeks; side cards with no match in a drawn league week).

### (WITHDRAWN) ADDED by the main session, 28 Dec 23:29Z: Golf 28k amends 28j, it wins
- No. 7: a semi-final's winner changed, the final drawn and not played: the final is KEPT AS DRAWN, said at the save, until Draw the play-offs again. "The final follows" is withdrawn. A change of winner is still refused once the next match has a score.
- No. 11: the seed shown on a fixed draw is the seed as drawn; where it is not stored, no seed is printed. Never today's place.
- The Play-offs card's line gains "The committee may still draw again until the final starts." The save's sentence for no. 7 is in 28k no. 10.
- QA section 49 (28 Dec): part 1 alone, three rounds on K3's merged head, Fri 8 Jan. A drawn week without usable meeting numbers is read from the table as today, with a row. The builder traces from git history when Match.round first carried the meeting's number and names the release. After the deploy the demo club's league is read on the screen. No production count.
