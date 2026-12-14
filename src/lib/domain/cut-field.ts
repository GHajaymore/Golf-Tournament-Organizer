import { cutHasBeenMade, cutIsMadeByTheDraw, cutIsRecorded, type CutStage } from "./cut-ready";

/**
 * WHO IS IN A ROUND A CUT WAS MADE INTO: the one answer (hunt H7, 13 Dec 2026).
 *
 * A cut gives a card to each player it lets through and to nobody else, so the round's field is whoever holds one. That was
 * written out again at nine places, and three more had no rule at all: a sheet saved before the cut was published after it,
 * so five players who had missed it were told a tee time, printed a card and shown as partners.
 *
 * TWO MOMENTS, because the round before can be opened again to correct a card:
 *
 *   "made"      the cut as it stands: null while the round before is open, when who plays is not settled and the sheet, the
 *               board and the pots read the round as everybody's.
 *   "recorded"  the cut as the players were told it, whatever the round before is doing today. What a PLAYER is let start,
 *               told or handed is asked on this: somebody who was told they missed the cut tapped three holes while Round 1
 *               was open for a correction, and was in Round 2 for good.
 *
 * A ROUND OF MATCHES drawn out of a round robin's table has no card and no record: its field is who was drawn, a side's
 * players where sides play, at both moments, because opening the round robin again does not undraw it. Matches that hold
 * everybody who played the round robin are not a cut's, so a round drawn before its cut was set is still everybody's.
 *
 * Null: no cut decides this round, so it is the whole field's.
 */
export type CutMoment = "made" | "recorded";

/** The matches of the rounds in question, and the sides in them: what says who was drawn. */
export interface RoundsDrawn {
  matches: ReadonlyArray<{ stageId: string; playerAId: string; playerBId: string; teamAId: string | null; teamBId: string | null }>;
  sides: ReadonlyArray<{ id: string; members: ReadonlyArray<{ playerId: string }> }>;
}

/** Everybody in the matches of `roundId`, whether they play as themselves or in a side. */
function playersDrawn({ matches, sides }: RoundsDrawn, roundId: string): Set<string> {
  const own = matches.filter((m) => m.stageId === roundId);
  const inSides = new Set(own.flatMap((m) => [m.teamAId, m.teamBId]));
  return new Set([
    ...own.flatMap((m) => [m.playerAId, m.playerBId].filter((id) => id !== "")),
    ...sides.filter((s) => inSides.has(s.id)).flatMap((s) => s.members.map((m) => m.playerId)),
  ]);
}

export function cutFieldOf(
  stages: ReadonlyArray<CutStage>,
  cards: ReadonlyArray<{ stageId: string; playerId: string }>,
  /** This round's matches and those of the round robin before it. */
  drawn: RoundsDrawn,
  roundId: string,
  moment: CutMoment,
): Set<string> | null {
  const roundRobin = cutIsMadeByTheDraw(stages, roundId);
  if (roundRobin) {
    const field = playersDrawn(drawn, roundId);
    return field.size > 0 && [...playersDrawn(drawn, roundRobin.id)].some((id) => !field.has(id)) ? field : null;
  }
  const decided = moment === "made" ? cutHasBeenMade(stages, roundId) : cutIsRecorded(stages, roundId);
  if (!decided) return null;
  return new Set(cards.filter((c) => c.stageId === roundId).map((c) => c.playerId));
}

/** As many names as a refusal reads out before it counts the rest: half a field can miss a cut. */
const NAMED = 4;

/**
 * WHY A TEE SHEET IS NOT SAVED OR PUBLISHED: players on it who missed the cut, by name, and the way out; "" where there are none
 * (H7 F4). `reopened` is the round the cut was taken out of while it is open for a correction, or "": until it is finished again
 * the groups would be drawn from everybody, so drawing again is not yet the way out.
 */
export function missedTheCutOnSheet(names: readonly string[], reopened: string): string {
  if (names.length === 0) return "";
  const rest = names.length - NAMED;
  const said = rest > 1 ? [...names.slice(0, NAMED), `${rest} others`] : [...names];
  const who = said.length === 1 ? said[0] : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`;
  const next = reopened ? `${reopened} is open again: mark it finished, then draw the groups again.` : "Draw the groups again for the players who made it.";
  return `${who} missed the cut, so this tee sheet can't be used as it is. ${next}`;
}
