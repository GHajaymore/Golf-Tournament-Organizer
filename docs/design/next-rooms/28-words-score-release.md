# Words: the January score release (UX Writer, an AI role, 28 Dec 2026)

## A15 point 6, DECIDED 28 Dec (third visit): a card named AND a contest with no winner, at Close. READ THIS FIRST
**Said, and last.** `You can still name a winner afterwards.` is said whenever a contest has no winner, card or no card:
today it is dropped only when a card is named, which is an accident of the branch, and it is her way out.
**One change to "The shape" below:** the card's after-sentence (C10 to C13) stays directly behind its card sentence, and
the contest's fact comes AFTER it, not before. Its "it" must not fall on the contest. So at Close: matches, nines, short,
unsigned, the after-sentence, the contest's fact, `Close {R} anyway?`, `You can still name a winner afterwards.`
This is the order A13 gives the final too (the cards' tail, then the contests). No sentence's words change.
- `tournament-status-actions.test.ts:477` (a match out and a card, no contest):
  `1 of 6 matches in Round 1 is not finished. It keeps the holes it has, and the committee decides it. Sam Reed’s card isn’t approved yet and will count as it stands. You can still approve it after Round 1 is closed. Close Round 1 anyway?`
- `tournament-status-actions.test.ts:538` (a card and a contest):
  `Sam Reed’s card isn’t approved yet and will count as it stands. You can still approve it after Round 1 is closed. Nobody is named as the winner of Long drive, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.`
The rows with a contest and no card (`:480`, `:534`) do not change.
SIGNED, 28 Dec 2026, UX Writer: the two strings above.

## RE-SIGNED, box B, after amendments A13 and A14 of the design (28 Dec, second visit). READ THIS FIRST
**Changes for the builder. No word of any sentence you build has changed.**
- F1 to F11 stand, word for word. **F12, F13 and F14 are withdrawn**: not built.
- The string at Make results final holds **no question mark**. `Make results final anyway?` is not said.
- Order at the final: matches, nines, nines not given, the cards' facts (round by round: short, then unsigned), the golf
  sentence word for word (`phase-gate.ts:421`, or the cup's or the knockout's), scores that cannot be worked out, the
  cards' tail (F10 or F11), the contests.
- **The tail is said only when golf gave no sentence.**
- Close is untouched by this: C1 to C14 as below, question last.
- Below, "bad news" 1 and 2, the Final order under "The shape", rows F12 to F14, box B in section 2, and the 623 in
  section 5 are superseded by this block. Guide and Help texts stand.

**The whole box, four cases** (one open round, players sign; staff approve: `approved` for `signed`).
1. Only short cards. 134 characters.
   `Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it. Making the results final closes Round 1.`
2. Only unsigned. 131 characters.
   `Abe Hill’s and Bea Ode’s cards for Round 1 aren’t signed yet and will count as they stand. Making the results final closes Round 1.`
3. Both. 225 characters.
   `Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it. Abe Hill’s and Bea Ode’s cards for Round 1 aren’t signed yet and will count as they stand. Making the results final closes Round 1.`
4. Both, with the golf sentence (Round 2 has no scores). 297 characters. No tail.
   `Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it. Abe Hill’s and Bea Ode’s cards for Round 1 aren’t signed yet and will count as they stand. Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.`

Heading and buttons, as on main and not this release's: `Complete “{name}”?`, `Keep playing` · `Complete anyway`. One
question mark on screen, the heading's.
Read for truth and for the reader: each card sentence carries its own cost and names its round; "it" in the golf
sentence is Round 2; each name is said once. What case 4 no longer says is that Round 1 is closed too. Nothing in it is
untrue. Case 4 names the press once ("Completing"), as its heading does; cases 1 to 3 say "Making the results final"
under a heading that says "Complete", as the matches' sentence on main already does. Both go right together when K7-a
changes the heading, the buttons and "Completing"; F12 is kept for that day.
Longest at 320 now: two open rounds, three short and three unsigned in each, 8-character names, with the golf sentence:
2 × (123 + 102) + 112 + 4 spaces = 566 characters, about 16 lines. The dialog still scrolls; nothing is cut.

SIGNED, 28 Dec 2026, UX Writer: box B in the four cases above, as A13 and A14 have it.

Read: rulings 28h nos. 1 to 7, 28i part A, 28e, 28f; the design, whole; in worktree `wjanrows` at 9d2f703df:
`tournament-status.ts` (`roundCloseCheck` :1720, `completingOf` :1256), `phase-gate.ts` (`completingRoundsCheck` :414),
`cut-ready.ts` (`shortCardsAsk` :358), `card-review.ts`, `RoundApproval.tsx`, `RoundCloseAsk.tsx`, `LifecycleBar.tsx` :529-566,
`actions/tournament.ts` :11662-11679, `guide-steps.ts` :608-612 and :806-812, `player-help.ts` :336-378.
**Nothing run, no screen seen. Every width below is worked from the stylesheet, not measured.**
The design was not edited. Apostrophes are the curly one (’), as `possessives` writes them.

## Bad news first
1. **The "no scores" sentence has no question in it and carries its own sentence of what the press does.** Today it is
   `Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.`
   (`phase-gate.ts:421`). 28i no. 3 took it for "fact, then a question". So the box in 28i cannot be made by joining
   strings: joined as they are, the box says what the press does twice and calls it by two names ("Completing", "Making the
   results final"). The final words below need that sentence split into its fact and its act where cards are named.
   `phase-gate.ts` is on the design's "not edited" list, so this is the Principal Engineer's to place. Alone, the sentence stays.
2. **The box at Make results final already has a question: its heading.** The dialog is headed `Complete “{name}”?` and
   answered `Complete anyway` / `Keep playing` (`LifecycleBar.tsx:540-563`), and none of today's sentences in it ends in a
   question. With the ruled `Make results final anyway?` in the body it holds two questions and two names for one press.
   `LifecycleBar.tsx` is not edited in this release and K7-a rewrites it. My words for it are in section 2; until they are
   in, box B is not as signed.
3. **Today's Close sentence for an unsigned card changes**, because its question is not last
   (`… Close Round 1 anyway? They can still be signed afterwards.`). Eight files hold it: `tournament-status.ts`,
   `RoundCloseAsk.tsx` (a comment), `the-nassau-close-sentence.test.ts`, `tournament-status-actions.test.ts`,
   `closing-a-round-asks-first.audit.test.ts`, `e2e/status-actions-refuse.spec.ts`, and two of the new rows files, which
   pin it as staging (`make-results-final-names-an-unsigned-card.audit.test.ts:197`,
   `an-approved-card-with-a-hole-missing-is-still-named.audit.test.ts:205`).
4. Three places where I changed a ruled wording, each a words matter: "Closed, they have no place in it." (it does not say
   what is closed, or who "they" are after a card); "5 cards in Round 1" (now "for", as the short sentence has it);
   "Making results final" (now "Making the results final", as the two sentences already on main say it).

## The shape, once
Each part is one sentence of fact that carries its own cost. Then one sentence of what the press does or leaves possible.
Then the question, last of the cards' sentences. A person is named once in the whole box; the cost says "that player" or
"those players", never the name again (the rows count each name once).
Order in a box: matches, nines, rounds with no scores, then round by round in playing order (its short cards, then its
unsigned cards), any contest with no winner, what the press does, the question, and the contest's `You can still name a
winner afterwards.` as today (28i no. 3).
Names: A to Z as shown. One, two or three are named; four or more are counted. Nobody is in both lists: a card that is
short and unsigned is said as short.
At Close the round is named in the cost and the question only (she pressed Close on that round). At Make results final
every card sentence names its round.

## 1. Every sentence, final text
R1 = the round's own label ("Round 1", "Week 3").

### Close (RoundClosedControl, RoundReadyCard, CutReadyCard, CutOutOfStepCard, DisqualifiedInDrawAdvice)
| # | When | Text |
|---|---|---|
| C1 | Short, 1 card. Stroke play only | `Cy Park’s card has a hole with no score, so that player will have no place in Round 1.` |
| C2 | Short, 2 | `Bea Ode’s and Cy Park’s cards have holes with no score, so those players will have no place in Round 1.` |
| C3 | Short, 3 | `Abe Hill’s, Bea Ode’s and Cy Park’s cards have holes with no score, so those players will have no place in Round 1.` |
| C4 | Short, 4 or more | `4 cards have holes with no score, so those players will have no place in Round 1.` |
| C5 | Unsigned, 1, players sign | `Abe Hill’s card isn’t signed yet and will count as it stands.` |
| C6 | Unsigned, 2, players sign | `Abe Hill’s and Bea Ode’s cards aren’t signed yet and will count as they stand.` |
| C7 | Unsigned, 3, players sign | `Abe Hill’s, Bea Ode’s and Cy Park’s cards aren’t signed yet and will count as they stand.` |
| C8 | Unsigned, 4 or more, players sign | `4 cards aren’t signed yet and will count as they stand.` |
| C9 | Unsigned, staff approve | C5 to C8 with `approved` for `signed`: `Abe Hill’s card isn’t approved yet and will count as it stands.` |
| C10 | After C5 | `It can still be signed after Round 1 is closed.` |
| C11 | After C6 to C8 | `They can still be signed after Round 1 is closed.` |
| C12 | After C9, one card | `You can still approve it after Round 1 is closed.` |
| C13 | After C9, more | `You can still approve them after Round 1 is closed.` |
| C14 | Last | `Close Round 1 anyway?` |

Short alone has no sentence between the fact and the question: C1 then C14.
Both: the short sentence, the unsigned sentence, C10 to C13 by the unsigned cards, then C14.
Stableford, and every round but individual stroke play: no short sentence, ever.
A round a cut follows: the short card is not said here (section 2, box C). An unsigned card there is refused, as today.

### Make results final (Home's box)
| # | When | Text |
|---|---|---|
| F1 | Short, 1 | `Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it.` |
| F2 | Short, 2 | `Bea Ode’s and Cy Park’s cards for Round 1 have holes with no score, so those players will have no place in it.` |
| F3 | Short, 3 | `Abe Hill’s, Bea Ode’s and Cy Park’s cards for Round 1 have holes with no score, so those players will have no place in it.` |
| F4 | Short, 4 or more | `4 cards for Round 1 have holes with no score, so those players will have no place in it.` |
| F5 | Unsigned, 1, players sign | `Abe Hill’s card for Round 1 isn’t signed yet and will count as it stands.` |
| F6 | Unsigned, 2 | `Abe Hill’s and Bea Ode’s cards for Round 1 aren’t signed yet and will count as they stand.` |
| F7 | Unsigned, 3 | `Abe Hill’s, Bea Ode’s and Cy Park’s cards for Round 1 aren’t signed yet and will count as they stand.` |
| F8 | Unsigned, 4 or more | `5 cards for Round 1 aren’t signed yet and will count as they stand.` |
| F9 | Unsigned, staff approve (entered, never certified) | F5 to F8 with `approved` for `signed` |
| F10 | One open round named | `Making the results final closes Round 1.` |
| F11 | Two open rounds named | `Making the results final closes Rounds 1 and 2.` (`roundsInWords`: "Weeks 3 and 4"; other labels listed) |
| F12 | With a round that has no scores | `Making the results final closes Round 1, closes Round 2 as not played, and decides results on the rounds played.` |
| F13 | Last | `Make results final anyway?` |
| F14 | With F12 only: the fact, first in the box | `Round 2 has no scores.` (`Rounds 2 and 3 have no scores.`) |

Two rounds, each sentence naming its own round, Round 1's first:
`Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it. Abe Hill’s card for Round 1
isn’t signed yet and will count as it stands. Bea Ode’s card for Round 2 isn’t signed yet and will count as it stands.
Making the results final closes Rounds 1 and 2. Make results final anyway?`
28h no. 3's "closes both rounds" is not used: with a third round unplayed "both" is wrong, and the names are exact.
Where one round's cards are approved by staff and the other's signed by players, each sentence uses its own round's word.
Staff approve, a card certified and waiting: refused, today's words, unchanged (`phase-gate.ts:326`).
A card signed while she reads: the same sentences, made again from what is true then. No new words.

### Not changed, and still shown
`11 of 12 cards returned` (the count now includes a player marked out who has holes in). The disputed refusals at both
presses. The "no scores" sentence when no card is named. `shortCardsAsk`'s sentence where a cut follows.

## 2. The whole boxes
**A. Close, one short and two unsigned, players sign.** 237 characters.
`Cy Park’s card has a hole with no score, so that player will have no place in Round 1. Abe Hill’s and Bea Ode’s cards
aren’t signed yet and will count as they stand. They can still be signed after Round 1 is closed. Close Round 1 anyway?`
Buttons, as today: `Close anyway` · `Keep it open`.

**B. Make results final, the same cards, Round 2 with no scores.** 347 characters.
`Round 2 has no scores. Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it.
Abe Hill’s and Bea Ode’s cards for Round 1 aren’t signed yet and will count as they stand. Making the results final
closes Round 1, closes Round 2 as not played, and decides results on the rounds played. Make results final anyway?`
One question mark, each name once, Round 1 named as the round closed (28i's row).
Buttons and heading, final words: heading `Make results final` (no question mark: the body asks);
`Make results final` · `Keep playing`. As it ships if `LifecycleBar.tsx` is left alone: heading `Complete “{name}”?`,
`Complete anyway` · `Keep playing`. That is bad news 2.

**C. A round a cut follows, Cy Park short, every other card final.** Not changed in this release (28i no. 2). As on main:
`Cy Park has no full card for Round 1, so Round 1's cut leaves that player out. If Round 1 was stopped and will not
count, clear its scores on Score entry, then finish Round 1. Finish the round and make the cut anyway?`
Buttons: `Close anyway` · `Keep it open`. His name is in the box once.
I do not sign this box as final words. It says "finish" twice where the word is Close, the question does not match its
button, and its apostrophe is the straight one. Final, for K8 (28f no. 3 already ruled the question):
`Cy Park has no full card for Round 1, so Round 1’s cut leaves that player out. If Round 1 was stopped and will not
count, clear its scores on Score entry, then close Round 1. Close Round 1 and make the cut anyway?`

## 3. The cost line on the approval row (Score entry, Review; an approved row too)
| Holes with no score | Stroke play | Stableford |
|---|---|---|
| 1 | `Hole 7 has no score, so this card has no total.` (47) | `Hole 7 has no score, so it counts 0 points.` (43) |
| 2 | `Holes 7 and 12 have no score, so this card has no total.` | `Holes 7 and 12 have no score, so each counts 0 points.` |
| 3 | `Holes 7, 12 and 15 have no score, so this card has no total.` (60) | `Holes 7, 12 and 15 have no score, so each counts 0 points.` (58) |
| 4 or more | `5 holes have no score, so this card has no total.` | `5 holes have no score, so each counts 0 points.` |

"each", not 28h's "it" or "they": "they count 0 points" reads as 0 for the three together, which is true and sounds wrong.
Four or more are counted, as cards are; the card itself shows which.

## 4. Guide and Help
**Guide 1, `guide-steps.ts:808`, first sentence.**
Old: `If a card in the round is not approved yet (or, where players sign their cards, not signed yet), closing it asks first and names whose: [[Close anyway]] closes the round with the card as it stands; it can still be approved or signed afterwards.`
New: the same sentence, then: `In stroke play it also names a card with a hole with no score, approved or not: once the round is closed, that player has no place in it. Up to three cards are named, in name order; more are counted.`

**Guide 2, `guide-steps.ts:812`, second sentence.**
Old: `If a round has no scores it asks first: [[Complete anyway]] closes that round as not played and decides results on the rounds played, [[Keep playing]] leaves everything open.`
New: the same sentence, then: `If a round still open has a card not signed yet (or, where you approve cards, entered and not approved yet), it asks first and names whose: [[Complete anyway]] closes the round and counts the card as it stands. In stroke play it also names a card with a hole with no score: that player then has no place in that round. A card that is certified and waiting for your approval is not asked about: making the results final is refused until you approve or correct it on Score entry.`
(`[[Complete anyway]]` becomes `[[Make results final]]` in both sentences on the day the button does.)

**Also found, same change:** `guide-steps.ts:610` quotes the row as `“Incomplete — 14 of 18”`; the screen says
`Holes missing — 14 of 18` (`EXCEPTION_LABEL`). New: `Work through **Needs attention** (for example “Holes missing — 17 of 18”) with [[Approve anyway]] where right. Under the name the row says what a hole with no score costs: in stroke play the card has no total, in Stableford the hole counts 0 points.`
The redesigned guide, `guide/redesign/score-entry.ts:41`, after `… **Close anyway** or **Keep it open**.`: add Guide 1's first new sentence.

**Help, `player-help.ts:350`, topic "How do I sign my card?".**
Old: `Only an accepted card is a result.`
New: `Not signed when the round is closed? It counts as it stands.` (7 and 6 words; the limit is under 12.)
The old line tells a player an unsigned card is not counted, on the day the secretary is told it is.

## 5. Longest case at 320 px (worked, not measured)
- **Make results final.** Dialog `min(440px, 100%)`, 16 px padding, body 14 px: about 256 px of text, about 36 characters
  a line. Longest named case: a round with no scores, two open rounds, three short and three unsigned in each, names of
  8 characters: 22 + 2 × (123 + 102) + 119 + 26 + 6 spaces = **623 characters**, about 18 lines, about 380 px of body.
  With the heading and two buttons that is past the 536 px a 320 × 568 phone gives the dialog.
  **What gives way:** names give way to a count at four (ruled), so 12 names is the most. Nothing else is cut: a name is
  never shortened and no sentence is dropped. The dialog scrolls inside itself (`design-system.css:665`), and then its
  buttons are below the fold. For the UI/UX Lead: keep this dialog's buttons in view as the publish box's are
  (`design-system.css:687`).
- **Close.** About 230 px, about 33 characters a line. Longest: three short, three unsigned, staff approve:
  117 + 93 + 51 + 21 + 3 = **285 characters**, about 9 lines. It fits; the two buttons wrap to two rows.
- **The row.** 60 characters at 13 px in about 256 px: two lines under the name. `Approve anyway` drops below the text,
  as it does today (`flexWrap`).

## 6. For Golf, not in the table
1. "no place in it" names the round. In a two-round medal, does a player with no total for Round 1 hold a place in the
   tournament? If not, the sentence says less than it costs.
2. Rule 3.3c's own word is disqualified. We say "no place". Will a committee look for DQ on the result sheet?
3. "returned" means two things. The count's "cards returned" is certified or approved (28f), and 28h no. 1 calls an
   approved 17-hole card "the card he returned"; `returnedRound` means every hole in. An approved short card is
   returned in the count and "did not return the round" in the rule.
4. "a hole with no score" is said of a card nine holes short, and the cut's sentence says "no full card" of the same card.

## 7. Words debts seen, not in this release
- "signed" and "certified" are one thing on one screen: the row says `Not certified yet`, the box `isn’t signed yet`, the
  player's button `Certify my card`.
- "Completing", "finish" and "the tournament can’t be finished" for Make results final, in `phase-gate.ts`'s sentences
  and the guide. With K7-a's heading and button.
- `Only approved cards are results.` on the approval card and `guide-steps.ts:609`: the close now says an unapproved
  card counts as it stands.
- `changedSinceShownWords` prints `(total 70)` for a card the row says has no total.
- `shortCardsAsk` names up to four; the close names up to three.
- A contest with no winner still puts `You can still name a winner afterwards.` after the question (28i, as today).

## Signature
Every sentence in sections 1, 3 and 4 and boxes A and B is final text.
Not final, and why: box C (unchanged by ruling; my words wait for K8); box B's heading and buttons (another file,
another change); and box B can be built as written only once bad news 1 is placed.

SIGNED, 28 Dec 2026, UX Writer: sections 1, 3, 4, box A, and box B's sentences.
