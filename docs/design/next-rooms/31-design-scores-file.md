# Design, SECOND VERSION: the scores file stops at a signature (Golf 28m nos. 1 and 2)

Principal Engineer (an AI role), 28 Dec 2026. Read: main be168953d; `importScores`, `importTeamScores` (actions/tournament.ts:9891-10610), `clearRoundScores` (:10667-10812), `reopenScorecard` (:11273-11300), Golf 28m. **Nothing run, no screen seen.** The first version is below, WITHDRAWN.

READER'S LINE: (not yet read)

**DECIDED 29 Dec 2026 (main session, after Golf 28n and QA section 52), and it wins over the text below:**
1. A card certified only by a file, not approved, may be rewritten by a later file (Golf 28n no. 2).
2. TWO CHANGES, not one. PART 1 = section 1 without the league's (i) and (ii), WITH the "week not drawn" refusal and row 765: refusal only, one full round alone, Wed 13 Jan; hard cases by Tue 5 Jan; built on K3's head from Wed 6 Jan; final head with green CI by Tue 12 Jan. PART 2 = the league's (i) and (ii): three rounds alone, Wed 20 Jan, after the play-off's part 1.
3. "Reopen all approved cards" is its own change, after the opening or by Fri 29 Jan. A confirmed match is reopened one at a time (`reopenMatch`, actions/tournament.ts:6608, Organizer only; read). The guide's sentence ships with part 1: "If the wrong file was imported and its cards approved, reopen each approved card, then import the right file."

## 0. Bad news first
1. **Golf's way out does not work for the day it was written for.** Clear refuses a round with ONE approved card (:10753-10770, "Reopen it first") and one confirmed match (:10811-10812). Reopen is one card a press (:11273). 60 approved cards from the wrong file are 60 presses before anything can be cleared or imported again. Section 6.
2. **Not on main today:** K3 holds `importScores`. Built on K3's merged head; part 2 after the play-off's part 1 (league.ts).
3. **Joined, it is still three arithmetic rounds only because of part 2.** Part 1 alone is not arithmetic by the list. Section 5.

## 1. The rule, in one place: `src/lib/domain/file-over-signed.ts` (new, pure)
**A file never writes a signed thing. It writes the rest as today, names each signed thing it left that differs, and counts those that match.** No question, no second press, no new argument: no door moves.
```ts
/** Signed, for a file: a certificate standing that is not a file's own, or approved. */
export function cardIsSigned(card: { status: string; certifiedBy: string; certifiedAt: Date | null } | null): boolean
// approved: true. certificateStands(status, signed) and NOT returnedByAFile(certifiedBy): true (certified, or flagged over a signature). Else false.
export const matchIsSigned = (scoreStatus: string): boolean => scoreStatus === "confirmed";
export function leftAsSignedWords(whose: string, differs: readonly { hole: number; file: string; card: string }[]): string
export function signedMatchCount(n: number): string            // "21 signed cards already match the file."
export function importRecordLine(a: { written: number; left: number }): string
```
- `returnedByAFile` is exported from card-approval.ts, where `FROM_A_FILE` lives (:84-97); no second reading of the mark.
- **A card certified only by a file, not approved, is NOT signed for this rule** (your reading, and mine): nobody but the committee returned it, and a club must be able to repair its own import. Golf 28m does not speak of it: its list is the player's certificate, staff's approval, a confirmed match, a flag over a signature. No disagreement, a gap; one line from Golf closes it. A file's certificate under a flag is left (the flag waits for the committee).
- Where it is asked, each BEFORE any write of that row: stroke cards (:10180, replacing the status lines :10189-10201 for a signed card); a card filed on a match and a file of who won each hole or of results, on the match's `scoreStatus` (:10144, :10316, :10379); a side's card in a match, on its match (:10541). A side's card in a round with no matches is never signed.
- A row left is not written, not stamped, not counted as written. Left and differing: one `problems` line by name. Left and the same: counted, one line. ScoreImport.tsx already lists `problems` under the count (:126).
- One record line for the import (`logAudit`, action `scores.import`), after the file. The line at :10260-10265 goes: a file no longer changes a flagged card with a signature.
- **Part 2 (the league, withdrawn section 2 below, unchanged in (i) and (ii)); (iii) in Golf's words:** `importTeamScores` refuses the whole file where the round's results are matches and it has none drawn: `Week 3 has not been drawn, so these cards have no match to go to. Draw Week 3, then import the file again.`
- **Row 765:** as before, in `parseScoreCsv`.

