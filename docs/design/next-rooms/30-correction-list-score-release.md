# January score release: the list for the ONE correction pass (build a89dbc571). Main session, 28 Dec 2026

The pass starts only when the code review is in. Each point is closed or answered in one line.
1. Design A15: the older rows' expected sentences, C5 to C14, the two spots in `cardsSentences` / `roundCloseCheck`.
2. Words: the two strings signed at the top of the words paper (a card AND a contest nobody won; a match out AND a card). The contest's fact comes after the card's after-sentence.
3. Quick check 52409027476, red 1: `src/lib/__tests__/the-cut-and-who-plays-next.test.ts:351`. Round 1 (no cut straight after it) holds two nine-hole cards of 18, so by the design its close now names them and asks. The row must read the question (exact sentence) and then answer it; the way out it tests stays. The other rows of that file close with the yes already.
4. Quick check, red 2: `transactions-stay-on-their-own-connection.test.ts:580`. A false alarm by NAME: `tournament-facts.ts:713` calls the pure `cutRoundAfter` of `domain/cut-ready.ts`; the sweep takes it for the service's own function of that name in `stroke-cut.ts:137`, which takes a client. Cure: a named entry with its reason (it reaches no database), or the import under another name; never a looser rule.
5. `EntryModes.tsx:743` hands `firstHoleOf(round.card)`, `:660` and `:692` hand `round.card.firstHole` bare: one of the two is right.
6. Real rows 52409040368: 45 of 48; the three red wait for later pieces (a pot waits x2, an unfinished match x1). The older real-row files were not run: run them all on the corrected head.
7. Rows owed: a first cut with an approved 17-hole card (named once); a cut made again; Check cards list A to Z.
