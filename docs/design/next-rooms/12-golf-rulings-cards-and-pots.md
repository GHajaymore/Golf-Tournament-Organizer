## 2. Make results final pressed early, and an unsigned card

**Today.** Closing a round asks and names who (`roundCloseCheck`, `tournament-status.ts:1676-1716`; names from `tournament-facts.ts:690`). Make results final closes every open round (`actions/tournament.ts:8327`) and asks only about rounds with no scores (`completingRoundsCheck`, `phase-gate.ts:361`). It refuses a disputed card and, where staff approve, a certified one waiting (`finishRefusal`, `phase-gate.ts:261`). A card only entered is not named in either kind of round.

**THE RULING: Make results final asks first, naming the unsigned cards in every round the press would close, in the same sentence closing that round would use.**

**Why.** It is the same act through a second door, and one rule has one place. Rule 3.3b(2): a card not certified is the player's breach and the penalty is the Committee's to give, so the app asks and never refuses. After Make results final nobody can certify without a reopen, so this is the last moment to say it. A round the committee already closed has had its question; it is not asked again.

**Words** (after any disputed refusal; joined to the "no scores" question, one sentence each, one answer):
- One to three: `zz-Ann Lee’s and zz-Bo Park’s cards aren’t signed yet. Making results final closes Round 1 and counts them as they stand. Make results final anyway?`
- More: `5 cards in Round 1 aren’t signed yet. …`
- Where staff approve: "approved" for "signed", as `roundCloseCheck` does.

**Cases.**
| Case | Today | Ruled |
|---|---|---|
| Medal, players sign, 24 in, 22 certified, two entered. Make results final | Completed, round closed, nothing said | Asked, both named. Yes: completed. No: nothing changes |
| The same after the round was closed with its question answered | Nothing said | Nothing said |
| One card disputed and one unsigned | Refused for the dispute | The same; the unsigned question comes after the dispute is settled |
| A casual round | Nothing said | Nothing said: no casual card is certified |

**Rides:** the score release merged by Fri 15 Jan (with "the button and words" of the signed card). Guide: the completing step says it asks. **Grade: MODERATE** (a result declared final on a card nobody signed, untold; no figure is wrong).

---

## 3. A pot inside the 15 minutes

**Today.** A card is returned for money when it is certified or approved (`isReturnedStatus`, `cards-returned.ts:51`; `cardHoldsTheMoney`, `money-layout.ts:185`). Its player may still open it for 15 minutes where nobody approves, and until approval where staff approve (`certifiedCardOpens`, `card-approval.ts:95`). So a pot reads final, and goes back to Provisional when the card is opened.

**THE RULING: the pot waits. A certified card holds the round's money for as long as its player may still open it: 15 minutes where nobody approves, until the committee approves it where staff approve. Closing the round or Make results final releases it at once, as now. A card from a file is returned at once.**

**Why.** The money rule asks "can the amount still change". Inside that time it can, by the player's own press. And it is the ruling of 26 Dec already: the card is returned 15 minutes after it is certified, or when the committee approves it (Committee Procedures 5A(5)). Money and "Change my card" must ask one question, in one function (`itOpens(certifiedCardOpens(...))`). A figure shown as final and then taken back is how somebody pays the wrong amount at the bar. This is the golf fact; the Treasurer has nothing left to choose and is told.

**Words.** Beside the pot: `Not final yet: a certified card can still be changed until 11:20.` Where staff approve: `Not final yet: 1 card waits for the committee’s approval.` In the cards list, such a card reads `Certified 11:05. Can be changed until 11:20.` and is not counted as returned.

**Cases** (four in a skins pot, players sign, nobody approves; certified 10:50, 10:58, 11:01, 11:05).
| Case | Today | Ruled |
|---|---|---|
| Nothing more happens | Final at 11:05 | Provisional to 11:19:59, final at 11:20:00 (11:05 + 15; under 15 minutes is inside) |
| 11:10 Change my card, the 7th from 4 to 5, certified 11:12 | Final 11:05, Provisional 11:10, final 11:12 | Never final before 11:27 (11:12 + 15) |
| The round is closed at 11:08 | Final | Final at 11:08 |
| Staff approve; three approved, one certified 11:05 | Final at 11:05, though she can open it | Provisional until it is approved or the round is closed |

Places on the board do not move: this is money and the cards list only.

**Rides:** signed card part 2, 15 Jan; a money change, three rounds. The Principal Engineer says how a page learns the time has passed (the club's clock, never the phone's). **Grade: MODERATE**, live today since #1921; QA confirms the grade.

---

## 17. A medal card with one hole blank (line 619, F3): the expected answers

Not read in the code today. The Test Engineer reports what the app does by 30 Dec; these are the right answers to hold it to.
- While the round is open the card is a card in play: it is ranked on net to par over the holes it holds, with its hole count beside it, and never beside finished totals as a total.
- Certify refuses it: `Hole 7 has no score. In stroke play every hole must be holed out before the card is certified.` (Rule 3.3c.)
- Closing the round and Make results final name the player (no. 2); once closed he has no score for the round and no place, which `noReturnRound` already does.
- Case: zz-Cy, 17 holes, net 68 through 17, hole 7 blank. Open: shown through 17 holes. Certify: refused. Closed: no place, and the winner is the best complete card.

A difference from these is graded then: a blank-hole card ranked as a finished total would be SERIOUS.