## 2. Files
New: domain/file-over-signed.ts and its test. Edited: actions/tournament.ts (`importScores`, `importTeamScores`, `saveTeamScorecard` for part 2), card-approval.ts (one export), services/league.ts (part 2), domain/score-import.ts (765), guide-steps.ts, one-rule-one-place.md. Not edited: ScoreImport.tsx unless the UX Writer wants the count apart, card-review.ts, scorecard-write.ts, match-from-cards.ts. No migration, no payload change.

## 3. Hard cases (Test Engineer; real rows unless said)
| # | Given | Exact answer |
|---|---|---|
| 1 | Golf's example: 24 players, 21 certified on phones, 3 entered; file of 24; zz-Ann's hole 7 is 4 in the file, 5 on her card | written 3; one line naming zz-Ann, hole 7, file 4, card 5; "20 signed cards already match the file."; all 21 rows byte for byte as before (`strokes`, `status`, `certifiedBy`, `certifiedAt`, `writeNo`, `sends`); one `scores.import` line: 3 written, 21 left |
| 2 | An approved card that differs | left, named; still approved; awards not taken back |
| 3 | Flagged with a player's certificate under it, differs | left, named; flag and certificate as before; no `card.correct` line |
| 4 | Certified by a file, not approved, differs | written, as today |
| 5 | Certified by a file and then approved | left |
| 6 | The file's row is blank where the signed card has a figure, nothing else differs | counted as matching (`blanksKeepSaved`) |
| 7 | Entered when the row is read, certified before its write (`lands-in-between`) | not written (the write names the status read, :10227); said as changed while the file came in |
| 8 | Every row signed | written 0; the lines are still shown, not "Nothing could be imported." |
| 9 | A confirmed match: who won each hole differs; a result with another winner; a card filed on it | each left and named; `scoreStatus` confirmed, `confirmedBy` as before; the match not worked again |
| 10 | A pending match | written, as today |
| 11 | A round of sides with no matches (not a league week) | written, as today |
| 12 | League week not drawn, 16 side cards | 0 stored, no `TeamScorecard` row, Golf's sentence. After the draw: 16 stored, each on its match |
| 13 | A card with no match beside the match's card (old rows); the desk enters the other winner | the table pays the club the match names; a later save naming no match is refused |
| 14 | Headings `1` and `Hole 1`; control `Hole 1`..`Hole 18` | one problem on row 1, 0 rows ready; control reads 18 |
**Planted faults:** `cardIsSigned` false for approved; false for a flag over a signature; true for a file's own certificate; `matchIsSigned` always false; the record line dropped; league.ts takes the first card found; the league refusal removed; the heading check removed.

## 4. Hours, one engineer
Part 1: rule and test 3; stroke cards 2; matches and sides 4; record line and words 2; real rows 6; browser row 2; guide, Help, impact, fault list 3; correction pass 4: **26.** Part 2: **14.** Row 765: **4.** All: **44** (was 62).

## 5. Tier, and "refusal only"
- **Refusal only: yes, by QA's own words (50.2 b).** Part 1 takes writes away and adds words and one record line; it adds no write of a score and no door.
- **Part 1 without part 2 needs no arithmetic rounds by the list:** actions/tournament.ts, card-approval.ts and score-import.ts are not on `ARITHMETIC` (scripts/qa/layers.mjs:898-1000, searched); only league.ts is (:960). Alone it is a console action: one full round, shared. `qa:changed` not run; QA rules.
- So there is a cheaper cut than the joining: **part 1 with the league refusal (iii) and row 765** as one refusal-only change, and **part 2 (i) and (ii)** on Wed 20 Jan with its three rounds. Four rounds, not three, and the fifth serious fault is cured about a week sooner. QA's call.

## 6. A file loaded by mistake and approved (apart from the cure)
- A round whose cards are only certified (by players or by the file): Clear works in one press (no refusal for certified found, :10753 counts approved only).
- A round with approved cards, or a confirmed match, or closed, or cut from: Clear is refused. Each approved card is reopened alone, Organizer only.
- **Smallest honest way out: one press, `Reopen all 60 approved cards`,** Organizer only, on the approved part of the approval list. One new action that does what `reopenScorecard` does for each card, in one transaction, each write naming `approved`, awards taken back once, one record line. Then the cards are "entered" and the right file is simply imported; Clear is needed only if the wrong file put figures where the right one is blank. **10 hours, its own change, a new door, one full round.** Until it ships the guide says: reopen each card, then import again. Confirmed matches: how one is un-confirmed in bulk was not read.

