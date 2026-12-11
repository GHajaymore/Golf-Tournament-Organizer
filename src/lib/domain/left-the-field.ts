/**
 * A PLAYER WHO LEFT THE FIELD — withdrew, or was disqualified by the committee.
 *
 * Neither is playing any more, and both can still owe or be owed: a stake taken
 * before they left stays in its pot (a disqualified player forfeits the entry,
 * which is the standard ruling), so the money screens must still find them by
 * name. A withdrawn player with no history is deleted rather than kept, so a
 * row in this state is somebody with something on the record.
 */
export function hasLeftTheField(status: string): boolean {
  return status === "withdrawn" || status === "disqualified";
}

/**
 * The same two statuses as a list, for a database query: `status: { notIn:
 * LEFT_THE_FIELD }` is "still in it", in whatever state.
 *
 * A dozen readers were written when withdrawing was the only way out, and
 * spelled this `status: { not: "withdrawn" }` — which a disqualified player
 * answers the wrong way round: counted as an entrant, priced into a side's
 * handicap, refused a share of a cost already spent (2026-10-10). One list, so
 * a third way out is added here and nowhere else.
 */
export const LEFT_THE_FIELD: string[] = ["withdrawn", "disqualified"];

/**
 * WHY A LEAVER'S UNPAID ASK IS NOT TAKEN (B59 N2) — the rule the skins card keeps
 * by not offering "take $10" for it, said in words where the action refuses it.
 * A stake already in stays in; a new one is never taken from somebody who has left.
 */
export const LEAVERS_ASK_REFUSED = "They've left the field, so their ask can't be taken — nobody who has left is put into a pot.";

/**
 * DOES A LEAVER'S CARD FOR THIS ROUND STILL COUNT IN A SKINS POT? (B59 N2, 2026-12-05)
 *
 * A skin is won off a RETURNED score. A player who withdraws part-way through a
 * round returns no score for it (Rule 3.3b: no returned scorecard, no score in
 * the competition), so a skin decided off that card is decided off nothing —
 * "must complete the round to win a skin", as clubs put it. Measured before
 * this: a player withdrawn at the turn took hole 1 with a birdie, and their
 * nine blank holes held the pot "provisional" for ever, even after the
 * committee closed the round, so `gameNets` never reported the $40 to anybody.
 *
 * So, for the round being asked about:
 *   - still in the field: the card counts, as it always has;
 *   - withdrawn with a score on EVERY hole of the round (finished round 1,
 *     withdrew before round 2): the card counts, and their skins stand;
 *   - withdrawn with any hole blank, or with no card: it does NOT count. It
 *     wins nothing, is compared on no hole, and holds nothing open;
 *   - disqualified: never counts (no score in the competition at all —
 *     `roundStrokes` already drops the card; this says the same).
 *
 * The STAKE is a different question and is untouched: a leaver's money stays in
 * the pot (`left-the-field` above; withdrawing is not a refund). Gross and net
 * alike — handicaps do not enter into whether a card was returned.
 *
 * `strokes` is this round's card as stored (index 0 is the round's first hole);
 * `roundHoles` is the ROUND's length (9 or 18), not the pot's: a front-nine pot
 * is still played off a card that must be returned whole.
 */
export function aLeaversCardCounts(
  status: string,
  strokes: readonly (number | null | undefined)[],
  roundHoles: number,
): boolean {
  if (status === "disqualified") return false;
  if (status !== "withdrawn") return true;
  if (!(roundHoles > 0)) return false;
  for (let h = 0; h < roundHoles; h += 1) {
    const s = strokes[h];
    if (s == null || !Number.isFinite(s)) return false;
  }
  return true;
}
