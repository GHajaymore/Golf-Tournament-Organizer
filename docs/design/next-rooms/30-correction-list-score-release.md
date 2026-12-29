# January score release: the list for the ONE correction pass (build a89dbc571). Main session, 28 Dec 2026

The pass starts only when the code review is in. Each point is closed or answered in one line.
1. Design A15: the older rows' expected sentences, C5 to C14, the two spots in `cardsSentences` / `roundCloseCheck`.
2. Words: the two strings signed at the top of the words paper (a card AND a contest nobody won; a match out AND a card). The contest's fact comes after the card's after-sentence.
3. Quick check 52409027476, red 1: `src/lib/__tests__/the-cut-and-who-plays-next.test.ts:351`. Round 1 (no cut straight after it) holds two nine-hole cards of 18, so by the design its close now names them and asks. The row must read the question (exact sentence) and then answer it; the way out it tests stays. The other rows of that file close with the yes already.
4. Quick check, red 2: `transactions-stay-on-their-own-connection.test.ts:580`. A false alarm by NAME: `tournament-facts.ts:713` calls the pure `cutRoundAfter` of `domain/cut-ready.ts`; the sweep takes it for the service's own function of that name in `stroke-cut.ts:137`, which takes a client. Cure: a named entry with its reason (it reaches no database), or the import under another name; never a looser rule.
5. `EntryModes.tsx:743` hands `firstHoleOf(round.card)`, `:660` and `:692` hand `round.card.firstHole` bare: one of the two is right.
6. Real rows 52409040368: 45 of 48; the three red wait for later pieces (a pot waits x2, an unfinished match x1). The older real-row files were not run: run them all on the corrected head.
7. Rows owed: a first cut with an approved 17-hole card (named once); a cut made again; Check cards list A to Z.

## Added 29 Dec (00:0xZ) from the code review: "GO after these cures" (cloud reviewer, not the author; no serious finding; read and run at a89dbc571)

8. M1, MODERATE, made by this build. `shortCardCost` (`domain/card-review.ts:180`), handed by `EntryModes.tsx:742`. In MODIFIED Stableford the row says a blank hole "counts 0 points"; once the round is closed it costs 3 (`blankHolePoints`, `stroke.ts:173`). Case: 18 holes, hole 7 blank, approved: the board says 18 before the close and 15 after. Cure: hand it the points table (`pointsTableOf`, `domain/points-table.ts:16`), not a yes or no; for the modified table say Golf's signed words (28n no. 5): `Hole 7 has no score, so it counts -3 points once the round is closed.` and `Holes 7 and 12 have no score, so each counts -3 points once the round is closed.` (four or more: `5 holes have no score, so each counts -3 points once the round is closed.`). The figure is read from `stroke.ts`'s worst band (`MODIFIED_STABLEFORD_WORST`), never written into the words. If the row is ever drawn for a round already closed, or a card the code calls finished while the round is open, say so to the main session: the sentence is exact only before the cost is taken. The row that shows it comes first and is red.
9. L1, LOW, same line. Skins and Nassau read "so this card has no total", where a blank is an ordinary pick-up. Cure: no cost line where the round owes one hole (`holesToComplete`) and is not Stableford.
10. L2, LOW. `RoundApproval.tsx:145`. The line is drawn under a card with no score at all: after a cut every survivor reads "18 holes have no score". Cure: the cost is said only where the card holds at least one score. A card still being played keeps the line until the UX Writer says otherwise.
11. Script weight: `card-review.ts` takes `byNameShown` from `cards-at-the-close.ts`, which brings four files to Score entry. Move `byNameShown` to a small file of its own, so all four leave, unless `domain-is-reachable` or a one-rule guard refuses it; then say so and leave it.

Point 5 is answered by the reviewer: `:660`, `:692` and `:743` print the same numbers; `firstHoleOf` is the form to keep, so the two bare ones take it.

NOT in this pass (there before this build): L3 a short Modified Stableford card is closed over unasked (Golf 28n no. 5: Close and Make results final name him, by Fri 22 Jan; it does not hold this release, because the row says the cost); L4 `stroke-cut.ts:271` one player named in two sentences; L5 Close says the round's given name, Make results final its number. They go to findings-to-place.

After the pass, still to build: pieces 6 to 8 (guide, Help, journey ceilings, browser rows, faults) and QA's 47.3 extras.

READER'S LINE: (not yet read)