## 7. Row 765 apart
Yes. It edits only the browser's reader and its test: not arithmetic, no door. It may ride K4-A if K4-A edits the same CSV reader (not read), else any 22 Jan change or part 1.

## 8. Wed 20 Jan with ONE builder
**Yes, joined, with no slack:** 44 hours; part 1 and row 765 from K3's merged head by Mon 11 Jan, part 2 on Thu 14 and Fri 15 Jan after the play-off's part 1 merges, final head Mon 18 Jan. Hard cases by Fri 8 Jan. One slipped day and it is Fri 22 Jan.
**Earliest honest day, cut as in section 5:** part 1 with (iii) and 765 (30 hours) has a final head Fri 15 Jan from a start on Mon 11 Jan; from a start on K3's final head by Wed 6 Jan, Tue 12 Jan. Its round is whichever day QA has after that. Part 2 cannot have a head before Fri 15 Jan.

## 9. For others
**Golf:** one line on a card certified only by a file (section 1). **UX Writer:** the left-and-differs line for a match; the count line; the record line; whether a whole file left says "Nothing was imported" above its list. **Security:** nothing new to read: no payload changes.

Not read: `putSideCard`, `recomputeTeamMatch`, `holeColumns`, how a round of sides is told from a league week not drawn, a confirmed match's own un-confirm, K3's and K4-A's branches.

---
# WITHDRAWN: the first version (28 Dec, earlier). Kept as the record. Nothing below is to be built from, except section 2 (the league's (i) and (ii)) section 3 (row 765) and section 8 (other January work on the same lines), which still stand.

## (WITHDRAWN) Design: the scores file (a file over a signed card; two cards for one league side; row 765)
Principal Engineer (an AI role), 28 Dec 2026. Read: main be168953d, `importScores` and `importTeamScores` (actions/tournament.ts:9891-10610) whole, score-import.ts:436-473, ScoreImport.tsx:84-134, QA 50.2, the league design's section 6 and its reader's Part 4. **Nothing run, no screen seen.**

### (WITHDRAWN) 0. Bad news first
1. **Wed 20 Jan does not hold with one builder.** 62 hours (section 7). It holds with two builders from Mon 11 Jan and the hard cases written by Fri 8 Jan; with one it is Fri 22 Jan.
2. **The fault is wider than cards.** A file also takes the confirmation off a CONFIRMED MATCH with no question and no line: who won each hole (:10330), results (:10392), and cards filed on a match, by its working again (match-from-cards.ts:209-211; :10416, :10598). Two players confirming a match is "signed by both parties" in the plainest sense. It is in this design as piece 1b; QA grades it.
3. **Row 765 is not in `importScores`.** It is the browser's reader, `parseScoreCsv` (domain/score-import.ts:459-470): the server is sent one figure per hole and never sees a heading. It can ride here (same screen, same guide step) but does not need this change's rounds.
4. **It cannot be built on main today:** K3 holds `importScores` (12 hunks, by the score release design). Built on K3's merged head; part 2 after the play-off's part 1 is merged (same file, league.ts).
5. **A door moves:** `importScores` and `importTeamScores` each gain one argument. Security reads it.

**The joining: accepted.** Parts 1 and 2 both edit the two import functions and the same screen; apart they are six to nine rounds on one function. Condition: three commits (1, 2, 3), each able to come out alone if it is the one at fault.

### (WITHDRAWN) 1. The rule, in one place: `src/lib/domain/file-over-signed.ts` (new, pure)
**A file never changes a thing somebody has signed unless the committee has seen that thing and said yes to it.**
- *Signed* is: a card with a certificate standing or approved (`certificateStands(status, signed) || status === "approved"`), and a match whose `scoreStatus` is `confirmed`. A side's card has no certificate of its own (`TeamScorecard`, schema.prisma:2909): what is signed there is its match. A side's card in a round with no matches is never signed, and is never asked about.
- *Would change*: after `blanksKeepSaved`, a figure differs (card), a hole's result differs (holes), the result differs (`heldAlready`, :10387), or a card filed on a confirmed match differs.
- **The first press writes every row that touches nothing signed, as today, and HOLDS the rest:** not written, returned in `held`, each with its name, what was signed, by whom, the holes that would change, and the thing as it stands (`shownCard`, card-review.ts:208, for a card; holes and status for a match).
- **One question for all of them, one press:** `Change these 3 cards`. It sends only the held rows again, with `agreed`: for each, the thing as the screen showed it. The server changes a signed thing only where `agreed` holds it exactly as it stands NOW (the pattern of Approve anyway, :11104). One that moved since is held again and said. No press: nothing was written to them.
- **A signed thing the file leaves as it is: no question, no write, no line** (today it is written again with the same figures).

