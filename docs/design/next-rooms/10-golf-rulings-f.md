# Golf rulings, 28 Dec 2026 (f): Check cards and close

Golf Product Lead (an AI role). Read: `design-check-cards-2026-12-28.md` whole; on main 0a0f222e5
`src/lib/domain/cards-returned.ts:1-40`, `closing-words.ts:18-50`, `src/app/actions/cup.ts:36-72, 377-380` and its list of
doors. Nothing run. No screen seen. Everybody is invented. Words are offered as the UX Writer would write them, theirs to sign.

| # | Question | Ruling | Reason, in a line |
|---|---|---|---|
| 1 | Players with NO card are named at the close press | **YES**, for every stroke and points round, and the sentence changes when a cut follows | A close decides their result (no card returned: no place). A result nobody was asked about is the one a committee has to explain on Monday |
| 2 | Rounds played in sides: which of the four states | **All four, counted by side.** One side, one card | Under the Rules a side returns one card (foursomes and scramble play one ball; four-ball has one card for the side, Rule 23.2b). So "returned" means the same thing, with a side where a player was |
| 3 | One word each | **Close** a round. Cards are **returned**. **Reopen** | Below |
| 4 | Who may name a cup lineup | **The organizer or an assistant. No captain's door exists.** So in e, no. 3 the lineup is her job, as ruled; that "not checked" line is closed | `cup.ts:60-68` (`requireStaffEvent`) guards every lineup door: `addCupMatch`, `removeCupMatch`, `publishCupLineup`, `hideCupLineup` |

## 1. No card at all: named at the press. DECIDED yes

- **Who is named:** only a player OWED a card for this round: in the round's field, not withdrawn, not marked out for the week,
  through the cut if one was made into it. One to three by name, more by count, as the design has it.
- **The three cases.**
  - *No-show nobody marked withdrawn:* named. She presses Withdrew (he then leaves the later rounds too) or closes over him.
    Whether a no-show is a disqualification under Rule 5.3a is the Golf Professional's; the app says "no card returned" and
    I do not change that here.
  - *A card lost in the clubhouse:* this is the case the question exists for. Named, she finds it and enters it before the
    close, not after a reopen.
  - *A cut to follow:* the sentence says what it costs: `Casey Lund and Sam Reed have no card for Round 1. Closed, they
    miss the cut.` (no cut: `Closed, they have no place in it.`) A cut made on a short field is the dearest mistake here:
    Round 2's draw and tee times stand on it.
- **Budget:** close over a missing card goes 1 press to 2 (accepted; it buys the names). Every card returned stays 1. No new
  server rule and no new argument: it is a question on the screen, as the design says.

**Case.** 24-player medal, cut to the low 12 and ties. 22 cards returned. zz-Casey never came. zz-Sam's card, a 74 that
stands 5th, is on the bar.
- Today: 1 press. Round 1 closes, the cut is made on 22 cards, the 12th of 22 sets the line, and zz-Sam is out of Round 2.
- Ruled: press 1 opens the question and names both. She enters zz-Sam's card (23 returned) and marks zz-Casey Withdrew
  (23 owed). 23 of 23, Ready, `Close Round 1 and make the cut`: zz-Sam is through in 5th, and the line is the 12th of 23.

## 2. Rounds played in sides. DECIDED: the four states hold, by side

- **Counted:** sides owed a card, not players. Lines are named by side: `Park & Heath · No card yet`.
- **Returned:** the side's card is signed or accepted, the same test as a player's card (`cards-returned.ts`: certified or
  approved). One partner's signature is enough (Rule 23.2b for four-ball; I am not sure of the Rule number for foursomes
  and cite none).
- **Waiting:** a side with no card, or holes in and not signed. **To settle:** a side's card disputed. **Ready:** every side
  owed a card has returned one. **Closed:** as for any round.
- **A side with a partner gone:** four-ball, the partner left may play for the side (Rule 23.4), so the side is still owed a
  card. Foursomes: the side cannot play, so it is not owed one once withdrawn. Scramble: the Committee's call, so still
  owed until she presses Withdrew.
- A round in sides played as MATCHES is a match round already (`closingKind`), and is not this.
- This is C1's to build before S8 is switched on. If C1 finds a side's card cannot be counted from what is stored, the
  design's `Open` stands for that format, the app never says Ready for it, and it comes back here by name.

**Case.** Four-ball medal, 24 players, 12 sides.
- 10 cards signed, 1 side has 14 holes in and no signature, 1 is disputed: `10 of 12 cards returned. 1 result is disputed.`
  State To settle, filled `Open Park & Heath's card`. Never "20 of 24".
- Dispute settled and that card accepted: `11 of 12 cards returned. 1 to come.` Waiting, second `Close Round 1 without them`.
- The last card signed: `12 of 12 cards returned.` Ready, filled `Close Round 1`.

## 3. One word each (UX Writer's to sign)

| Word | Ruled | Why | What changes |
|---|---|---|---|
| **Close** | A round is closed. Never finish, finished, done or final for a round | A match finishes and a tournament is made final; a round is closed by the Committee. Three things, three words | M22-c's `Finish without them` becomes `Close {R} without them`. The cut's question at `actions/tournament.ts:11601`, `Finish the round and make the cut anyway?`, becomes `Close Round 1 and make the cut anyway?` `All 6 matches finished` stays |
| **returned** | `22 of 24 cards returned`, on Home, the step bar and this room, one string from C1 | It is the Rules' word (3.3b). And "in" is already taken: `7 holes in, not signed yet` means typed. A card with 18 holes in is not returned, and the count must not say it is | Home's `cards in` and the step bar's `6 of 8 cards in` become `cards returned`. The landing page's chip ("40 of 40 cards in", `src/app/page.tsx:345`) is Ajay's and is NOT touched: ask him |
| **Reopen** | `Reopen {R}`, the press. Never untick, unlock or open again as a button | The dashboard already says Reopen for the tournament; one word for one act | The line after it stays a sentence: `Round 1 is open again. Players can enter scores.` |

**Case.** 8 players, 6 signed, 1 with 18 holes typed and no signature, 1 with nothing. One string everywhere:
`6 of 8 cards returned`. With "in" a reader counts 7. Closed and opened again: the press read `Reopen Round 1`.

## 4. The cup lineup

Every door that writes a lineup starts with `requireStaffEvent()`, which lets in the roles `admin` and `assistant` only. A
captain signed in as a player cannot name, announce or take back a lineup. So at a cup with no lineup the one answer is hers:
`Name Session 1's lineup`.

**Case.** Session 1 on Sat 2 Jan, no lineup, a captain and the organizer both signed in on Mon 28 Dec. Captain: 0 doors.
Organizer: Now reads `Name Session 1's lineup`, count 1.

## Not checked
- How a side's card is stored and whether `cardsReturned` can count it (the file is written for an individual stroke round).
- `src/app/actions/play.ts`, which a search also lists for the lineup: not read. No door keyed on a captain was found by a
  search for `isCaptain`, `captainOf` and `captainId ===` in `src/app/actions`.
- Whether `6 of 8 cards returned` fits the step bar's one line at 320.
- The Rule number for one partner signing a foursomes card.
