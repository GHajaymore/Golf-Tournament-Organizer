import { isHeadToHead } from "./stage-types";
import { lookupFormat } from "./formats";

/**
 * The words for the Maximum Score form of team stroke play (Rule 21.2b), ruled by the
 * Golf Pro on 8 Dec 2026 and done in the arithmetic by `teamStrokeTerms` (domain/team.ts):
 * where more than one ball counts on a hole, each counting ball is played to a maximum of
 * net double bogey. These are the ONE spelling of it; `format-maximum-words.test.ts` pins
 * them to the formats, the guide and the player's Help ("A pick-up counts as a net double bogey").
 */
export const MAXIMUM_PER_HOLE_ORGANIZER = "Maximum per hole: net double bogey (Rule 21.2)";

/**
 * A format whose side counts more than one ball is the best-N form: individual balls,
 * resolved by the team-aggregate engine (Four-Ball, Best Ball).
 */
export function formatCountsBestBalls(format: string): boolean {
  const f = lookupFormat(format);
  return !!f && f.engine === "team-aggregate" && f.ball === "individual";
}

/** The line to say under a format's description, or null where no maximum applies (match play, other formats). */
export function maximumPerHoleLine(format: string, stageType: string): string | null {
  if (!formatCountsBestBalls(format) || isHeadToHead(stageType)) return null;
  return MAXIMUM_PER_HOLE_ORGANIZER;
}