```ts
export type Signed = "certified" | "approved" | "confirmed";
export interface Held { key: string; name: string; signed: Signed; signer: string; holes: number[]; shown: ShownCard }
export function fileOverCard(a: { before: {status; strokes; certifiedBy; certifiedAt} | null; fromFile: (number|null)[]; holes: number })
  : { strokes: (number|null)[]; same: boolean; status: string | null; underFlag: boolean; signed: Signed | null }  // replaces the inline lines :10183-10201
export function mayChange(agreed: unknown, key: string, now: ShownCard): boolean   // anything not a list of at most 1000 ShownCards with keys: false
export function heldWords(held: readonly Held[]): string                          // the one question
export function changedByAFileLine(c: { whose: string; round: string; signed: Signed; signer: string; changed: string }): string
```
**Decided, and said:**
| Question | Answer |
|---|---|
| Does the rest of the file go in on No | Yes. It is already in when she is asked; the count says so and the held cards are listed under it |
| Whose certificate stands after Yes | The file's (`certifiedByAFile`, :10103), as today: the player did not sign the new figures, and cannot open it. The record names who had signed |
| An approved card after Yes | Back to certified by the file, as today (:10192-10195); awards are taken back as today (:10432). She approves again |
| A flagged card with a certificate under it | Asked too. Its line (:10260-10265) becomes the one line |
| Signed between the file's reading and its saving | Not written: the write already names the status and certificate it read (:10227). It comes back held, with its question |
| Match sides, team cards | The match is the signed thing. Yes: confirmation off, as today, and one line on the match |
**The record, one line per card or match changed after a yes:** `card.correct` (a match: `score`, with its `matchId`): whose, which round, each hole with old and new figure (`holesChanged`, card-correction.ts:18), who had signed. Actor: who imported.

### (WITHDRAWN) 2. Two cards for one side in a league (the league design's section 6, unchanged)
(i) `services/league.ts:380-382` hands `matchSideBalls` that match's own cards, and a card with no match only where the side has none for the match; `match-side-balls.ts:135` then has one card to find. (ii) `saveTeamScorecard` (:6062-6072) refuses a card naming no match for a side that is in a match of that round. (iii) `importTeamScores` (:10541-10542) refuses a row for a side not yet drawn in a round whose results are matches. Old rows are settled by (i). No migration. Assumed, not read: how (iii) tells a league week from a round of sides with no matches.

