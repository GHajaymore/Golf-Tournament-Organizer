# Design, THIRD VERSION: a league's play-off is read from the draw that was stored (N1, SERIOUS, live). Principal Engineer, 29 Dec 2026
READER'S LINE: (not yet read)

Design only. Nothing run by me; the reader's runs are relied on. Answers `read-league-playoff-2-NOT-OK-2026-12-28.md` (A to D, amendments 1 to 5), Golf 28n no. 1, QA 52.1, and `order-league-design-v3-2026-12-29.md`.
Versions one and two are WITHDRAWN, whole, in `design-league-playoff-v1-v2-WITHDRAWN-2026-12-28.md`. Nothing is built from them. Their section "how it is today" stands, with `:973` for `:984`.

## 0. Bad news first
- **I cut the change in two, which the order did not ask.** Every break of the second reading (A, B case 3, D's worst case) is in "Draw the play-offs again". It can come out with no wrong champion and no wrong pairing, so it is out of part 1 and is **part 1b**, designed here in full (section 3), its own change right behind. Cost of the cut: from 1a's deploy until 1b's, a stored draw cannot be drawn again from the table by any press. Golf's default is "kept", sign-ins are held, so no club is caught. Golf no. 2's "one press to draw again" is owed before launch by 1b. If you want them as one change, section 6 has that day too.
- **Old draws are not cured at all** (QA 50.3, 52.1): an empty column reads exactly as today, N1 included.
- **Point C is not cured** (QA 52.1): its own finding, with part 3.
- A league that is mid play-off when 1a ships (semis drawn before, final after) is read as today: section 1, the chain.

## 1. Part 1a, the rule
**A play-off round is read from its stored draw. A round with no stored draw that can be used is worked out exactly as today.**

**Stored:** `Stage.leagueDraw`, nullable text, JSON `{ "size": 2|4|8, "round": 0.., "meetings": [{ "a": clubId, "b": clubId, "seedA": n, "seedB": n }] }`: every meeting of the round, in bracket order, seeds as drawn. No season marker. Read by ONE function, `readLeagueDraw(text)` in `domain/league-playoff.ts`, which checks the shape; unreadable is "none".
**Used only if all four hold:** `size` is the league's size now; `round` is this week's place among the play-off rounds now; every club in it is still a club of the league; and (**the chain**) the round before it, if there is one, is also read from its stored draw. Otherwise: as today, and nothing of it is trusted.
**Reading (`playoffBracket`, the one place):** at each round, work out the round as today from the table (round 0) or from the winners of the round before AS READ. If the round's stored draw is used, the round IS the stored meetings, with the stored seeds; `offTheTable[r]` (REQUIRED, per round) is true when they differ from the worked-out round in clubs, place or side. Results are looked up by the two clubs, as today. A later round fed by a stored round carries the stored seeds. Champion: the winner of the final as read. Seeds stay `number`; no null.
**The card:** while `offTheTable[r]`, Golf's line (28j no. 6 with 28k's sentence; the UX Writer signs). No press in 1a.

**Draw (`drawLeagueWeek`), two cases in 1a. The case is decided, and everything written, under the event lock:**
- **Season week:** as today, and the column is set to null in the same transaction (QA 52.1). Nothing else of a season week is touched.
- **Case 1, the play-off round has no stored draw that is used:** meetings M from the bracket, as today. Under the lock, K = the meetings the plan keeps (`meetingsToDraw`, `league-draw.ts:182-187`: a meeting with a score, or a pair recorded as not turning up). If every pair of K is a pair of M, the matches are written as today and M is stored. If not, the matches are written as today and the column is set to NULL. That is the old-draw case: as today, on the first press and after.
- **Case 2, a stored draw is used:** the meetings are the STORED ones, on the ordinary press and on its "already drawn" yes. Only four-balls are drawn again, by today's rules. The column is not written. If K holds a pair the stored draw lacks (it should never): refused, nothing written.
- **D, read again under the lock:** before the transaction the action notes the `leagueDraw` text of this round and of the round before it, and the case. First thing after `lockEventFirst` (`actions/league.ts:1021`) it reads both texts on `tx`. If either differs, nothing is written and the press answers: `The play-offs were drawn from another screen while this was waiting. Look at the draw again, then press.` (UX Writer signs.) M itself comes from scores read before the lock; a season card landing in that moment gives a draw one moment old, which the card then shows as off the table. That is this design's own subject, not a fault.
- Refusals made before the transaction (`refusalOf`, e.g. every meeting has a score) write nothing, the column included.

