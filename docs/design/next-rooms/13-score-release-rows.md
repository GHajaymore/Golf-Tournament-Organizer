# Rows for the January score release (Test Engineer, 28 Dec 2026)

Worktree `S\wjanrows`, branch `claude/score-release-january-rows`, head `a9a65be99` on live main `0a0f222e5`. Not pushed.
**Nothing was run: no test, no types, no lint.** Every "red" and "green" below is by reading live's code, never seen. Light checks only: the five files parse, no unused names, no const used above its line; the fault list applies (2 breaks, 0 would not apply).

All files are under `src/lib/__tests__/`.

## 1. Make results final names an unsigned card: `make-results-final-names-an-unsigned-card.audit.test.ts`
Ruling: `golf-rulings-2026-12-27c.md` no. 2 (QA: findings-to-place line 501).

| Row | Expected today | From |
|---|---|---|
| Players sign, 24 in, 22 certified, two entered: asked in the ruled words, nothing changes until yes, yes completes | RED | case 1, the ruled words |
| Five entered: "5 cards in Round 1 aren’t signed yet. ..." | RED | words, "more" |
| One disputed and one unsigned: refused for the dispute, then asked about the unsigned one alone | RED (the refusal half passes) | case 3 |
| A second round with no scores and two unsigned in the first: one question holds both, one yes | RED | "joined to the no scores question" |
| Staff approve, two entered and never certified: asked with "approved" | RED | words, "where staff approve" |
| Control: the dispute is refused in today's words | green | case 3 |
| Control: the round already closed with its question answered: nothing said | green | case 2 |
| Control: every card signed (players) | green | brief |
| Control: a casual round: never completed, no word of a signature | green | case 4 |
| Control: staff approve, a certified card waiting: refused, not asked | green | brief |
| Control: staff approve, every card approved | green | brief |

## 2. Approve anyway on a card with a hole missing: `an-approved-card-with-a-hole-missing-is-still-named.audit.test.ts`
Finding F6 (findings-to-place line 962; `tournament.ts:11028-11071`). Rulings 27c no. 2 and no. 17.

| Row | Expected today | From |
|---|---|---|
| Approved 17-hole card: Close Round 1 still asks, naming zz-Cy Ode | RED | ruling 17, "closing the round ... name the player" |
| Approved 17-hole card: Make results final still asks, naming him | RED | rulings 17 and 2 |
| Control: the same card not approved: the close asks, naming him | green | today |
| Control: his card complete and approved: the close asks nothing | green | today |
| Closed: no score, no place; places are the three complete cards (74, 76, 80) | green | ruling 17 |
| **PINS TODAY, NOT RULED:** "Approve anyway" takes the 17-hole card and it reads approved | green, marked | question 1 below |

The red rows write the approved card as a row, so they hold whichever way question 1 is ruled.

## 3. The 24-hour confirmation: `an-unfinished-match-is-never-confirmed-by-the-clock.audit.test.ts`
Finding: findings-to-place line 631. Ruling: `golf-rulings-2026-12-27d.md` no. 13.
**Not cured by `claude/publish-asks-every-round-for-its-card` (27ffa595b):** that branch does not touch `src/lib/services/tournament.ts` (`effectiveScoreStatus`, line 176) or `play.ts`; it cures the PRESSED confirmation, and ruling 13 itself says "NOT in change A".

| Row | Expected today | From |
|---|---|---|
| 2 up after 11, 25 hours old, players approve: its player is told the match isn't finished, never "That result has been confirmed" | RED | ruling 13's table |
| Control: 4&3, 25 hours: confirmed by itself | green | table |
| Control: 4&3, 23 hours: still Pending, may be disputed | green | table |
| Control: 2 up after 11, an hour old: answered as unfinished | green | today |

## 4. A pot inside the 15 minutes: `a-pot-waits-while-a-certified-card-can-still-be-opened.audit.test.ts`
Ruling: `golf-rulings-2026-12-27c.md` no. 3. (The brief said "golf-rulings-2026-12-28 ruling 3"; no sheet of 28 Dec holds it, and 27c no. 3 is the pot ruling.)

| Row | Expected today | From |
|---|---|---|
| Players sign, certified 20, 12, 9 and 5 minutes ago: Provisional, every figure $0.00 | RED | case 1 |
| Staff approve, three approved and one certified an hour ago: Provisional | RED | case 4 |
| Control: every card certified more than 15 minutes ago: final, Ann +$30.00 | green | case 1, after 11:20 |
| Control: the red row's cards and the round closed: final at once | green | case 3 |
| Control: staff approve, all four approved: final | green | case 4 |

Not written: case 2 (Change my card at 11:10, certified again 11:12) and the boundary at exactly 15:00, which need the club's clock handed in; the cure's design says how.

## 5. The countback where the par stroke decides second: `matrix.test.ts`
Ruling 27c no. 1, field 2; launch check day 2, section 5 no. 6. Cell "a net tie where the stroke for tees of a higher par decides second place", two rows, both GREEN on main by the hand figures (E 8, F 7, both net 72; last nine 36 against 36.5).
Planted faults: `N\qa-breaks-score-release-rows-2026-12-28.json`: SR-5a the par stroke left out of the playing handicap (`handicap.ts`), SR-5b the fraction taken of 7 (`stroke-countback.ts`).

## What the cure will turn red that is green today
- `money-waits-for-returned-cards-controls.audit.test.ts` C1 ("every card certified, round open: final") certifies with `new Date()` on a club where staff approve (the default). Under ruling 3 that pot waits. It changes with the cure. Other rows of that file and of `money-waits-for-returned-cards.audit.test.ts` that certify "now" were not read one by one.

## Questions
1. **Golf:** should "Approve anyway" refuse a stroke card with a hole missing (as Certify does, Rule 3.3c), or take it and leave the naming to the close? Ruling 17 is silent on the committee's approval.
2. **Golf / UX Writer:** the words of the close and of Make results final for a card that is APPROVED and a hole short. Ruling 17 says the player is named and gives no sentence; the two red rows only require his name and that nothing is closed.
3. **UX Writer:** the singular of the ruled sentence ("counts it as it stands"?) and the whole of "5 cards in Round 1 aren’t signed yet. ...". The rows hold the start and the last four words only.
4. **Golf:** where staff approve and a card is only entered, is Make results final a question (as the ruling's words line reads, and as the row is written) or a refusal, as a certified card waiting is today?
5. **Principal Engineer:** the order of names in the question. The row expects zz-Ann Lee before zz-Bo Park, the order the cards were made in (the close's "card order").
