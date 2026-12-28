# Design: the January score release (merge Mon 11 Jan, live by Fri 15 Jan)
READ, OK, 28 Dec 2026, Principal Engineer (an AI role; not the author). OK only WITH the amendments A1 to A15 at the end (A13 and A14 added after the words were signed; A15 after the first build, a89dbc571, and it corrects A14), each marked "AMENDED 28 Dec by the reader"; where one disagrees with the text above it, the amendment is what is built. Nothing run, no screen seen; code read in worktree wjanrows at 9d2f703df.

Principal Engineer (an AI role), 28 Dec 2026. Read: main be168953d, K3 e7482f487, wframe d50b538ab, whome b043bc462, sheet-state da430b30a. **Nothing run, no screen seen.**

## Bad news first
1. **Ruling 28h 6(b) cannot be built as ruled.** After a cut the round's field IS whoever holds a card (`cutFieldOf`, cut-field.ts:55; Home counts the same, services/tournament.ts:2347), and a cut made again keeps a started card on purpose (stroke-cut.ts:436-445). The "13th with 3 holes" is in the field by every rule the app has: 13 of 13, and named.
2. **Make results final will ask in tests that never met a question.** 42 browser files and 32 real-row files make results final; how many meet it is not known without a run.
3. **Not by 8 Jan with one builder:** the pot inside the 15 minutes, the 24-hour confirmation, change A2. Each is arithmetic, three rounds; Fri 22 Jan needs a second builder from Mon 4 Jan.

## IN (one cause: the close does not say which cards it closes over)
1. Make results final names unsigned cards (27c 2; 28h 3, 4, 5).
2. A card with a hole missing: the row says the cost; Close and Make results final name him, stroke play only (28h 1, 2; F6).
3. Who is named and counted: marked out with holes (28h 6a); names A to Z (28h 5).
4. Tests only: the countback rows (27c 1); browser rows 2 and 5 of the journey 2 paper.

## NOT IN
| What | Why | Date |
|---|---|---|
| Pot waits out the 15 minutes (27c 3, 28h 7), MODERATE | money-layout.ts, three rounds, needs the club's clock handed in (my design, 5 Jan). K3 leaves that file alone | Fri 22 Jan |
| Clock confirms an unfinished match (631), with 632, 639 | `effectiveScoreStatus`, services/tournament.ts:176, 14 callers, arithmetic | Fri 22 Jan |
| A2 (638), with 791 and the pair's L1 | match-from-cards.ts, which K3 edits; after K3 merges | Fri 22 Jan |
| `clearRoundScores`, `updateSignup` (642, 643, 665, 736) | **K3 cures both:** actions/tournament.ts at e7482f487 :10874-10883 (`takeBackAwards`) and :1459-1500 (`scoredAwardsStand`) | K3 |
| Two headings for one hole (765), MODERATE | `importScores` is K3's (12 hunks). A refusal, real row first | Fri 22 Jan |
| "The club's is shown" (27c 13), Certify names the hole (27c 17), 516, 521 | phone script, My card's 212,636 limit: one phone-words change | Fri 22 Jan |
| F9; F10 with F7; F5 | K8 C2 rebuilds the five callers; own changes, as QA placed | 29 Jan; 22 Jan |
| 28h 6(b), LOW | bad news 1 | Golf 8 Jan, then K8 C2 |
| Casual round with no points (657), letter-alone line (700), row 49 | no red row yet; nothing to design | if red by 8 Jan: 22 Jan |
| Line 732 words. Lines 39, 79 to 81, 130, 493, 494: not read | UX Writer; not this release | 22 Jan; their own |
| `card.certify` line (520 no. 2) | already on main (scorecard-write.ts:945), by reading; a row a door owed | Test Engineer, 15 Jan |

