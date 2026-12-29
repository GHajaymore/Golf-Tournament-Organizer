# Score release after the correction pass: QA 47.3's list by file, and what is left for the cloud (builder, 29 Dec 2026)

Worktree wscorerel, branch claude/score-release-january. **Nothing run on this PC: no test, type check, lint or build.**
Everything below is by reading, except the light checks (parses, unused names, const before use, lost imports) and
`breaks.mjs --check`. The older real-row files have not been run on any head since piece 3; only a run says the rest.

## 1. QA 47.3 (1): every older test that now meets a question, and how it answers

"Answers as the person would" = the row holds the question's exact words, then presses yes.
`completeAnyway` (`src/lib/__tests__/complete-anyway.ts`) presses, and where the door asks it presses again WITH THE
WORDS IT WAS GIVEN; the door takes no other yes (a bare `true` is told to reload). It does not compare the words to an
expectation. No fixture or flag anywhere makes a question not appear.

### Close (setRoundClosed)
| File:line | Meets it | How it answers |
|---|---|---|
| `the-cut-and-who-plays-next.test.ts:351` | YES (red on quick check 52409027476) | now reads the exact question (`zz c’s and zz d’s cards have holes with no score, so those players will have no place in Round 1. Close Round 1 anyway?`), then `setRoundClosed("r1", true, true)` |
| the same file, its other rows | yes | already close through its `close()` helper, which sends the yes; unchanged |
| `closing-a-round-asks-first.audit.test.ts:94, :130` | yes, older question, new words | exact question pinned (C9 + C12 + C14; C5 + C10 + C14), then the yes |
| `make-results-final-names-an-unsigned-card.audit.test.ts:198` | yes | exact question pinned (C6, C11, C14) |
| `an-approved-card-with-a-hole-missing-is-still-named.audit.test.ts` | yes (new rows) | exact question, then yes; two new rows for a cut (first cut, cut made again) |
| `tournament-status-actions.test.ts:386-409, 452, 477, 538`, `the-nassau-close-sentence.test.ts:20`, `cards-sentences.test.ts` | pure rows | exact strings, the signed C5 to C14 |
| `e2e/status-actions-refuse.spec.ts:183`, `e2e/organizer-championship.spec.ts:106` | browser, not run | exact sentence; and two `toContainText` on the one group |
| every other unit file | no | the quick check on a89dbc571 was red in two rows only (this one and the transaction sweep's false alarm) |

### Make results final (setEventStatus "completed"), the real-row files that press it (38 name the press, counted by search)
| File:line | Meets it | How it answers |
|---|---|---|
| `completing-closes-the-rounds.audit.test.ts:163` | YES, certain: Round 2 open, the finisher's card entered, staff approve | CHANGED in this pass: reads the exact question (`ZZ-AUDIT-COMPLETE-CLOSES finisher’s card for Round 2 isn’t approved yet and will count as it stands. Making the results final closes Round 2.`), then sends those words. Its expected ranks and close times are untouched |
| `completing-asks-about-unplayed-rounds.audit.test.ts:116` | YES | exact question pinned (piece 3): the card's fact, then the golf sentence word for word; `:135, :142` go through `completeAnyway` |
| `a-lapsed-club-keeps-a-read-only-archive.audit.test.ts:185` | NO, against the rows paper's "certain" | the archive refusal is `adminForPress`'s (`archiveRefusalOf`), before the machine is asked anything; its expected refusal stands. Not changed |
| `a-round-is-called-by-its-name.audit.test.ts:260, :270` | LIKELY | `completeAnyway`; the question comes back under `needsUnplayedConfirm` (design A4), so it answers. Not changed |
| `a-locked-scope-is-refused-in-words.audit.test.ts:388` | LIKELY | `completeAnyway`. Not changed |
| `a-play-off-for-first-on-real-rows:109, 156, 178` | no | its round is created closed, cards approved |
| `a-reopened-result-leaves-nothing-standing:104, 125` | no | cards approved and whole (the row at :204 sets them "entered" and closes the round by a direct write, with no press of Make results final) |
| `an-unwon-contest-settles-at-the-close:202, 208` | no | cards approved and whole |
| `completing-while-a-board-waits`, `clearing-with-the-round-before-reopened-keeps-the-cut`, `a-certificate-is-a-press-on-every-hole`, `a-corrected-card-meets-a-close-or-a-busy-tournament`, `a-flight-of-one`, `a-cut-player-is-never-drawn-more` | NOT READ to every card row | each presses through `completeAnyway` or `yesTo(shown)`, which sends the words shown; if one meets the question it answers it. A row there that holds a whole question (`question(day)`) would go red: only a run says |
| the cups, matches, Nassau, casual, free-plan and status files (the rest) | no, by the rows paper's reading; not read again here | no stroke card, or no open round with one |
| the three new files of the release | yes | exact questions |

### (2) No older expected figure, place or result changed
None. The older rows this pass changed, and why: `the-cut-and-who-plays-next.test.ts:351` (reads the question it now
meets); `completing-closes-the-rounds.audit.test.ts:163` (the same); the sentences of A14's and A15's lists (words only);
`round-approval-done-is-not-attention.test.tsx:27` and the cost rows (arguments only, never an expected word).

### (4) The question never asked
Faults SB-5 (Make results final; `completing-closes-the-rounds` now among its rows) and S2-9 (Close) in
`qa-breaks-score-release-2-2026-12-29.json`: 27 faults, `--check` says 0 would not apply, none is a browser fault.

## 2. Left for the cloud: browser rows and journey ceilings

### Browser row 2 (journey 2 paper): the card with a hole missing, phone and desk, open and closed
One zz club, one medal (Individual Stroke Play, 18 holes, staff approve), four invented players; three whole cards
approved, zz-Cy Ode with the 7th blank. Desk and phone projects.
1. Score entry, Check cards, round OPEN, his card waiting: reads `Holes missing — 17 of 18` and under the name
   `Hole 7 has no score, so this card has no total.`
2. Press `Approve anyway`: his row moves to Approved and still reads the same cost sentence.
3. Close the round (Home's ready card, and again on Rounds & formats' tick): the group "Close the round anyway?" reads
   exactly `zz-Cy Ode’s card has a hole with no score, so that player will have no place in Round 1. Close Round 1 anyway?`
   `Keep it open` leaves the round open (read the tick); `Close anyway` closes it.
4. Round CLOSED: the board gives him no place; the approval row still reads the cost sentence.
5. Make results final on a second medal built the same and left open: the box (heading `Complete “{name}”?`) reads
   `zz-Cy Ode’s card for Round 1 has a hole with no score, so that player will have no place in it. Making the results final closes Round 1.`
   One question mark on screen, the heading's. `Keep playing` leaves it live; `Complete anyway` completes.
6. The same card NOT approved, players sign (a second event): Close reads C1 then C14 only, his name once.
7. Two unsigned whole cards beside him: box A of the words paper, whole:
   `zz-Cy Ode’s card has a hole with no score, so that player will have no place in Round 1. zz-Abe Roe’s and zz-Bea Lin’s cards aren’t signed yet and will count as they stand. They can still be signed after Round 1 is closed. Close Round 1 anyway?`
8. Modified Stableford round, his card approved with the 7th blank. OPEN: the row reads
   `Hole 7 has no score, so it counts −3 points once the round is closed.` (true minus sign) and the board shows his
   points on 17 holes. Close it (no question: Stableford is never short). CLOSED: the row reads
   `Hole 7 has no score, so it counts −3 points.` and the board shows 3 fewer. Then Make results final on an open copy:
   the same short sentence on the completed tournament's Score entry.
9. Standard Stableford, the same card: `Hole 7 has no score, so it counts 0 points.` open and closed alike.
10. Skins (or a Nassau) round on cards, a hole blank: `Holes missing — 17 of 18` and NO cost sentence under it.
11. A cut round the morning after the cut: every survivor's blank Round 2 card has no cost sentence; one hole typed
    into one card and that row reads `17 holes have no score, so this card has no total.`
12. A back nine (holes 10 to 18), the 7th place blank: `Hole 16 has no score, so this card has no total.`, and the
    card above it heads that column 16 (the three `firstHoleOf` hand-overs at `EntryModes.tsx:660, 692, 745`).
13. A first cut follows Round 1 (two-round medal, cut to 2), his approved 17-hole card: the question names him once,
    `zz-Cy Ode has no full card for Round 1, so Round 1's cut leaves that player out. …  Finish the round and make the cut anyway?`
    Open Round 1 and close it again: the new sentence, once (`…has a hole with no score…`), and no "no full card".
14. A card and a contest nobody won at Close:
    `…isn’t approved yet and will count as it stands. You can still approve it after Round 1 is closed. Nobody is named as the winner of {contest}, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.`

### Browser row 5: Approve in words and the stored status
On the same medal: `Approve anyway` on the short card, then read the row (Approved list, A to Z: zz-Abe, zz-Bea,
zz-Cy, zz-Dee) and read the stored status as the app shows it elsewhere (Score entry's count of cards returned, Home's
"cards in"; the exact figures are the fixture's), and `Reopen` puts it back under Needs attention with the same cost sentence. A marked-out player with
holes in is listed and counted (`11 of 12 cards returned`).

### Journey ceilings (QA 47.3 (3): a ceiling rises only by the presses the question adds, named per journey)
No ceiling was edited: none may be changed without a measured run.
- `secretary-run-day` (J8; 12 / 13 / 13 presses): its walk approves both paper cards whole before `Close Round 1`,
  so no question is expected and the ceiling should hold. If a run shows a `Close anyway`, that is +1 press, named.
- `secretary-finish` (J9; 5 presses): every round is closed before Make results final, so no new question; should hold.
- Any other journey that closes a round or makes results final with a card entered and not approved, or short, in an
  open round gains exactly one press (`Close anyway` or `Complete anyway`) per question. Only the JOURNEY lines of a
  run say which; a JOURNEY-BREACH on this head is read against this list before any ceiling moves.
- `run-scenario.sh` on the final head for each scenario that reaches Make results final (a, b, c, d, f, g, h, i and
  k-match-play-league), before the round: a scenario whose "ready to close" card does not show reaches the press with a
  round open.

### What a run must also read
- Score entry's first load in the build table, beside 9d2f703df's (point 11: `byNameShown` now in
  `domain/by-name-shown.ts`; `card-review.ts` now imports `stroke.ts` for the Modified table's worst figure, which
  Score entry already carries through `StrokePlayEntry`).
- The older real-row files, whole, on the corrected head (point 6).

## 3. Left as it is, and said
- `guide-steps.ts:610` still quotes the row as “Incomplete — 14 of 18” (the screen says `Holes missing`). The design's
  piece 6 names :808, :812 and the redesign only, so it was left. The words paper's own new text for :610 says "in
  Stableford the hole counts 0 points", which Golf's sheet n no. 5 has since made untrue for Modified Stableford: it
  needs the UX Writer again before it is written.
- A match round switched by hand to cards still reads "no total" (correction list, point 9).