**Not in 1a:** `again` and the `drawing` argument (1b); the save's sentence (part 2); refusing a correction that changes a play-off winner (part 3, with C); the card with no match (part 4, sized in version two: 14 hours).

## 2. Migration A085 and files (1a)
`ALTER TABLE "Stage" ADD COLUMN "leagueDraw" TEXT;` only. Additive, null everywhere, no backfill. A084 is K2b's. If A085 lands first: both are additive and independent, so a fresh database is the same either way; on production A084 arrives as an earlier-named pending folder, which I BELIEVE `migrate deploy` applies (NOT checked). The main session reads `migrations-replay-in-the-order-written.test.ts` before either merges; if it refuses, the second to land takes the next number.
**Files:** `prisma/schema.prisma`, `prisma/migrations/A085_a_league_week_keeps_its_draw/`; `services/clone.ts` (`NOT_CLONED_STAGE_FIELDS` :460 gains `leagueDraw`: "a copy has drawn nothing"; `clone.test.ts` refuses an unlisted column); `domain/league-playoff.ts`; `services/league.ts` (`leaguePlayoffs` reads the play-off rounds' column; `LeaguePlayoffs.offTheTable`); `actions/league.ts` (`drawLeagueWeek`); `LeaguePlayoffs.tsx` (the line); `guide-steps.ts:736-737`; `docs/claude/knockouts-and-leagues.md`; `docs/one-rule-one-place.md`. `leaguePlayoffs` keeps its three arguments in 1a, so its callers and the four test files that call it are NOT edited. Not edited: `league-draw.ts`, `league-week.ts`, `league-draw-payload.ts`, the seven files.
**Tests:** `league-playoff.test.ts`, `league-playoff-pinned.test.ts`, `league-playoff.audit.test.ts`, `clone.test.ts`, a `matrix.test.ts` cell, `a-corrected-card-asks-the-draw-again.test.ts:99` (reason reworded, exemption kept), the rows file. The builder reads `transactions-stay-on-their-own-connection.test.ts` first (the column is read on `tx`; `leaguePlayoffs` never inside the transaction).
**Tier (read, `qa:changed` not run):** core, arithmetic (`services/league.ts`), three rounds, all countries, alone, with a migration.

## 3. Part 1b, "Draw the play-offs again" (own change; designed now so nothing is guessed later)
`again`: REQUIRED fourth value of the request, cleaned in `domain/league-draw-payload.ts:26` beside `replace`. `drawing: number | null`: REQUIRED on `playoffBracket` and `leaguePlayoffs` (three readers and four test files pass `null`); a round at or after `drawing` is not read from its store. The press sits on the card's line while `offTheTable[r]`.
**Case 3, all asked under the lock, all before the first write:**
1. The texts of this round, the round before and EVERY later play-off round are read again (D). Changed: nothing written, the sentence above.
2. M = the round worked out with `drawing` = this round. (No shortcut where M equals the stored draw: Golf's control still takes the final down when a semi-final was cleared, so steps 3 to 5 run all the same.)
3. **B, amendment 3:** a stored meeting with A SCORE (the plan's `stands`, `league-week.ts:82`, under `redrawRefusalUnderLock`) whose two clubs do not meet in M: refused, Golf's words (28k section 5 as 28n amends it: "a score").
4. **A, Golf 28n no. 1:** each later round that is drawn (a stored draw, or matches) is asked under `redrawRefusalUnderLock(tx, eventId, thatRound)`. It has a score: refused, Golf's refusal. No score: it is TAKEN DOWN in this transaction (its matches deleted, its column null), unless every club in it is the winner of a meeting of this round that is finished, has a score and still meets in M (kept as played); then it stays, and the question says so. A round after one taken down is taken down. (Golf's sentence 2 is applied to a later round as a whole; for eight clubs a semi-final pair that would have stayed is drawn again, the same, when the quarters finish. Golf to nod.)
5. Then: M stored (K is inside M by 3), unplayed four-balls drawn again, as today's transaction.
The question before the press, the "stays as drawn" sentence and both refusals are Golf's, word for word from 28n no. 1 and 28k section 5; built in ONE function `drawAgainWords` in `domain/league-playoff.ts`.
**Tried to break (by reading):** *Two presses.* Again and again: the second finds the text changed, writes nothing. Again and the ordinary yes: if the yes commits first it wrote stored meetings and no text, the again then replaces them (right); if the again commits first the yes finds the text changed, writes nothing. Two first presses (case 1): the second finds the text changed and is told, where today it is asked. *A score landing during Draw again.* In this round: the plan and step 3 are read after the rows are held (`round-cards.ts:470-485`), so it is seen or waits for the commit and finds its match gone, as today. In a later round: step 4 holds that round's rows before anything is written. In a season week: section 1, D's last sentence. NOT SURE: holding two rounds' rows in one transaction keeps the lock order written at `round-cards.ts:473-478` (each round in that order, the earlier round first; a save holds one round's rows only). The reader and the builder check that against `match-side-card.ts`. *Size 4 to 2 to 4:* row 12.

## 4. Rows, with the answers (clubs zz-1 to zz-8 by the seed they were drawn with; "column" = `leagueDraw`)
1a unless marked 1b. "As today" means: run the same presses on main, and the answer is identical.
1. **Point 1.** Four clubs, three season weeks played, then Top 2 chosen; table zz-4 20, zz-1 10, zz-3 10, zz-2 0. AS TODAY: final zz-4 v zz-1, no champion, every column null. Three clubs, zz-3 top: zz-3 v zz-1, no champion, as today. Top 2 changed to Top 4: Draw on week 3 refused in today's words. (C's own row, the top two having met in week 3, is QA's, and says "as today: a champion is named".)
2. **Point 2.** Eight clubs. Quarters drawn with zz-8 without a pair: column `{8, 0, [1v8, 4v5, 2v7, 3v6]}` with those seeds. 4v5 scored, zz-8 names its pair, Draw + yes (case 2): 1v8 drawn, column text unchanged. All played, the lower number wins each. A week-2 card corrected. Semis read zz-1 v zz-4 and zz-2 v zz-3, seeds (1)(4) and (2)(3). Draw the semis: ok, column `{8, 1, [1v4, 2v3]}`.
3. **Point 3.** Eight clubs, quarters played, a card corrected so the table's 3rd/4th and 5th/6th change places. Semis zz-1 v zz-4 and zz-2 v zz-3; `offTheTable` = [true, false, false]; the seeds printed are the drawn ones.
4. **Point 4.** Four clubs, zz-3 without a pair: column `{4, 0, [1v4, 2v3]}`. 1v4 played. A correction puts zz-2 first. zz-3 names a pair. Draw + yes: ok, 2v3 drawn, 1v4 kept, column unchanged.
5. **Point 5.** Final `{2, 0, [1v2]}`, table now has zz-3 second (`offTheTable` [true]). zz-2 withdraws its only pair and names another: Draw gives zz-1 v zz-2, no question. With two pairs a club: "This week is already drawn", yes, zz-1 v zz-2. Nothing in 1a gives 1v3. **1b:** Draw again asks, yes: zz-1 v zz-3, column `{2, 0, [1v3]}` seeds 1 and 2, `offTheTable` [false].
6. **N1 itself, Golf's figures (28j ex. 1).** 20 / 19.5 / 8.5 / 0, final zz-Ardlui v zz-Balfron stored, zz-Balfron wins 10-0. Corrected to 20 / 10 / 9.5 / 8.5: final still zz-Ardlui 0, zz-Balfron 10; champion zz-Balfron; `offTheTable` [true]. Same with the season week closed. Same on the report (`league-report.ts`).
7. **Golf 28j ex. 5.** Six clubs 30 / 24 / 20 / 15 / 14.5 / 6, semis 6-4 and 7-3, the fourth club 15 to 13: semis stand; Draw the final: ok, first v second, column `{4, 1, [...]}` (today: refused, "not known yet").
8. **Golf A.** Semis 1v4, 2v3 stored and played, final `[1v2]` stored, unplayed; semi 1v4 corrected so zz-4 won: final still zz-1 v zz-2; `offTheTable` [false, true].
9. **The reader's A, in 1a.** Semis 1v4, 2v3 played, final 1v2 stored. Both semis cleared, a week-2 card corrected, the ordinary Draw + yes on the semis (case 2): 1v4 and 2v3 again; final still 1v2; zz-1 and zz-2 can only reach it by winning. **1b:** Draw again on the semis: the question names zz-2 v zz-4 and zz-1 v zz-3 and says the final is taken down; yes: semis' column `[2v4, 1v3]`, the final's column null and its matches gone. zz-4 and zz-3 win. Draw the final: zz-4 v zz-3; champion its winner. Golf's control: only 1v4 cleared, M the same pairs: 2v3 is kept as played, the final 1v2 is taken down (zz-1 has not come through) and is drawn when 1v4 is finished.
10. **B.** (i) OLD draw (column null by fixture): 1v4 played, 2v3 drawn, table corrected so today's M is 2v4, 1v3; Draw + yes: matches 1v4 and 2v3, column NULL, bracket as today. (ii) The correction put back: semis 1v4 and 2v3, final 1v2 when played, as today. (iii) **1b:** stored `[1v4, 2v3]`, ONE hole scored on 1v4, table corrected, Draw again: refused in Golf's words, column unchanged, `offTheTable` [true, ...].
11. **D** (`lands-in-between.ts`: the second press lands BETWEEN the plan and the lock, or it proves nothing). 1a: a first Draw of the final is planned; another first Draw lands and stores; the first answers the "another screen" sentence and writes nothing: one set of matches. **1b:** again planned, the ordinary yes lands: the again still replaces. The yes planned, the again lands: the yes writes nothing; the final is the NEW one in 3 tries of 3.
12. **Size 4 to 2 to 4.** Four clubs, weeks W1, W2, SF, F. Semis `{4, 0, [1v4, 2v3]}` played (zz-1, zz-2 win), final `{4, 1, [1v2]}` unplayed. To Top 2: as today (the final is the table's top two). Draw on F + yes: column `{2, 0, [top two]}`. Draw on SF: refused as today (every meeting has a score), its column unchanged. Back to Top 4: semis read from their store; F's `{2, 0}` is not used; the final is the winners of the semis, zz-1 v zz-2, as today. Without the Draw between: both columns are used again, final zz-1 v zz-2.
13. **The real Clear, then Draw.** Final `[1v2]` played, the whole round cleared: column and matches stay, final zz-1 v zz-2 to play, no champion. Draw + yes: zz-1 v zz-2 again, column unchanged.
14. **QA's control,** 3, 4, 5, 8 and 9 clubs, each play-off size it allows, no correction, season and play-offs through the doors: bracket, champion, every Draw answer and the table identical to main; and each play-off week's column holds its round in bracket order.
15. A copied event (Copy last event): every week's column null. A season week drawn after a size change put it back in the season: its column null. The chain: semis' column null (old), final stored: read as today.
5a and 5b stay with part 2. **Planted faults (1a):** the stored draw not read; `size`, `round` or "still a club" not compared; the chain dropped; K not compared in case 1 (row 10 i); the texts not read again under the lock (row 11); the season press leaving the column; the column copied; stored seeds replaced by today's place; `offTheTable` always false. (1b): "a result" for "a score"; a later round left standing; the later round's score not asked; `again` taken for the ordinary yes.

## 5. Hours, piece by piece (the Test Engineer's rows apart)
| Piece | 1a | 1b |
|---|---|---|
| Migration, schema, clone list | 1.5 | 0 |
| `readLeagueDraw`, `playoffBracket` over stored rounds, the chain, `offTheTable`, hand-worked unit rows | 6 | 1.5 (`drawing`) |
| `leaguePlayoffs` | 2 | 1 (argument, three callers, four test files) |
| Draw: cases 1 and 2, K, the season null, the texts under the lock | 4.5 | 5.5 (case 3: steps 1 to 5, the payload) |
| The card: line / press, question, words in one function | 1.5 | 3 |
| Pinned test, matrix cell, guard reason, `clone.test.ts` | 2.5 | 1 |
| Guide, docs, impact list, fault list | 2 | 1 |
| One correction pass | 3 | 2 |
| **Total** | **23** | **15** |
Part 2 (the save's sentence): 28. Part 3 with C: 16 to 24 after its own design. Part 4: 14.

## 6. The earliest honest day for a final head (one builder, one pass, the reads beside each other)
| | Starts Thu 31 Dec | Starts Mon 4 Jan |
|---|---|---|
| 1a alone (23 h) | **Tue 5 Jan** | **Fri 8 Jan**, no spare day |
| 1a and 1b as one change (38 h) | Thu 7 Jan | Mon 11 Jan: misses QA's Fri 8 Jan, so Mon 18 Jan's rounds |
| 1b behind 1a | final head Tue 12 Jan, its three rounds the week of 18 Jan | Fri 15 Jan, the same week |
QA's days for Tue 12 Jan (52.1) hold for 1a from either start, if this page is read OK by Wed 30 Dec and the rows are in by Thu 31 Dec. A third NOT OK: QA's own cut is this 1a.

## 7. Decisions wanted
1. Coordinator and QA: the cut into 1a and 1b (my choice), or one change started Thu 31 Dec.
2. Golf: 1a ships with no press to draw a stored draw again, for about a week (kept and told); and section 3 step 4's whole-round reading of sentence 2.
3. Main session: the A084 / A085 order.
4. UX Writer: the "another screen" sentence.