### (WITHDRAWN) 3. Row 765
`parseScoreCsv`, after `holeColumns` (:437): two columns that name one hole are one problem on row 1 and no row is read. Covers both stroke shapes, who won each hole, and sides (same reader, by the screen's one call; the side reader itself not read).

### (WITHDRAWN) 4. Files
New: `domain/file-over-signed.ts` and its test. Edited: actions/tournament.ts (`ScoreImportOutcome` gains `held`; `importScores` :10178-10270, :10288-10402; `importTeamScores` :10541-10591; `saveTeamScorecard`), services/league.ts, domain/score-import.ts, ScoreImport.tsx, guide-steps.ts (the import step), one-rule-one-place.md. Not edited: card-review.ts, scorecard-write.ts, match-from-cards.ts. No migration.
**Tier:** QA ruled arithmetic, three rounds, alone. `services/league.ts` is on `ARITHMETIC` (scripts/qa/layers.mjs:960), which is enough; I did not find actions/tournament.ts on that list by search (:898-1000). `qa:changed` not run.

### (WITHDRAWN) 5. For others, listed once
**Golf:** (1) after Yes, the file's certificate, or back to "not certified" for the player to sign again? (2) an approved card after Yes: certified again (today), or still approved, since she was asked? (3) is a confirmed match "signed" for this rule (bad news 2)? (4) part 2 (iii): the words of the refusal, and whether a file before the draw is ever right.
**UX Writer:** the count with cards held (`Imported 21 rows. 3 signed cards were left as they are.`); a held row (`zz-Ann Lee: signed. Holes 7 and 12 would change.`); the press (`Change these 3 cards`); after it (`Changed 3 signed cards. Each is in Recent changes.`); held again (`zz-Ann Lee's card changed while you were reading, so it was left. Look again.`); a match's row; `Draw the week first`; row 765 (`Two columns are both for hole 1 ("1" and "Hole 1"). Remove one, then import again.`). Mine are stand-ins.

### (WITHDRAWN) 6. Hard cases (Test Engineer, before the build; real rows unless said)
| # | Given | Exact answer |
|---|---|---|
| 1 | 24 cards entered, zz-Ann's certified by her; file has 24 rows, her hole 7 a 4 for her 5 | written 23; `held` 1 (zz-Ann, certified, hole 7); her figures, status, `certifiedBy`, `certifiedAt`, `writeNo`, `sends` unchanged; no record line |
| 2 | Row 1, then the press | her hole 7 is 4; status certified; `certifiedBy` the file's; one `card.correct` line: hole 7, 5 to 4, zz-Ann had certified |
| 3 | Row 1, no press | as row 1 for ever; a second import of the file gives the same |
| 4 | Her card approved | held as approved; after the press: certified, the file's, one line; awards under it taken back |
| 5 | Her file row equals her card | written counts it as today; row untouched (`writeNo` equal); no question, no line |
| 6 | Her file row has a blank at 7 and nothing else differs | as row 5 (`blanksKeepSaved`) |
| 7 | Entered when the file was read, certified before its row is written (`lands-in-between`) | not written; held, with its question |
| 8 | Held, then zz-Ann opens her card and changes hole 9 before the press | the press changes nothing; held again or, now unsigned, said as changed; never the stale figures unasked |
| 9 | `agreed` sent as `true`, `"yes"`, a key for another card, 1001 entries | nothing signed changes |
| 10 | A player sends `agreed` | refused as today (`requireStaffEvent`) |
| 11 | Flagged with a certificate under it | held; after the press the flag stays, one line, not two |
| 12 | A confirmed match, file of who won each hole changes hole 3; a file of results with another winner; a card filed on it | each held; after the press: pending, one `score` line on the match |
| 13 | A round of sides with no matches | nothing held, as today |
| 14 | League week not drawn, file of side cards | refused, no `TeamScorecard` row made |
| 15 | A card with no match beside the match's card (old rows), the desk enters the other winner | the table pays the club the match names; a later save naming no match is refused (the reader's Part 4 run, reversed) |
| 16 | Headings `1` and `Hole 1`; control: `Hole 1`..`Hole 18` | problem on row 1, 0 rows ready; control reads 18 |
**Planted faults:** `mayChange` returns true; `fileOverCard` reports `signed` null for approved; the record line dropped; the same-figures branch writes; league.ts takes the first card found; the import's league refusal removed; the heading check removed. Each must turn a row above red by its own words.

### (WITHDRAWN) 7. Hours, all parts, one engineer
Rule and test 4; stroke cards in `importScores` 4; piece 1b, matches and sides 8; outcome and screen 4; record lines 2; real rows 8; browser row (import, held, press, Recent changes) 4; part 2 14; row 765 4; guide, Help, impact, fault list 4; one correction pass 6. **62 hours.** Not counted: the hard cases (another helper) and the ready sheet.

### (WITHDRAWN) 8. Other January work on the same lines
- **K3:** `importScores`, 12 hunks, and `clearRoundScores`. This is built on its merged head, never beside it.
- **Play-off part 1 (Tue 12 Jan):** league.ts. Part 2 here starts after it merges (Wed 13 Jan).
- **Score release (Mon 11 Jan):** edits none of these files; shares guide-steps.ts, player-help.ts, journey-budgets.ts, one-rule-one-place.md.
- **K4-A (Tue 5 Jan):** the entry file. Not read: whether it edits a CSV reader that score-import.ts shares (`firstLine`, the table reader). If it does, row 765 goes on its merged head.
- **K8 (from Fri 22 Jan):** `setRoundClosed` and its callers; not the import. An approved card going back to certified is as today.

### (WITHDRAWN) 9. Does Wed 20 Jan hold
Only if: the hard cases are written by Fri 8 Jan; K3 is merged by Mon 11 Jan; two builders (one on part 1 and row 765 from Mon 11 Jan, one on part 2 from Thu 14 Jan); the final joined head Mon 18 Jan. If one of these fails, piece 1b comes out first and is said as a known fault; then part 2 goes the next free day. With one builder: Fri 22 Jan.

Not read: `putSideCard` (services/match-side-card.ts), `recomputeTeamMatch`, `deriveMatchFromItsCards` beyond its status lines, the round code's own save (play.ts:1190), K3's and K4-A's branches, `holeColumns`.