## The one rule
New, pure, `src/lib/domain/cards-at-the-close.ts`.
```ts
export function cardsAtTheClose(a: {
  field: ReadonlyArray<{ id: string; name: string }>; // the round's field, as cardsReturned is handed it
  cards: ReadonlyArray<{ playerId: string; status: string; strokes: string }>;
  round: { type: string; format: string; holes: number | null; scoringBasis: string };
  staffApproves: boolean;
  signs: boolean; // reviewsScores(shape): a casual round gives two empty lists
}): { short: string[]; unsigned: string[] } // names A to Z; nobody in both; a disputed card in neither
```
- `short`: a card with a stroke that did not return the round: `returnedRound(holes, holesToComplete(round), { stableford: isStablefordRound(...) })`, as rounds-returned.ts:52. Stableford and every round but individual stroke play come out empty by that rule alone. **AMENDED 28 Dec by the reader: the signature gains REQUIRED `cutFollows`, see A1.**
- `unsigned`: `cardsNotFinal(...).pending` (cut-ready.ts:622) less anybody in `short`: named once.
- Holes: export `holesWithAScore` (rounds-returned.ts:58); cards-returned.ts drops its twin. Order: one `byNameShown`.

Words, beside `roundCloseCheck`: `cardsSentences(rounds: readonly { label: string; short: readonly string[]; unsigned: readonly string[]; staffApproves: boolean }[], act: "close" | "final"): string`. Every ruled sentence (one, two or three, more, two rounds) lives there only.

