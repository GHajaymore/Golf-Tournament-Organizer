import { describe, it, expect } from "vitest";
import { closedRoundsNotReturned, type CardToReturn, type RoundToReturn } from "../rounds-returned";
import { remainingRoundsConfirm } from "../field-change";

/**
 * B161 F-h: THE ROUNDS A PLAYER HAS NOT RETURNED, AS ENTRIES NAMES THEM, ARE THE ROUNDS THE BOARD UNRANKS HIM FOR.
 *
 * Worked from the Rules, not read off the code (another route: the holes are counted here by hand, against the round's
 * own length):
 *   - STROKE PLAY: the score is the total of EVERY hole (Rule 3.3a) and the player must hole out at each (Rule 3.3c). A
 *     closed eighteen-hole round with twelve holes on the card is not a round's score: not returned. Eighteen is. Nine of a
 *     nine-hole round is.
 *   - STABLEFORD: a hole with no score is a hole of zero points (Rule 21.1), so twelve holes are a return. No card at all is
 *     not a round of zero points: not returned.
 *   - A round the Committee has not CLOSED is still in play: a short card there is "thru 12", nothing is named.
 *
 * Before B161 F-h the reader asked "any hole with a score" of every round, so the short stroke card was "played" and the
 * question told him he "has a total as usual" while the board held him no place.
 */
const at = new Date("2026-06-01T12:00:00Z");
const round = (id: string, position: number, over: Partial<RoundToReturn> = {}): RoundToReturn => ({
  id, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", holes: 18, position, closedAt: at, ...over,
});
const fours = (n: number, of = 18): (number | null)[] => Array.from({ length: of }, (_, i) => (i < n ? 4 : null));
const card = (playerId: string, stageId: string, strokes: (number | null)[]): CardToReturn => ({ playerId, stageId, strokes: JSON.stringify(strokes) });

describe("closedRoundsNotReturned: the board's own per-round test, asked for the words on Entries (B161 F-h)", () => {
  it("stroke play, a closed round: a SHORT card (12 of 18) is not returned; a complete card (18 of 18) is; no card is not", () => {
    const missed = closedRoundsNotReturned([round("r1", 0)], [card("short", "r1", fours(12)), card("full", "r1", fours(18))], ["short", "full", "none"]);
    expect([missed.get("short"), missed.get("full"), missed.get("none")]).toEqual([["Round 1"], [], ["Round 1"]]);
  });

  it("the round's own length decides: nine holes of a closed nine-hole round is a return, eight is not", () => {
    const nine = round("r1", 0, { holes: 9 });
    const missed = closedRoundsNotReturned([nine], [card("nine", "r1", fours(9)), card("eight", "r1", fours(8))], ["nine", "eight"]);
    expect([missed.get("nine"), missed.get("eight")]).toEqual([[], ["Round 1"]]);
  });

  it("Stableford, a closed round: a SHORT card is a return (holes without a score are zero points); no card is not", () => {
    const sf = round("r1", 0, { format: "Stableford" });
    const missed = closedRoundsNotReturned([sf], [card("short", "r1", fours(12))], ["short", "none"]);
    expect([missed.get("short"), missed.get("none")]).toEqual([[], ["Round 1"]]);
  });

  it("an OPEN round names nobody, short card or none: the card is still in play", () => {
    const open = round("r1", 0, { closedAt: null });
    const missed = closedRoundsNotReturned([open], [card("short", "r1", fours(12))], ["short", "none"]);
    expect([missed.get("short"), missed.get("none")]).toEqual([[], []]);
  });

  it("names HIS rounds: short in Round 1 and complete in Round 2 is Round 1 only; a card of zeros or one that cannot be read is no card", () => {
    const rounds = [round("r1", 0), round("r2", 1)];
    const missed = closedRoundsNotReturned(
      rounds,
      [card("p", "r1", fours(17)), card("p", "r2", fours(18)), card("z", "r1", new Array(18).fill(0)), { playerId: "z", stageId: "r2", strokes: "not json" }],
      ["p", "z"],
    );
    expect([missed.get("p"), missed.get("z")]).toEqual([["Round 1"], ["Round 1", "Round 2"]]);
  });

  it("THE WORDS: the stroke player with a short card is never told he 'has a total as usual'; the complete card is", () => {
    const missed = closedRoundsNotReturned([round("r1", 0)], [card("short", "r1", fours(12)), card("full", "r1", fours(18))], ["short", "full"]);
    const short = remainingRoundsConfirm("Sam", ["Round 1"], missed.get("short")!, false);
    expect(short).not.toContain("has a total as usual");
    expect(short).toContain("has no total, so no cut or overall place");
    expect(remainingRoundsConfirm("Sam", ["Round 1"], missed.get("full")!, false)).toContain("Sam has a total as usual");
  });
});
