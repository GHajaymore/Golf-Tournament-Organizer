# DECIDED: four rulings for the Manual tee sheet (B202, M1 build 21 Dec)

Golf Product Lead, 8 Dec 2026. Answers section 10 of `pe-design-manual-tee-sheet-8dec.md`. Amends
`gpl-manual-tee-sheet-8dec.md` where said. Section 11 ("both ways, the device decides which leads") is not reopened.
Read-only: I read the design, my own decision, S4's design and `draw.ts` / `tee-sheet.ts`; I ran nothing.

| # | Question | Ruling | PE's recommendation |
| --- | --- | --- | --- |
| 1 | Unplaced refusal: first publish or every publishing save? | **Every publishing save.** | Adopted. It replaces my "on a first publish". |
| 2 | Fill deals to the fewest, earliest on a tie? | **Yes.** | Adopted. It replaces my "earliest group first". |
| 3 | S4 launch with a part-built Round 1 sheet | **The launch proceeds; the sheet is not sent and the dialog says so before the press.** | Adopted, with two conditions. |
| 4 | A unit bigger than four fills an empty group whole? | **A single side: yes. A match of more than four: no. Its sides go out in consecutive groups.** | Replaced in part. |

## 1. DECIDED: the refusal is asked on every publishing save

**Ruling.** Any whole-sheet save that publishes (`saveTeeSheet(…, true)`, and `setTeeSheetPublished` on its
false-to-true edge) is refused while anybody in the round's field has no group, first time or tenth.

**Why.** A published start sheet is the committee's notice of who goes off when; everybody in the field has a time on
it or it is wrong. "First publish only" would let a published sheet be saved again with a player taken out and left
with no time, which is the one mistake a start sheet must not make.

**What stays as it was.** The single day-of presses (place a late entry, move, replace, withdraw) never ask this
rule. A late entry after publication does not unpublish the sheet and is not blocked; they show under the drift
banner until placed. The cost to a secretary re-saving a published sheet with a late entry outstanding is one press
(Fill the rest), and the refusal names it.

**Acceptance that changes.**
- `gpl-manual-tee-sheet-8dec.md`, section 3 "Publish": "on a first publish" becomes "on every publishing save".
- Acceptance 4 gains: "The same refusal on a sheet that is already published."
- PE audit case 9 gains two lines: with the thirteenth entry unplaced, `saveTeeSheet(…whole sheet…, true)` is
  refused with exactly `unplacedRefusal(1)`, and the row stays published and byte-identical; after
  `placeInTeeGroup` places them the same save is ok.
- No `&& !stage.teeSheetPublished` condition is added.

## 2. DECIDED: Fill deals to the group with the fewest players, earliest on a tie

**Ruling.** Confirmed as designed in section 3, step 3.

**Why.** Nobody goes out alone: a single has no marker, so in a competition the card cannot be returned. Fewest-first
gives 13 players 4, 3, 3, 3, which is what the automatic draw already gives, so the two ways of drawing agree on
sizes.

**One condition (M2, a warning and never a refusal).** With hand placement, Fill can still leave one player alone
(every other group full or locked). The screen then shows today's short-group warning on that group. The committee
may send a single out with a marker, so it does not block publishing.

**Acceptance that changes.**
- `gpl-manual-tee-sheet-8dec.md`, section 3 "Fill the rest": "earliest group first" becomes "the group with the
  fewest players first, earliest on a tie".
- Acceptance 3 gains: "13 players, size 4, nobody placed by hand: Fill gives 4, 3, 3, 3 and no group of one."
- PE matrix invariant 9 and mutation 10 stand as written.

## 3. DECIDED: the launch proceeds and the part-built sheet is not sent

**Ruling.** A Round 1 sheet with anybody unplaced never refuses the launch. `goes` is false, the draft is left
exactly as saved, no tee-time notice is sent, and the launch dialog says so before the press.

