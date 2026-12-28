# Design: a league's play-off is read as it was drawn (N1, SERIOUS, live). Principal Engineer, 28 Dec 2026

Read only. Nothing run, no test, no type check, no `qa:changed`. Code read in worktree `wplayrow` (6c683fa61 on main be168953d).
Golf: `golf-rulings-2026-12-28j.md`. QA: 47.5, 47.2. Proof relied on, not re-read by me: run 52404941823 (rows 2, 3, 5a, 5b red).

## 1. Bad news first: how it is today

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

## 2. Part 1, the smallest cure of the serious part: THE READING. No migration.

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

## 3. Parts 2 and 3: the save's sentence, and no. 7's refusal. Each its own change.

Doors that move the season table, found by reading: a side's card (`saveTeamScorecard` `actions/tournament.ts:6014`, `saveTeamScorecards` :6228, the round code's `play.ts:1190`), tapped holes and results, the import (`tournament.ts:10541-10580`), `clearMatch` :5427, `clearRoundScores` :10667, `setRoundClosed` :11613 (Nassau), a withdrawal or a handicap change of a partner, `setLeagueSettings` (`actions/league.ts:549`), `markAbsentPair` :421, `withdrawPair` :279, `nominatePair` :108 (an unopposed win), `setPlayoffHoleWinner` :1081. At least 13.

**Part 2, the words (one rule, one place).** The seam exists: every door that writes a result already calls `drawAgainIfClosed` after its save (`services/knockout-result.ts:1411`, 30 call sites), and `a-corrected-card-asks-the-draw-again.test.ts` reads the doors out of the source and goes red for a new one. The league's doors are exempt there today on a reason part 1 makes false. Design: a new service function `playoffsSaid(eventId, wrote)` (REQUIRED `wrote`: the round, `"settings"` or `"field"`), returning Golf's sentence or "". It reads the state AFTER the save and nothing before: "has changed since the play-offs were drawn" is true of the state, so repeating it at a later correction is honest and costs one table read, not two. It asks first, in three small reads, whether the league has play-offs and its first play-off week is drawn; otherwise it costs a score nothing. Called after the commit, never inside it (as `drawAgainIfClosed` says of itself). A player's press is told nothing; it is written on the record for the Committee. The sweep's league exemptions become "asks `playoffsSaid`". It edits `actions/tournament.ts`, `play.ts`, `actions/league.ts`: not arithmetic by the list, core. **About 26 hours**, one round, after part 1. Rows 5a and 5b are its first rows.

**Part 3, no. 7's refusal.** It must refuse BEFORE anything is written, and only when the winner would change, so it has to know the result the save would make. `leagueMeetings` reads on the shared connection and cannot be asked inside the save. The one place that already works out, inside the write, what a card makes of its match is `ruleOnTheCard` (`services/team-card-write.ts:120`). This needs its own short design after part 1 is read: **16 to 24 hours, arithmetic, three rounds.** With part 1 live the case loses nothing (the final stands, the champion is kept, the semi shows its corrected result, the card says the draw stands), so I ask QA whether it is still SERIOUS or MODERATE by launch. Golf lists it "before launch".

## 4. A card with no match beside a card with its match: YES by reading, live, and it does NOT belong here

`TeamScorecard` is unique on (round, match, side, player) with `matchId` defaulting to "" (`schema.prisma:2914, 2936`). The league reads a side's cards by side only (`services/league.ts:382`) and takes the first it finds for a player with no order (`services/match-side-balls.ts:135`); the stored match reads by match (`services/match-started-from.ts:134`). Three ways to two rows, none proved through a door:
- the import, for a side not yet drawn: `matchOf(teamId)?.id ?? ""` (`actions/tournament.ts:10541-10543`), then the week is drawn (a week with no match has no meeting under way, `league-draw.ts:143-150`), then the desk saves the match's card;
- `saveTeamScorecard` posted with no match for a side that is in one: the match is optional (`:6066`) and nothing in :6060-6140 refuses it;
- a redraw that replaces a match while a card with no stroke in it (blank, or pick-ups only: `league-week.ts:48` counts strokes) stays under the old match's id.
Effect: the league table can be scored off the old card while the match shows the new one. Own finding for QA to grade, own change (the reader asks for the match's card; a week of older rows with no match needs a read-only count on production first), a row through the import first. Same file as part 1, so AFTER it, never beside it.

## 5. The earliest honest date for part 1

READ, OK and the rows: Tue 29 to Wed 30 Dec. Build: Wed 30 to Thu 31 Dec. Reads (code, Golf, QA) and one correction pass: Fri 1 to Sat 2 Jan. Final head and planted faults: Mon 4 Jan. It is arithmetic, so it cannot ride the shared round of Mon 4 Jan (47.2) nor K4-A's of Tue 5 Jan.
- **If QA lets it share K3's three rounds from Wed 6 Jan** (47.2 allows two arithmetic changes with no common file or area; `qa:changed` on both heads must show it): merged **Thu 7 Jan**.
- **If it goes alone as an urgent fix (rule r):** its three rounds Thu 7 to Fri 8 Jan, merged **Fri 8 Jan** if the machines are free, otherwise Mon 11 Jan beside the score release, with which it shares no file.
Part 2: final head about Wed 13 Jan, its round that week. Part 3: after its design; not before the week of 18 Jan.

## Decisions wanted
1. Golf: ruling 7's middle case kept as drawn and told (part 1), or followed by itself (part 3).
2. Golf / UX Writer: the seed number beside a club that stands off the table.
3. QA: part 1 shares K3's rounds or goes alone; no. 7's grade once part 1 is live; the grade of section 4.
4. Main session: read-only production counts (`Match.round` on old play-off weeks; side cards with no match in a drawn league week).