**Callers.**
- `roundCloseFactsFor` (tournament-facts.ts:664): `RoundCloseFacts` gains REQUIRED `short`; `unsigned` comes from the same call; the stage select gains three columns. Order of parts: matches, nines, (K8's no card), short, unsigned, the question, contests. **AMENDED 28 Dec by the reader: six more columns, not three, see A1.**
- `withLiveFacts` (:804): `TournamentFacts` gains REQUIRED `openCards`, one entry for each OPEN playing round with a result, filled only where `live && opts.review && state`. `completingOf` (tournament-status.ts:1255) adds `cardsSentences(f.openCards, "final")` after the golf question. `SetupSideFacts` omits it; line 1839 hands `[]`. **AMENDED 28 Dec by the reader: A3, A4, A8.**
- `cardsReturned` (cards-returned.ts:55), same arguments: marked out with NO hole is left out; marked out with holes is listed and counted, as Home already counts (tournament.ts:2346).
- Approval row: `shortCardCost(missing: number[], stableford: boolean): string` in card-review.ts, drawn by RoundApproval.tsx:131 under the name, on an approved row too. **AMENDED 28 Dec by the reader: this also edits EntryModes.tsx, see A2.**

**Not edited, on purpose:** actions/tournament.ts (`setRoundClosed` :11673 and completing :8338 pass on what the check asks; `approveScorecard` :11104 takes the card, ruling 1), LifecycleBar.tsx, entry/page.tsx, phase-gate.ts, services/tournament.ts, cut-ready.ts, stroke-agg.ts.

**Screens.** Close: RoundClosedControl, RoundReadyCard, CutReadyCard, CutOutOfStepCard, DisqualifiedInDrawAdvice. Final: Home's box. Row: Score entry, Review. Count: CardsReturnedPanel. **AMENDED 28 Dec by the reader: and Results (ReleaseResults), see A2.**

**Read more.** No query anywhere. Final and Home: the names come from the state already read (`scoreRows.cards`, `confirmed`, `cutField`) and ride in Home's payload, staff only.

**Lock and two desks.** Close: in `setRoundClosed`'s transaction after `lockEventFirst`, facts on `tx`, as today; a bare `true` still closes over whatever is asked then (F9). Final: no lock (F10), but the yes carries the sentence (`agreedTo !== request.asks`): a card signed while she reads makes another sentence, asked again. **AMENDED 28 Dec by the reader: ruled in A5 and A6.**

**Rows that change their answer.** Close's names, card order to A to Z (28h 5). `cardsReturned`: marked out with holes listed (28h 6a). Any test making results final over an open round with an entered card is asked (27c 2, 28h 4). The rows file: seven reds go green, "PINS TODAY" stays (28h 1).

**Rows still missing** (Test Engineer, before the build): two and four short cards; short and unsigned, named once; Stableford not asked; a nine-hole round; two open rounds; staff approve with one of two certified (refused); made-first order; 6a's three; Home's count equal to Score entry's; a card signed between question and yes; a season's stroke week.

## Pieces, each its own commit
| # | Piece | h |
|---|---|---|
| 1 | `cards-at-the-close.ts`, its test worked from Rule 3.3c by counting holes, inventory line | 3 |
| 2 | `RoundCloseFacts.short`, `roundCloseFactsFor`, `cardsSentences` for Close, fixtures | 4 |
| 3 | `openCards`, `withLiveFacts`, `completingOf`, the final sentences | 5 |
| 4 | `shortCardCost` and the approval row | 2 |
| 5 | `cardsReturned`: marked out with holes, A to Z | 2 |
| 6 | Older tests now asked, journey ceilings, guide (guide-steps 808, 812; redesign), Help, ledger, impact and fault lists | 6 |
| 7 | Browser rows 2 and 5 | 3 |
| 8 | One correction pass | 4 |

**29 hours.** By Fri 8 Jan only if the build starts by Wed 30 Dec and the words are signed by Thu 31 Dec.

**Tier** (read from `scripts/qa/layers.mjs`; `qa:changed` not run): function, one shared round, console crawl, arithmetic none, while the seven files above stay untouched. One edit to services/tournament.ts makes it three rounds, alone.

## Clashes by file
- **K3:** none in code. Shared with all four: guide-steps.ts, player-help.ts, the guide ledger, journey-budgets.ts, one-rule-one-place.md. **AMENDED 28 Dec by the reader: sheet-state also edits tournament-facts.ts, see A10.**
- **K7-a:** rewrites LifecycleBar.tsx (125 in, 166 out), touches phase-gate.ts and entry/page.tsx: this release edits none of them. Its "Complete anyway" will sit under "Make results final anyway?".
- **K8 C2:** `RoundCloseFacts`, `roundCloseCheck`, `roundCloseFactsFor`, cards-returned.ts. K8 builds on this: `noCard` beside `short`.

## Questions
1. **Golf:** 6(b): how did the 13th come to hold a card?
2. **Golf, UX Writer:** where a cut follows, the cut's own question already names a short card in other words (`shortCardsAsk`, cut-ready.ts:358). I keep it and leave him out of `short` there (a REQUIRED `cutFollows`), so he is named once. Or do ruling 2's words "Closed, they miss the cut." replace it?
3. **UX Writer:** how the cards' sentences join the "no scores" question in one box with one "anyway?".
4. **QA:** three arithmetic changes and F10 all due 22 Jan: their order; and may piece 3 have one real-rows run before its pull request, to count the older tests now asked?

## ADDED by the main session, 28 Dec 22:47Z: the questions are answered (`golf-rulings-2026-12-28i.md`, part A)
1. 28h 6(b) is withdrawn. Whoever holds a card after the cut is in the round, counted and named ("12 of 13 cards returned"). Missed the cut with no card: never named. So nothing is left out of piece 5.
2. A cut that follows keeps its own sentence; he is left out of `short` there (`cutFollows`). "Closed, they miss the cut." stays only for a player with no card (K8).
3. One box: facts first, then one sentence of what the press does, then ONE question. The whole text is in part A no. 3; its first sentence is a stand-in: use the app's own "no scores" sentence, less its question.
4. Piece 3's real-rows run before the pull request: yes, it is our ordinary step.
The UX Writer still signs the words by Thu 31 Dec. The missing rows are being written by the Test Engineer (`brief-score-release-rows-2-2026-12-28.md`).

## AMENDED 28 Dec by the reader (Principal Engineer, an AI role, not the author)
Read at 9d2f703df (main be168953d plus the rows). Nothing run. Each point below was checked at the line named.

**A1. AMENDED 28 Dec by the reader: `cutFollows`, REQUIRED, and what it means.**
```ts
export function cardsAtTheClose(a: {
  field: ReadonlyArray<{ id: string; name: string }>;
  cards: ReadonlyArray<{ playerId: string; status: string; strokes: string }>;
  round: { type: string; format: string; holes: number | null; scoringBasis: string };
  staffApproves: boolean;
  signs: boolean;
  /** This close makes the FIRST cut out of this round, so the cut's own sentence (`shortCardsAsk`) names a short card. Then `short` is []. */
  cutFollows: boolean;
}): { short: string[]; unsigned: string[] }
```
- It is NOT "the next round has a cut". `strokeCutJudged` says nothing once the cut has been made before (stroke-cut.ts:265, `if (pair.next.cutMadeAt) return { ...none, made }`). Built as "has a cut", a round opened to correct a card and closed again would name a short card NOWHERE. So: `cutFollows` is true only where the round after (playing rounds, in order) is cut into, both are individual stroke rounds, and `cutMadeAt` is null. A cut made again: false, and the new sentence names him.
- Close (`roundCloseFactsFor`): from the stages it already reads, with the domain's `cutRoundAfter(playingRounds, stageId)` (cut-ready.ts:583) and `!next.cutMadeAt`. Hand it PLAYING rounds only, as the service's twin does (stroke-cut.ts:143). The select at tournament-facts.ts:667 has id, type, position, description, teeSheet today: it gains `format`, `holes`, `scoringBasis`, `cutEnabled`, `cutMadeAt`, `closedAt`. Six columns, same one read, no new query. `setRoundClosed` is not asked and not edited.
- Make results final (`withLiveFacts`): the literal `false`, with the reason beside it: completing makes no cut (phase-gate.ts:432), and a cut waiting to be made again is refused before anything is asked (`reopenedCutRefusal`).
- `cardsReturned`: does not call `cardsAtTheClose`; it keeps its three arguments.
- With `cutFollows` true, `unsigned` still comes out as ruled; at a cut round it is always empty in practice, because the cut refuses first (stroke-cut.ts:211).
- Rows owed before the build (Test Engineer; none is written for a cut round): first cut, an approved 17-hole card: his name once in the whole question (28i A2's row). Cut made again after a correction, the same card: named by the new sentence, once. Not covered and said: where `strokeCutRead` gives nothing (stroke-cut.ts:322) the cut says nothing and neither does `short`.

**A2. AMENDED 28 Dec by the reader: two files the design does not name.**
- The approval row is fed by `EntryModes.tsx:736` (`cardsForReview(...)`), not by the page. `CardForReview` (card-review.ts:24) has no Stableford fact and `CardVerdict` has only `filled` and `holes`, not WHICH hole. So piece 4 edits card-review.ts (`CardVerdict` gains REQUIRED `missing: number[]`), RoundApproval.tsx (one REQUIRED prop `stableford`) and EntryModes.tsx (hands `isStablefordRound(round.scoringBasis, round.format)`, never a comparison of its own: audit-guards refuses that). entry/page.tsx stays untouched. "Hole 7" is the hole as the card on that screen heads it; the builder reads how EntryModes numbers a round that starts at the 10th before writing `missing`.
- Results shows the question too: `releaseView` hands `next.asks` to `ReleaseResults.tsx:19` ("It asks first: ..."), Organizer only. No code changes there, but it is a screen in the impact list and it will now hold names.
- Who is sent the names, checked: `nextAction.asks` reaches a browser only through `LifecycleBar` (dashboard/page.tsx:1060, staff) and `ReleaseResults` (Organizer). The layout sends five words (`barStatusOf`). `openCards` itself never leaves the server. Security reads this line.
- 28h no. 5's second sentence (the Check cards list A to Z inside each group) is in no piece. It goes in piece 4 (`reviewCards`), and its row is owed.

**A3. AMENDED 28 Dec by the reader: how the sentences join, so no older question changes by a letter.**
- `cardsSentences(rounds, act)` returns `{ facts: string; tail: string }`, both "" when every list is empty. `facts` are the short and unsigned sentences; `tail` is what the press does and the ONE question.
- `completingOf` (tournament-status.ts:1256) places `facts` after the golf sentence and `tail` last, before "You can still name a winner afterwards." With no card to name, the question is today's string exactly. That is what keeps QA 47.3 (2) true and the 28 older files unasked.
- Facts for the UX Writer, found in the code: (i) the "no scores" sentence is phase-gate.ts:421, `Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.` It has NO question of its own and already says what the press does, with the word "Completing". Kept word for word, so phase-gate.ts is not edited. (ii) The box's own title is `Complete "name"?` and its button "Complete anyway" (LifecycleBar.tsx:539, :563), so on screen there are two question marks. The row "exactly one question mark" is asked of the door's string, never of the box. (iii) Where the sentence about scores that cannot be worked out sits (before or after the cards) is not ruled; I put it before the tail.
- `roundCloseCheck` keeps its own order and its own "Close Round 1 anyway?"; `short` comes before `unsigned`, both before the question.

**A4. AMENDED 28 Dec by the reader: the Test Engineer's question 7. RULED: yes, with no edit to the door.**
Whatever `completingOf` returns as `ask` becomes `status.asks.complete` (tournament-status.ts:1579), then `request.asks` (:1627), and the door has ONE branch for it: actions/tournament.ts:8335, `needsUnplayedConfirm: true, error: request.asks`. `completeAnyway` (complete-anyway.ts:17) and the box (LifecycleBar.tsx:201) read that flag. So the new question comes back under `needsUnplayedConfirm` by itself. The builder adds NO second flag and no second field on the answer; a new flag would be the fault. The planted fault of QA 47.3 (4) is "`completingOf` drops `facts` and `tail`".

**A5. AMENDED 28 Dec by the reader: a card signed between question and yes at Close. RULED: not made worse; no cure in this release.**
Today a bare `true` closes over whatever is there. After this release it still does. What is new is only what a FRESH press is asked. The worst case is a card that becomes short while she reads: her yes closes over it unsaid, which is exactly what every close does today, asked or not. Nothing she was told becomes untrue, because the sentence says what closing does to the cards it names. F9's cure (the yes carries the words, as at Make results final) needs `setRoundClosed` and the five callers, and stays with K8 C2.

**A6. AMENDED 28 Dec by the reader: the seven files. RULED: they stay untouched, on three conditions.**
(i) `cutFollows` is worked out in tournament-facts.ts (A1), never handed down from `strokeCutJudged`; (ii) the row's fact comes through EntryModes.tsx (A2); (iii) the "no scores" words are used as they stand (A3). Read against `ARITHMETIC` in scripts/qa/layers.mjs (:898 on): none of the files this release edits is on it (tournament-status.ts, tournament-facts.ts, cards-returned.ts, rounds-returned.ts, card-review.ts, completed-round.ts, the new file, the three components). stroke-agg.ts and services/tournament.ts ARE on it and are only imported. So one round stands. `qa:changed` was not run; the builder quotes it.

**A7. AMENDED 28 Dec by the reader: no figure, place or prize changes. Checked.**
`returnedRound`, `holesToComplete`, `cardsNotFinal` and `isStablefordRound` are called, not changed. `holesWithAScore` and the twin it replaces count the same thing (a number above 0). `cardsReturned` is read by Score entry's panel alone (entry/page.tsx:421); the money reads `isReturnedStatus`, which is not touched. What does change, all ruled: Score entry's "11 of 11" becomes "11 of 12" for a player marked out with holes; two lists go A to Z; a press is added where a question is new (journey ceilings, QA 47.3 (3)).

**A8. AMENDED 28 Dec by the reader: the facts each caller has, checked at the line.**
- Close: `field` is every confirmed player (tournament-facts.ts:672), cards carry `playerId`, `status`, `strokes` (:673). There.
- Final: `state.confirmed` (services/tournament.ts:621), `state.scoreRows.cards` (:632, the STORED rows, :4157, the right ones: `scorecards` has statuses rewritten), `state.stages` whole rows, `state.event` for `allowsAutoConfirm`. There. `scoreRows` is optional in the type: read it as `state.scoreRows?.cards ?? []`, as entry/page.tsx:276 does.
- `cutField` is NOT needed by the rule: after a cut the round's cards ARE its field (cut-field.ts:55), and a withdrawn player's card must stay out, so the field is `state.confirmed` at both doors. Only Score entry's count uses the cut field, and it already does (entry/page.tsx:422).
- `openCards` is filled only under `review: true` with a state. The three other callers hand `[]` and ask nothing of it: the step alone (tournament-facts.ts:177), under a lock (:192), set-up (tournament-status.ts:1839).
- A round the committee already closed is not in `openCards`: its question was answered at its close.

**A9. AMENDED 28 Dec by the reader: the club's week, walked by reading.**
| Case | Close | Make results final |
|---|---|---|
| 40-man medal, one short, two unsigned | short [1], unsigned [2]; short and unsigned at once is named once, as short | the same, one yes |
| Two rounds with a cut, closing Round 1 for the first time | short left out, named by the cut; an unsigned card is refused by the cut | no cut is made: short named by the new sentence |
| Round 1 opened again after its cut | short named by the new sentence (A1) | refused (`reopenedCutRefusal`) |
| Round 2 after the cut, a 13th holds a card | named and counted, 12 of 13 | the same |
| Stableford, a hole missing | not asked for it; unsigned still asked | the same |
| Nine holes | 8 of 9 named, 9 of 9 not (`holesToComplete`) | the same |
| Casual round | nothing (`signs` false) | never completed |
| A round nobody scored | "Nobody has played a hole", as today | "has no scores", as today; not in `openCards` |
| Marked out with holes | named: as short where he has fewer than the round's holes (today he is named as unsigned) | the same |
| Disputed | refused, as today | refused, as today |
| Certified, staff approve | asked, "approved" | refused before anything is asked |
| Certified, players sign | final, not named | not named |
| Pairs, sides, matches | never short: `holesToComplete` is 1 for them | the same |
Not walked: a round whose board is Stableford while the cut ranks by strokes (the cut reads `strokeRankingBasis`, this rule reads the round); a season's table after a short stroke week (28h "Not checked").

**A10. AMENDED 28 Dec by the reader: a clash not listed.** sheet-state (da430b30a) edits tournament-facts.ts: one import and one line of `readCore` near :605. Two lines, away from both functions this release edits, but the same file: whichever merges second joins main first. K3, wframe and whome touch none of the files in A2 or A6 (read by `git diff --name-only` from each merge base).

**A11. AMENDED 28 Dec by the reader: small things for the builder.**
- `byNameShown` does not exist yet. One function, in cards-at-the-close.ts, a fixed locale so the server and a test agree; `cardsReturned` and `reviewCards` import it. Search for an existing name comparer first and use it if there is one.
- completed-round.ts's note "Asked only of a round the committee has CLOSED" stops being true: correct the note, not the function.
- `RoundCloseFacts.unsigned`'s note says "in card order": now A to Z.
- No import of a browser-only file into tournament-facts.ts; say every import added to `src/lib/services` in the hand-back.

**A12. AMENDED 28 Dec by the reader: what I did not check.** Nothing was run. Not read: the 10 browser files the rows paper lists as "NOT READ to the press"; K7-a's and K8's branches themselves; how EntryModes numbers the holes of a back nine; the journey ceilings. The words are the UX Writer's; A3 (i) to (iii) are for that read.

**A13. AMENDED 28 Dec by the reader (second visit, after the UX Writer signed `words-score-release-2026-12-28.md`): cards named AND a golf sentence. RULED: yes to the main session's proposal, with one exact condition.**
- Order in `completingOf`: matches, nines, nines not given, the cards' `facts`, the golf sentence (`golf.ask`, word for word from phase-gate.ts:421 or the cup's or the knockout's), scores that cannot be worked out, the cards' `tail`, the contests. phase-gate.ts is not edited.
- **The `tail` (F10 or F11) is said only when `golf` gave no sentence.** One condition on a value already in hand: no reading of the string, no second copy of "which rounds have no scores". F12 and F14 are NOT built; F13 is not built (A14).
- Read for truth. One round with cards, Round 2 unplayed: `...card for Round 1 ... will count as they stand. Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.` "it" is Round 2, which is right. Two rounds with cards and a third unplayed: each card sentence names its own round, then the same sentence: true. Two unplayed: "Rounds 2 and 3 have no scores ... close them": true. What it says less than the signed box B: that Round 1 is closed too. Nothing in it is untrue, and each card sentence carries its own cost.
- Against the rows: `make-results-final-names-an-unsigned-card.audit.test.ts:179` wants "Round 2 has no scores." and :180 each name once: held. No row counts question marks or pins the order of the two parts.
- This is not box B as signed (F14 first, F12's one act). The UX Writer signs the new order, or keeps F12 for the day phase-gate.ts may be edited (K7-a's change, with "Completing").

**A14. AMENDED 28 Dec by the reader (second visit): the string from the door at Make results final holds no question mark. RULED: yes.**
- `cardsSentences(rounds, "final").tail` is F10 or F11, a statement. At "close" the tail is the after-sentence (C10 to C13) and `roundCloseCheck` ends with C14, its question LAST: that is the UX Writer's new order for Close.
- Every place the final string is shown, read: (i) `LifecycleBar.tsx:539`, the box on Home, headed `Complete "name"?`, buttons Keep playing and Complete anyway (:545, :563); (ii) the same file in worktree wframe at d50b538ab, the same lines, the same words, and it is the only caller of `setEventStatus` there; (iii) `ReleaseResults.tsx:21`, under the label "It asks first:", beside the button. Each has a heading or a label that asks, and every sentence shown there today is already a statement. No place shows it bare. So one wording serves all.
- A3 (ii) is settled by this: there is one question mark on screen, the heading's. The new heading and buttons are K7-a's.
- **Rows and tests that pin a sentence which changes** (the builder changes these in the same commit as the words; QA 47.3 (2) is about figures, and these are words):
  - Close, question now last, "after Round N is closed": `src/lib/domain/__tests__/tournament-status-actions.test.ts:386, 389, 392, 396, 403, 406, 409, 477, 538`; `src/lib/__tests__/closing-a-round-asks-first.audit.test.ts:94, 130`; `src/lib/__tests__/make-results-final-names-an-unsigned-card.audit.test.ts:197`; `src/lib/__tests__/an-approved-card-with-a-hole-missing-is-still-named.audit.test.ts:205`; `e2e/status-actions-refuse.spec.ts:183`; the comment in `src/components/RoundCloseAsk.tsx:9-11`.
  - Read and NOT changed (no card named, so word for word as today): `the-nassau-close-sentence.test.ts:20`, `tournament-status-actions.test.ts:452, 480, 523, 526, 534`, `an-unwon-contest-settles-at-the-close.audit.test.ts:159`, `an-unfinished-nassau-nine-is-asked-about.audit.test.ts:164`. If one of these goes red the builder has moved a sentence he should not have.
  - Final: `make-results-final-names-an-unsigned-card.audit.test.ts:18` (comment) and :141 (the row's title) say "Make results final anyway?": correct both; no assertion holds it. `completing-asks-about-unplayed-rounds.audit.test.ts:116` holds the whole question and gains the cards' facts in front (already on the rows paper's list).
- Not checked: K7-a's own branch beyond wframe; whether `tournament-status-actions.test.ts:538` (unsigned with a contest) keeps "You can still name a winner afterwards." after the question, as the words paper says it does.

**A15. AMENDED 28 Dec by the reader (third visit, after the first build a89dbc571 in wscorerel; only the lines below were read, not the build): C5 to C14 stand. A14's "NOT changed" list was wrong in two rows, and that is my error.**
What failed: A14 listed `the-nassau-close-sentence.test.ts:20` and `tournament-status-actions.test.ts:452` as naming no card. Cause: I sorted them from a search result cut at 175 characters, and both name the card past that point. What would have caught it: reading each listed row whole before putting it on a list that says "must not change". The builder was right to stop.
- **RULED: the rows' expected answers change; the signed words do not give way.** These are sentences only: no figure, place or prize is in any of them, so QA 47.3 (2) is not touched. The nine's sentences in front stay letter for letter.
- `the-nassau-close-sentence.test.ts:20` ends: `... give the other side the holes left first. Ann Example's card isn't signed yet and will count as it stands. It can still be signed after Round 1 is closed. Close Round 1 anyway?` (C5, C10, C14).
- `tournament-status-actions.test.ts:452` ends: `... first. Sam Reed's card isn't approved yet and will count as it stands. You can still approve it after Week 2 is closed. Close Week 2 anyway?` (C9, C12, C14).
- `cards-sentences.test.ts:74-78` becomes box A of the words paper, whole: C1, C6, C11, C14. `:80-85` holds `aren't approved yet and will count as they stand.` and `You can still approve them after Round 1 is closed.`, and still no "signed". The third "today's words" row, wherever it sits in that file, changes the same way by C5 to C13; the note at `:15` goes.
- `e2e/organizer-championship.spec.ts:106` asks one piece `approved yet. Close ${round} anyway?`, which no longer runs together. Two checks on the same group: it holds `approved yet and will count as`, and it holds `Close ${round} anyway?`.
- With A14's list these are all the pinned old sentences in the build (searched again in wscorerel, lines read whole this time): `tournament-status-actions.test.ts:386, 389, 392, 396, 403, 406, 409, 452, 477, 538`; `the-nassau-close-sentence.test.ts:20`; `cards-sentences.test.ts:76, 80-85`; `closing-a-round-asks-first.audit.test.ts:94, 130`; `make-results-final-names-an-unsigned-card.audit.test.ts:198`; `an-approved-card-with-a-hole-missing-is-still-named.audit.test.ts:205`; `e2e/status-actions-refuse.spec.ts:183`; `e2e/organizer-championship.spec.ts:106`; the comment in `RoundCloseAsk.tsx:9-11`; guide-steps.ts:808 by the words paper's section 4. Still NOT changed: `:431`, `:480`, `:523`, `:526`, `:534`, `a-round-nobody-has-played-is-asked-before-it-closes.audit.test.ts:36`, `an-unwon-contest-settles-at-the-close.audit.test.ts:159`.
- A card named WITH a contest nobody won (`:477`, `:538`, `an-unfinished-nassau-nine-is-asked-about.audit.test.ts:164` if it names a card): by the words paper's order the contest's sentence comes before the after-sentence and the question, and `You can still name a winner afterwards.` comes last. Today that last sentence is not said at all when a card is named. It is a sentence added, so the UX Writer confirms it before the builder writes those three rows; until then they keep their contest part as it is and change only the card's part.
- **`cutFollows` by `cutIsRecorded` and not `.cutMadeAt`: RIGHT.** Where `cutRoundAfter` gives a round (two neighbouring individual stroke rounds, cut on), `cutFeederOf` gives the same feeder as a card cut (cut-ready.ts:527), so `cutIsRecorded` is exactly "`cutMadeAt` is set" there, and it is the domain's own reader, which is what the guard wants. Read at tournament-facts.ts:713-715. The row "cut made again, short card named once" proves it; it is still owed.
- **`firstHole`, a second REQUIRED prop on RoundApproval: RIGHT.** It is what A2 asked the builder to find out. `holeNumber` and `firstHoleOf` are imported from hole-number.ts (on the arithmetic list) and not edited, so the tier stands. For the code review: `EntryModes.tsx:743` hands `firstHoleOf(round.card)`, while `:660` and `:692` hand `round.card.firstHole` bare; whether the three agree on a back nine is read then.
- This is the builder's one correction pass (rule u): these rows go in it with whatever the code review and QA find.
- Two checks made after writing the lines above: `cards-sentences.test.ts` holds TWO rows marked "today's words" (`:74` and `:80`), not three; if the builder counts a third, he names it in the hand-back. `an-unfinished-nassau-nine-is-asked-about.audit.test.ts:164` names no card (read whole) and does NOT change; the contest point above is `tournament-status-actions.test.ts:477` and `:538` only.