**Why.** A club opens its event days or weeks before the draw, and may launch with no sheet at all; an unfinished
draft is the same case, not an error. Ajay's event-first ruling points the same way: unfinished side work does not
gate the event.

**Two conditions.**
1. **Said before the press, with the one sentence.** The launch dialog's list carries "Round 1's tee sheet has 3
   players with no group, so it is not sent", built from the same count as `unplacedRefusal`. This overrides
   section 4.3's "not changed": the dialog line may not say only "saved but not published" for this state, because
   the secretary would expect a complete draft to go out.
2. **One answer after the launch.** Straight after, the step bar's Now, its count, What's next, the status card and
   the tee sheet's primary button all say "Place 3 players on the tee sheet".

**Not changed.** S4's rollback for a stale sheet (a player outside the field, a player drawn twice) stays as QA
reviewed it. This ruling covers unplaced players only; empty groups are removed by the settle and never reach it.
Note for S4: its line "a confirmed player who is not drawn is allowed" no longer holds once M1 lands. A field that
grew after an automatic draw is now this same case: launch proceeds, sheet not sent, said in the dialog.

**Acceptance that changes (S4's design and its audit, not M1's).**
- New S4 audit case: launch with 9 of 12 placed returns ok; the event is live; `teeSheetPublished` is false;
  `teeSheet` is byte-identical; no notice is sent; `round1SheetGoes` is false with a count of 3.
- New line in S4's browser spec: the dialog shows the sentence above before the press, and the five one-answer
  places agree after it.
- S4's 12-press journey budget does not move.

## 4. DECIDED: a side goes out whole; a match of more than four goes out as consecutive groups

**Ruling.** The thing never split is the SIDE. One side larger than four may fill an empty group whole. A match
whose two sides total more than four is not one group: each side is its own unit, and they are placed in
consecutive groups (the same hole, A and B, in a shotgun).

**Why.** No club sends eight players off one tee. A four-a-side match goes out as two groups back to back, as far
as I know everywhere; a five-person scramble side at a charity day does go out as one group, and that is the case
the existing "a side larger than the size still goes out together" rule was written for. `GROUP_MOST` is already
four and its comment says why.

**What replaces the PE's recommendation.**
- `ManualWorld.units`: a match is one unit only when both sides together are four or fewer. Otherwise each side is
  a unit and the pair is marked as opponents.
- Fill puts opposing sides in two consecutive open empty groups. When no two consecutive are open, both sides go to
  `left` and Fill's added groups (`groupsShort`) take them, which are consecutive by construction.
- By hand the organizer may put them anywhere; a line names opposing sides that are not consecutive. It is a
  warning, never a refusal, the same standing as the pairing-request split line.
- `sideSplitRefusal` is asked per side, never per match of more than four.

**Acceptance that changes.**
- Acceptance 11: "no group exceeds four" becomes "no group exceeds four unless it is one single side of more than
  four". It does NOT become "unless it is one whole unit".
- PE matrix invariant 5: the same wording. Invariant 3 is asked per side.
- New matrix invariant 10: for a match of more than four, after Fill each side is whole in its own group and the two
  groups are consecutive slots. The sweep adds a match of two fours and a single side of five.
- New mutation 16: treat a match of eight as one unit. Must fail invariant 5 and invariant 10.

**A finding, outside M1.** `groupBySides` with `sidesByMatch` appears to send a match of more than four out as one
group in the automatic draw today (`draw.ts:219-231`, `238-266`). I read it, I did not run it, and I did not verify
that any format the app offers makes such a match. It goes to the Golf Pro as a golf-fact question and to the
backlog as its own item; M1 does not touch the automatic draw. If the Golf Pro rules that eight in one group is
correct for some format, this ruling yields to theirs.

## Order and size

Nothing here changes the queue (#1405, F1, M1, S4, M2) or M1's date. Ruling 4 adds a small amount to
`fillTheRest` and one matrix invariant; the PE sizes it. Ruling 3 is a change to S4's design and is the S4
builder's, not M1's.
