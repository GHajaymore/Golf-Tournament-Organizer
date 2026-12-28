# Impact and build notes: the January score release, pieces 1 to 5 (builder, 28 Dec 2026)

Worktree `wscorerel`, branch `claude/score-release-january`. Not pushed. **Nothing run: no test, types, lint or build.**
Light checks only (parses, unused names, const before use, final-check).

## STOP met, and what was built around it
Amendment A14 lists `the-nassau-close-sentence.test.ts:20` and `tournament-status-actions.test.ts:452` under "Read and NOT
changed (no card named)". Both DO name an unsigned card (`Ann Example’s card isn’t signed yet. Close Round 1 anyway? It can
still be signed afterwards.`; `Sam Reed’s card isn’t approved yet. Close Week 2 anyway? You can still approve it afterwards.`).
The signed C5 to C14 (cost in the sentence, "after Round 1 is closed", question last) cannot be built without changing them.
So at Close the UNSIGNED sentence, its after-sentence and the place of the question are still today's words. Everything else
is the signed text: C1 to C4 (short, at Close), F1 to F11 (final), section 3 (the row).
To finish once ruled: `cardsSentences` "close" branch (two lines) and `roundCloseCheck`'s last two returns; then the rows
A14 lists as changing (`tournament-status-actions.test.ts` :386 to :409, :477, :538; `closing-a-round-asks-first` :94, :130;
`make-results-final-names-an-unsigned-card` :197; `e2e/status-actions-refuse.spec.ts:183`; `RoundCloseAsk.tsx` comment),
plus two it does NOT list: `e2e/organizer-championship.spec.ts:106` (`approved yet. Close ${round} anyway?`) and the three
"today's words" rows of `cards-sentences.test.ts`.

## What changed, by file
- `domain/cards-at-the-close.ts` (new): `cardsAtTheClose`, `byNameShown`.
- `domain/rounds-returned.ts`: `holesWithAScore` exported.
- `domain/tournament-status.ts`: `RoundCloseFacts.short` (REQUIRED), `TournamentFacts.openCards` (REQUIRED), `CardsOfARound`,
  `cardsSentences`, `roundCloseCheck`, `completingOf`, `SetupSideFacts`, `setupFlowOf`.
- `services/tournament-facts.ts`: `roundCloseFactsFor` (six columns on the one stage read; no new query), `withLiveFacts`.
  Imports added: `cardsAtTheClose` from `../domain/cards-at-the-close`; `cutIsRecorded`, `cutRoundAfter` from `../domain/cut-ready`.
  The spot near :605 another branch edits is untouched.
- `domain/card-review.ts`: `CardVerdict.missing` (REQUIRED), `shortCardCost`, `approvedCards`, `needsAttention` by `byNameShown`.
- `components/RoundApproval.tsx`: REQUIRED `stableford` and `firstHole`; the cost line on waiting and approved rows.
- `components/EntryModes.tsx`: hands the two facts. Two imports (`week-basis`, `hole-number`): Score entry's weight to be measured.
- `domain/cards-returned.ts`: marked out with holes listed; A to Z; twin count gone.
- `domain/completed-round.ts`: note only. `docs/one-rule-one-place.md`: one line.
Not touched: actions/tournament.ts, LifecycleBar.tsx, entry/page.tsx, phase-gate.ts, services/tournament.ts, cut-ready.ts, stroke-agg.ts.

## Where the build parts from the design, and why
- `cutFollows` asks `cutIsRecorded(stages, next.id)`, not `!next.cutMadeAt`: `who-is-in-a-cut-round-is-asked-one-way.test.ts`
  refuses `.cutMadeAt` read in tournament-facts.ts, and allows `cutIsRecorded(` there. Same answer for a card cut.
- `RoundApproval` has a second REQUIRED prop, `firstHole`: `reviewCards` cannot number a back nine (the action calls it and
  is not edited), so `missing` is places on the card and the row prints them through `holeNumber`.
- `missing` uses `filledHoles`' test (`== null`), so "17 of 18" and the hole named agree. The close counts `> 0`
  (`holeReturned`). A stored 0 would be "filled" on the row and short at the close. Not seen stored; not checked.
- `approvedCards` is new (the Approved list A to Z); `reviewCards`' own order is unchanged, so the blanket approval is.
- Piece 1's commit alone is red on `domain-is-reachable` (nothing called the rule until piece 2).

## Screens and doors
Close (RoundClosedControl, RoundReadyCard, CutReadyCard, CutOutOfStepCard, DisqualifiedInDrawAdvice): new short sentence.
Home's box and Results (ReleaseResults): now hold names; staff and organizer only (A2). Score entry: the row, the count.
No door, flag or answer field added; the new question returns under `needsUnplayedConfirm` by the one branch.
read-budgets: no query added (six columns on one read; state already loaded).

## Tests that read files I changed (read, each)
a-transaction-reads-for-itself.test.ts, who-is-in-a-cut-round-is-asked-one-way.test.ts, the-actions-ask-the-machine.test.ts,
the-knockout-doors-ask-under-the-event-lock.test.ts, one-reading-of-a-cut.test.ts, tournament-status-actions.test.ts,
the-nassau-close-sentence.test.ts, hole-numbers-go-through-one-rule.test.ts, meaning-is-not-a-club-colour.test.ts,
a-failed-press-keeps-the-screen.test.ts, nav-casual-round.test.ts, round-approval-done-is-not-attention.test.tsx,
card-approval.test.ts, review-only-the-fields-cards.test.ts, cards-returned.test.ts, domain-is-reachable.test.ts.
transactions-stay-on-their-own-connection.test.ts: NOT read; `roundCloseFactsFor` gained no await.

## Older tests changed, with why
- tournament-status-actions.test.ts: its wrapper defaults `short: []` (type). the-nassau-close-sentence.test.ts: `short: []` (type).
- tournament-facts-fixtures.ts: `openCards: []` (type).
- an-approved-card-with-a-hole-missing…:205: the control's 17-hole entered card is now named for the hole (ruling 2).
- completing-asks-about-unplayed-rounds…:116: gains the card's sentence in front (A14).
- cards-returned.test.ts: marked out with 9 holes is listed (6a).
- round-approval-done-is-not-attention.test.tsx: the two new props.
- 22 rows lose "RED UNTIL CURED:"; any fault list that finds a row by its title needs the new title.

## Older tests expected red, NOT changed (piece 6)
completing-closes-the-rounds.audit.test.ts:163; a-lapsed-club-keeps-a-read-only-archive.audit.test.ts:185 (rows paper, CERTAIN).
Any older Close row with an entered card that is short now reads the short sentence: not searched beyond the files above.

## Rows still red on this head, by design
The pot (a-pot-waits…), the 24-hour clock (an-unfinished-match…): not in this release.

## More tests that read files I changed (found by final-check; each read at the lines that name the file: none pins a line I changed)
a-cleared-card-saved-at-the-desk.test.tsx, assistant-not-offered-organizer-controls.test.ts, card-distances-in-course-unit.test.tsx,
casual-round-setup-says-what-it-assumes.test.ts, casual-rounds-are-not-reviewed.test.ts, clear-scores-names-what-it-showed.test.tsx,
closing-on-score-entry.test.ts, dates-outlive-the-lock.test.ts, every-dynamic-import-says-it-needs-signal.test.ts, guide-steps.test.ts,
j27-rail-says-unrated-tees.test.ts, launch-facts-built-once.test.ts, launch-words-agree.test.ts, locked-actions-have-gated-controls.test.ts,
no-unlock-word.test.ts, one-currency.test.ts, one-definition-of-launched.test.ts, phase-gate.test.ts, score-entry-first-load.test.ts,
score-entry-header-wraps.test.ts, the-current-round-is-asked-in-one-place.test.ts, the-next-round-opens-its-own-card.test.tsx,
the-scoped-locks-return.test.ts, the-timeline-reads-the-machine.test.ts, the-tournament-is-asked-one-way.test.ts, week-field.test.ts.
Read only by the lines that name a changed file, not whole: assistant-not-offered, casual-round-setup, guide-steps, locked-actions,
phase-gate, score-entry-header-wraps, the-scoped-locks-return, week-field.
